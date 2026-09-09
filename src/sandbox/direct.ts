// A sandbox that is not one, for hosts with no docker daemon to create a container with.
// The four tools run in this process against a temporary directory. There is no cpu,
// memory or process limit and the network is never detached, so none of the guarantees
// container.ts exists to provide hold here. Deployment only, never the studied path.

import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { runTool } from '#/agent/tools.ts'
import { authHeader } from '#/github/git.ts'
import type { RepoTarget } from '#/github/git.ts'
import { SandboxError } from '#/sandbox/container.ts'
import type { Sandbox } from '#/sandbox/container.ts'

const exec = promisify(execFile)

export async function startSandbox(
  runId: number,
  target: RepoTarget,
): Promise<Sandbox> {
  const workspace = await mkdtemp(join(tmpdir(), `relay-run-${runId}-`))

  // Same shape as the container's: git reads the header from a variable it is given the
  // name of, so the token reaches no argv here either.
  const env = {
    ...process.env,
    // Outside a container git can find a terminal, and a rejected token would wait at a
    // username prompt for ever rather than failing the run.
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: authHeader(target.token),
  }

  return {
    name: workspace,

    // Wrapped as a SandboxError to match the container, where every git failure arrives
    // through docker exec and lands on the run as sandbox_error.
    git: async (args) => {
      try {
        const { stdout } = await exec('git', args, {
          cwd: workspace,
          env,
          maxBuffer: 10 * 1024 * 1024,
        })
        return stdout.trim()
      } catch (err) {
        throw new SandboxError(
          `git ${args[0]} failed: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    },

    readGitConfig: () => readFile(join(workspace, '.git', 'config'), 'utf8'),

    // In process rather than over stdin to a second node. tools.ts still resolves every
    // path against the workspace and refuses one that escapes, so that much is unchanged.
    runTool: (name, input) => runTool(name, input, workspace),

    // Nothing to detach from. Left as no-ops so executeRun keeps one path through a run
    // instead of asking what kind of sandbox it is holding.
    detachNetwork: async () => {},
    attachNetwork: async () => {},

    // Cannot check what it cannot control. The container version inspects the network
    // count and throws; here the agent has whatever network this process has.
    assertOffline: async () => {},

    destroy: () => rm(workspace, { recursive: true, force: true }),
  }
}
