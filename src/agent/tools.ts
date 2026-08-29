// The four tools an agent gets, and there are exactly four. There is no run_command and
// no shell: agents cannot run tests or typechecks, and verification happens in ci on the
// pull request and in human review. Adding a fifth is a scope decision, not a fix.

import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'

import type { ToolDefinition } from '#/agent/client.ts'

// Tool output is cut here rather than at the model boundary, so the truncated form is
// what reaches the conversation, the event payload and the bill alike.
export const MAX_OUTPUT_BYTES = 50_000

export function truncate(output: string): string {
  if (Buffer.byteLength(output) <= MAX_OUTPUT_BYTES) return output
  return (
    Buffer.from(output).subarray(0, MAX_OUTPUT_BYTES).toString() +
    '\n... truncated at 50 KB'
  )
}

// Everything a tool touches is resolved against the workspace and refused if it escapes.
// This runs inside the run's container, so an escape would reach the container and not
// the machine. It stays because the refusal is a message the model reads and acts on.
function resolveInside(workspace: string, relative: string): string {
  const root = path.resolve(workspace)
  const target = path.resolve(root, relative)
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error(`path ${relative} is outside the workspace`)
  }
  return target
}

async function walk(root: string, dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const found: string[] = []
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) found.push(...(await walk(root, full)))
    else found.push(path.relative(root, full))
  }
  return found.sort()
}

export interface Tool {
  name: string
  description: string
  schema: z.ZodType
  run: (input: unknown, workspace: string) => Promise<string>
}

const listFiles: Tool = {
  name: 'list_files',
  description: 'List files in the repository, optionally under a subdirectory.',
  schema: z.object({ path: z.string().optional() }),
  async run(input, workspace) {
    const { path: sub } = listFiles.schema.parse(input) as { path?: string }
    const dir = resolveInside(workspace, sub ?? '.')
    const files = await walk(path.resolve(workspace), dir)
    if (files.length === 0) {
      return `no files found under ${sub ?? '.'}`
    }
    return truncate(files.join('\n'))
  },
}

const readFileTool: Tool = {
  name: 'read_file',
  description: 'Read the full contents of one file.',
  schema: z.object({ path: z.string() }),
  async run(input, workspace) {
    const { path: file } = readFileTool.schema.parse(input) as { path: string }
    return truncate(await readFile(resolveInside(workspace, file), 'utf8'))
  },
}

const search: Tool = {
  name: 'search',
  description:
    'Find lines containing a string, returned as path:line: text across the repository.',
  schema: z.object({ query: z.string(), path: z.string().optional() }),
  async run(input, workspace) {
    const { query, path: sub } = search.schema.parse(input) as {
      query: string
      path?: string
    }
    const root = path.resolve(workspace)
    const start = resolveInside(workspace, sub ?? '.')
    const files = (await stat(start)).isDirectory()
      ? await walk(root, start)
      : [path.relative(root, start)]

    const hits: string[] = []
    for (const file of files) {
      const contents = await readFile(path.join(root, file), 'utf8')
      contents.split('\n').forEach((line, index) => {
        if (line.includes(query)) hits.push(`${file}:${index + 1}: ${line}`)
      })
    }
    if (hits.length === 0) {
      return `no matches for "${query}" under ${sub ?? '.'}`
    }
    return truncate(hits.join('\n'))
  },
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

const writeFileTool: Tool = {
  name: 'write_file',
  description:
    'Replace one exact string in a file with another. Fails if the old string appears zero times or more than once. To create a new file, pass an empty old_text and the whole file body as new_text.',
  schema: z.object({
    path: z.string(),
    old_text: z.string(),
    new_text: z.string(),
  }),
  async run(input, workspace) {
    const {
      path: file,
      old_text,
      new_text,
    } = writeFileTool.schema.parse(input) as {
      path: string
      old_text: string
      new_text: string
    }

    const target = resolveInside(workspace, file)

    // Creating is the empty old_text case and only that case, so a mistyped path in an
    // ordinary edit still errors instead of quietly leaving a new file behind.
    if (old_text === '') {
      if (await exists(target)) {
        throw new Error(`${file} already exists, so old_text cannot be empty`)
      }
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, new_text, 'utf8')
      return `created ${file}`
    }

    const before = await readFile(target, 'utf8')

    // Failing loudly on an ambiguous match, not picking one: the model cannot see
    // which occurrence it hit, so a silent choice would be a silent wrong edit.
    const occurrences = before.split(old_text).length - 1
    if (occurrences === 0) throw new Error(`old_text not found in ${file}`)
    if (occurrences > 1) {
      throw new Error(`old_text appears ${occurrences} times in ${file}`)
    }

    await writeFile(target, before.replace(old_text, new_text), 'utf8')
    return `replaced 1 occurrence in ${file}`
  },
}

export const TOOLS: Tool[] = [listFiles, readFileTool, search, writeFileTool]

export function toolDefinitions(): ToolDefinition[] {
  return TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: z.toJSONSchema(tool.schema),
  }))
}

// Lives here instead of in the loop because it has to run wherever the tools run, and
// both of these strings reach the model.
export async function runTool(
  name: string,
  input: unknown,
  workspace: string,
): Promise<{ content: string; isError: boolean }> {
  const tool = TOOLS.find((candidate) => candidate.name === name)
  if (!tool) return { content: `no tool named ${name}`, isError: true }

  try {
    return { content: await tool.run(input, workspace), isError: false }
  } catch (err) {
    // Returned to the model, not thrown, so it can correct a bad path or an
    // ambiguous edit itself. A tool that fails is a turn, not the end of the run.
    return { content: truncate(String(err)), isError: true }
  }
}
