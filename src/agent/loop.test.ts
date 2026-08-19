// Every guardrail exit and every tool, driven by a scripted client against a temporary
// workspace. No API key, no network, no spend.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { ScriptedModelClient } from '#/agent/client.ts'
import type { ModelResponse, Usage } from '#/agent/client.ts'
import { runAgent } from '#/agent/loop.ts'
import { MAX_OUTPUT_BYTES, TOOLS, runTool, truncate } from '#/agent/tools.ts'

const NO_TOKENS: Usage = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
}

function reply(
  stopReason: string,
  overrides: Partial<ModelResponse> = {},
): ModelResponse {
  return {
    stopReason,
    text: '',
    toolCalls: [],
    usage: NO_TOKENS,
    ...overrides,
  }
}

function tool(name: string) {
  const found = TOOLS.find((candidate) => candidate.name === name)
  assert.ok(found, `no tool named ${name}`)
  return found
}

async function workspace() {
  const dir = await mkdtemp(path.join(tmpdir(), 'relay-agent-'))
  await writeFile(path.join(dir, 'one.txt'), 'alpha\nbeta\n', 'utf8')
  await mkdir(path.join(dir, 'nested'))
  await writeFile(path.join(dir, 'nested', 'two.txt'), 'beta\n', 'utf8')
  return dir
}

function run(client: ScriptedModelClient, dir: string, caps = {}) {
  return runAgent({
    client,
    model: 'test-model',
    systemPrompt: 'system',
    systemPerRun: 'repository facts',
    task: 'do the thing',
    runTool: (name, input) => runTool(name, input, dir),
    maxTurns: 10,
    tokenBudget: 1000,
    ...caps,
  })
}

test('a cancellation stops the run at the next turn boundary, not mid-call', async () => {
  const client = new ScriptedModelClient([
    reply('tool_use', {
      toolCalls: [{ id: 't1', name: 'list_files', input: {} }],
    }),
    reply('end_turn', { text: 'DONE: finished' }),
  ])

  let asked = 0
  const result = await run(client, await workspace(), {
    atTurnBoundary: async () => ({ cancelled: ++asked > 1 }),
  })

  assert.equal(result.outcome, 'Cancelled')
  // Cancelled is not a failure, so it carries no reason and the CHECK constraint agrees.
  assert.equal(result.failureReason, null)
  // One turn ran and the script still holds a reply, so the loop stopped rather than ended.
  assert.equal(result.turns, 1)
})

test('there are exactly four tools and no way to run a command', () => {
  assert.deepEqual(TOOLS.map((entry) => entry.name).sort(), [
    'list_files',
    'read_file',
    'search',
    'write_file',
  ])
})

test('end_turn succeeds and names no failure', async () => {
  const result = await run(
    new ScriptedModelClient([reply('end_turn', { text: 'finished' })]),
    await workspace(),
  )

  assert.equal(result.outcome, 'Succeeded')
  assert.equal(result.failureReason, null)
  assert.equal(result.turns, 1)
  assert.equal(result.finalText, 'finished')
})

test('max_tokens fails as response_truncated', async () => {
  const result = await run(
    new ScriptedModelClient([reply('max_tokens')]),
    await workspace(),
  )

  assert.equal(result.outcome, 'Failed')
  assert.equal(result.failureReason, 'response_truncated')
})

test('an unrecognised stop reason fails and keeps the literal reason', async () => {
  const result = await run(
    new ScriptedModelClient([reply('pause_turn')]),
    await workspace(),
  )

  assert.equal(result.outcome, 'Failed')
  assert.equal(result.failureReason, 'unrecognised_stop')
  assert.equal(result.detail, 'pause_turn')
})

test('a refusal is recorded as a refusal, not as a tool error', async () => {
  const result = await run(
    new ScriptedModelClient([reply('refusal')]),
    await workspace(),
  )

  assert.equal(result.outcome, 'Failed')
  assert.equal(result.failureReason, 'refusal')
})

test('running out of turns fails as max_turns and stops asking', async () => {
  const toolUse = reply('tool_use', {
    toolCalls: [{ id: 't1', name: 'list_files', input: {} }],
  })
  const client = new ScriptedModelClient([toolUse, toolUse, toolUse])

  const result = await run(client, await workspace(), { maxTurns: 2 })

  assert.equal(result.failureReason, 'max_turns')
  assert.equal(result.turns, 2)
  // The third scripted reply is never requested, which is what "the cap is enforced"
  // means in practice.
  assert.equal(client.requests.length, 2)
})

test('exceeding the token budget fails as budget_exceeded', async () => {
  const growing = (input: number) =>
    reply('tool_use', {
      toolCalls: [{ id: 't1', name: 'list_files', input: {} }],
      usage: { ...NO_TOKENS, input_tokens: input, output_tokens: 200 },
    })
  const client = new ScriptedModelClient([growing(600), growing(1200)])

  const result = await run(client, await workspace(), { tokenBudget: 1000 })

  assert.equal(result.failureReason, 'budget_exceeded')
  assert.equal(result.turns, 2)
  assert.equal(result.usage.input_tokens, 1200)
})

test('the budget weighs one turn, not the running total of every completion', async () => {
  // Every completion is re-sent inside the next turn's input, so a budget that added the
  // summed output to it would stop this run a turn early.
  const turn = (input: number) =>
    reply('tool_use', {
      toolCalls: [{ id: 't1', name: 'list_files', input: {} }],
      usage: { ...NO_TOKENS, input_tokens: input, output_tokens: 300 },
    })
  const client = new ScriptedModelClient([turn(400), turn(700), turn(900)])

  const result = await run(client, await workspace(), { tokenBudget: 1000 })

  assert.equal(result.failureReason, 'budget_exceeded')
  assert.equal(result.turns, 3)
})

test('input_tokens counts each turn once, not the whole conversation per turn', async () => {
  // Each turn's prompt contains the previous one, so these are conversation sizes, not
  // per-turn costs. 300 of new text arrives between each pair.
  const growing = (input: number) =>
    reply('tool_use', {
      toolCalls: [{ id: 't1', name: 'list_files', input: {} }],
      usage: { ...NO_TOKENS, input_tokens: input, output_tokens: 50 },
    })
  const client = new ScriptedModelClient([
    growing(500),
    growing(800),
    reply('end_turn', {
      usage: { ...NO_TOKENS, input_tokens: 1100, output_tokens: 50 },
    }),
  ])

  const result = await run(client, await workspace(), { tokenBudget: 100000 })

  assert.equal(result.turns, 3)
  assert.equal(result.usage.input_tokens, 1100)
  assert.notEqual(result.usage.input_tokens, 2400)
  assert.equal(result.usage.output_tokens, 150)
})

test('cache reads do not count against the budget', async () => {
  const cached = reply('end_turn', {
    usage: {
      input_tokens: 10,
      output_tokens: 10,
      cache_read_input_tokens: 100000,
      cache_creation_input_tokens: 100000,
    },
  })

  const result = await run(
    new ScriptedModelClient([cached]),
    await workspace(),
    {
      tokenBudget: 100,
    },
  )

  assert.equal(result.outcome, 'Succeeded')
  assert.equal(result.usage.cache_read_input_tokens, 100000)
})

test('write_file refuses an ambiguous match and changes nothing', async () => {
  const dir = await workspace()
  const file = path.join(dir, 'twice.txt')
  await writeFile(file, 'same\nsame\n', 'utf8')

  await assert.rejects(
    () =>
      tool('write_file').run(
        { path: 'twice.txt', old_text: 'same', new_text: 'changed' },
        dir,
      ),
    /appears 2 times/,
  )
  assert.equal(await readFile(file, 'utf8'), 'same\nsame\n')
})

test('write_file refuses a match that is not there', async () => {
  const dir = await workspace()
  await assert.rejects(
    () =>
      tool('write_file').run(
        { path: 'one.txt', old_text: 'absent', new_text: 'x' },
        dir,
      ),
    /not found/,
  )
})

test('write_file replaces a unique match', async () => {
  const dir = await workspace()
  const message = await tool('write_file').run(
    { path: 'one.txt', old_text: 'alpha', new_text: 'gamma' },
    dir,
  )

  assert.match(message, /replaced 1 occurrence/)
  assert.equal(
    await readFile(path.join(dir, 'one.txt'), 'utf8'),
    'gamma\nbeta\n',
  )
})

test('a tool cannot reach outside the workspace', async () => {
  const dir = await workspace()
  for (const bad of ['../outside.txt', '/etc/hosts']) {
    await assert.rejects(
      () => tool('read_file').run({ path: bad }, dir),
      /outside the workspace/,
      `${bad} should have been refused`,
    )
  }
})

test('a tool argument of the wrong shape is rejected before it runs', async () => {
  const dir = await workspace()
  await assert.rejects(() => tool('read_file').run({ path: 42 }, dir))
  await assert.rejects(() => tool('write_file').run({ path: 'one.txt' }, dir))
})

test('search reports path, line number and text', async () => {
  const dir = await workspace()
  const hits = await tool('search').run({ query: 'beta' }, dir)

  assert.match(hits, /^one\.txt:2: beta$/m)
  assert.match(hits, /nested\/two\.txt:1: beta/)
})

test('a failing tool is returned to the model rather than ending the run', async () => {
  const client = new ScriptedModelClient([
    reply('tool_use', {
      toolCalls: [
        { id: 't1', name: 'read_file', input: { path: 'missing.txt' } },
      ],
    }),
    reply('end_turn', { text: 'recovered' }),
  ])

  const result = await run(client, await workspace())

  assert.equal(result.outcome, 'Succeeded')
  assert.equal(result.turns, 2)

  const followUp = client.requests[1]
  assert.ok(followUp)
  const lastMessage = followUp.messages.at(-1)
  assert.ok(lastMessage && lastMessage.role === 'tool')

  const [toolResult] = lastMessage.results
  assert.ok(toolResult)
  assert.equal(toolResult.isError, true)
  assert.equal(toolResult.toolCallId, 't1')
})

test('output is truncated at 50 KB with a marker', () => {
  const cut = truncate('x'.repeat(MAX_OUTPUT_BYTES + 500))

  assert.match(cut, /truncated at 50 KB$/)
  assert.ok(Buffer.byteLength(cut) < MAX_OUTPUT_BYTES + 100)
})
