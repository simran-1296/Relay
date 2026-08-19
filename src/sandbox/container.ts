// One Docker container per run. The clone lives inside it, the four tools execute inside
// it, and it holds no network at all while the agent is acting. The loop, the model call
// and every database write stay outside in the worker.

import { execFile, spawn } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { authHeader } from '#/github/git.ts'
import type { GitRunner, RepoTarget } from '#/github/git.ts'

const exec = promisify(execFile)

// Pinned by digest, not by tag. node:24 moves, and a pull between two runs of one batch
// would change git or the type-stripping behaviour underneath the corpus.
const IMAGE =
  'node@sha256:934240a162082fd8b8a2f90cd5114446443f1eba1c5378f6687167ca405e6584'

const CPUS = '1'
// Swap is capped to the same figure, or the memory limit is only a limit on paper.
const MEMORY = '512m'
const PIDS = '128'

export const LABEL = 'relay.run'

const WORKSPACE = '/workspace'
const RUNTIME = '/relay'

const repoRoot = join(import.meta.dirname, '..', '..')

// Separated from a git or GitHub failure because they call for different failure reasons
// on the run, and a wrong reason is worse than a coarse one.
export class SandboxError extends Error {}

async function docker(
  args: string[],
  env?: NodeJS.ProcessEnv,
): Promise<string> {
  try {
    const { stdout } = await exec('docker', args, {
      env,
      maxBuffer: 10 * 1024 * 1024,
    })
    return stdout.trim()
  } catch (err) {
    throw new SandboxError(
      `docker ${args[0]} failed: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

// A tool call is too big for argv once write_file carries a file body, so it goes in on
// stdin. Nothing here builds a shell string.
function dockerWithInput(args: string[], stdin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args)
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk: Buffer) => (out += chunk))
    child.stderr.on('data', (chunk: Buffer) => (err += chunk))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(out)
      else reject(new SandboxError(`docker exec exited ${code}: ${err.trim()}`))
    })
    child.stdin.end(stdin)
  })
}

export interface Sandbox {
  name: string
  git: GitRunner
  readGitConfig: () => Promise<string>
  runTool: (
    name: string,
    input: unknown,
  ) => Promise<{ content: string; isError: boolean }>
  detachNetwork: () => Promise<void>
  attachNetwork: () => Promise<void>
  assertOffline: () => Promise<void>
  destroy: () => Promise<void>
}

export function sandboxName(runId: number): string {
  return `relay-run-${runId}`
}

// tools.ts is copied in whole rather than split into a container-side module, so there is
// one file to read and one file to freeze. It imports zod, so zod comes with it.
async function copyRuntime(name: string): Promise<void> {
  await docker([
    'exec',
    name,
    'mkdir',
    '-p',
    `${RUNTIME}/src/agent`,
    `${RUNTIME}/src/sandbox`,
    `${RUNTIME}/node_modules`,
  ])
  const files: [string, string][] = [
    ['src/agent/tools.ts', `${RUNTIME}/src/agent/tools.ts`],
    ['src/sandbox/runner.ts', `${RUNTIME}/src/sandbox/runner.ts`],
    // Named differently in the repository because a file called package.json under src/
    // would become the nearest one for everything beside it.
    ['src/sandbox/container-package.json', `${RUNTIME}/package.json`],
    ['node_modules/zod', `${RUNTIME}/node_modules/zod`],
  ]
  for (const [from, to] of files) {
    await docker(['cp', join(repoRoot, from), `${name}:${to}`])
  }
}

export async function startSandbox(
  runId: number,
  target: RepoTarget,
): Promise<Sandbox> {
  const name = sandboxName(runId)

  await docker(
    [
      'run',
      '--detach',
      '--name',
      name,
      '--label',
      `${LABEL}=${runId}`,
      '--cpus',
      CPUS,
      '--memory',
      MEMORY,
      '--memory-swap',
      MEMORY,
      '--pids-limit',
      PIDS,
      '--workdir',
      WORKSPACE,
      '--env',
      'GIT_CONFIG_COUNT=1',
      '--env',
      'GIT_CONFIG_KEY_0=http.extraHeader',
      // Name only, no value. Docker reads it from this process's environment, so the
      // credential appears in no argv on either side of the boundary.
      '--env',
      'GIT_CONFIG_VALUE_0',
      IMAGE,
      'sleep',
      'infinity',
    ],
    { ...process.env, GIT_CONFIG_VALUE_0: authHeader(target.token) },
  )
  await copyRuntime(name)

  return {
    name,
    git: (args) => docker(['exec', name, 'git', ...args]),

    readGitConfig: () =>
      docker(['exec', name, 'cat', `${WORKSPACE}/.git/config`]),

    async runTool(tool, input) {
      const reply = await dockerWithInput(
        [
          'exec',
          '--interactive',
          name,
          'node',
          `${RUNTIME}/src/sandbox/runner.ts`,
        ],
        JSON.stringify({ name: tool, input }),
      )
      return JSON.parse(reply) as { content: string; isError: boolean }
    },

    detachNetwork: async () => {
      await docker(['network', 'disconnect', 'bridge', name])
    },

    attachNetwork: async () => {
      await docker(['network', 'connect', 'bridge', name])
    },

    // Checked rather than assumed, because the whole of the agent's turns run behind it.
    async assertOffline() {
      const count = await docker([
        'inspect',
        '--format',
        '{{len .NetworkSettings.Networks}}',
        name,
      ])
      if (count !== '0') {
        throw new SandboxError(`sandbox ${name} still has ${count} network(s)`)
      }
    },

    destroy: async () => {
      await docker(['rm', '--force', name])
    },
  }
}

// The ids of every container this machine still holds for a run, whether or not the
// worker that created it is alive.
export async function labelledRunIds(): Promise<number[]> {
  const out = await docker([
    'ps',
    '--all',
    '--filter',
    `label=${LABEL}`,
    '--format',
    `{{.Label "${LABEL}"}}`,
  ])
  return out ? out.split('\n').map(Number) : []
}

// Succeeds when the container is already gone, so the janitor can run twice over the same
// list without the second pass failing.
export async function destroySandbox(runId: number): Promise<void> {
  await docker(['rm', '--force', sandboxName(runId)])
}
