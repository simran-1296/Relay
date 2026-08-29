// git commands as argv arrays, never a shell string: the branch name and commit message
// both carry ticket text the agent influenced. Where the commands run is the caller's
// choice, so the same functions serve a host directory and a container.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

export interface RepoTarget {
  owner: string
  repo: string
  defaultBranch: string
  token: string
}

// One git invocation. The two implementations are a host directory, used by the tests,
// and the run's container, which is what ships.
export type GitRunner = (args: string[]) => Promise<string>

// Cloning needs to read the config file as well as run commands, and both have to happen
// wherever the clone is.
export interface Workspace {
  git: GitRunner
  readGitConfig: () => Promise<string>
}

export function hostGit(cwd: string): GitRunner {
  return async (args) => {
    const { stdout } = await run('git', args, {
      cwd,
      maxBuffer: 10 * 1024 * 1024,
    })
    return stdout.trim()
  }
}

// Handed to git through GIT_CONFIG_* in the container's environment and not on a
// command line, so the token reaches no argv on either side of the boundary.
export function authHeader(token: string): string {
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64')
  return `Authorization: Basic ${basic}`
}

// Run after every clone rather than trusting the credential to have stayed out of the
// file. A later change that set an authenticated remote url would put the token here, and
// the agent can read the workspace.
// The raw bytes and not git config --list: the parser discards comments, so a token left in
// one would be invisible to the check that exists to find it.
export async function assertTokenAbsent(
  readGitConfig: () => Promise<string>,
  token: string,
): Promise<void> {
  const config = await readGitConfig()
  if (config.includes(token)) {
    throw new Error('.git/config contains the token')
  }
}

// Returns the commit the workspace was cloned at, which agent_run.base_sha
// records. Clones into the runner's own working directory, which already exists.
export async function cloneRepo(
  workspace: Workspace,
  target: RepoTarget,
  // A review run clones the branch it is reviewing, so the files on disk are the ones the
  // diff proposes instead of the ones it replaces.
  branch: string = target.defaultBranch,
): Promise<string> {
  const url = `https://github.com/${target.owner}/${target.repo}.git`
  await workspace.git(['clone', '--depth', '1', '--branch', branch, url, '.'])
  await assertTokenAbsent(workspace.readGitConfig, target.token)
  return workspace.git(['rev-parse', 'HEAD'])
}

// agent/REL-9-r420-fix-the-board-header, number first so the branch identifies its ticket.
// The run id is in there because a ticket can be worked more than once and the remote keeps
// every branch, so a name built from the ticket alone gets rejected on the second push.
export function branchName(
  projectKey: string,
  ticketNumber: number,
  title: string,
  runId: number,
): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '')
  return `agent/${projectKey}-${ticketNumber}-r${runId}${slug ? `-${slug}` : ''}`
}

export async function createBranch(
  git: GitRunner,
  branch: string,
): Promise<void> {
  await git(['checkout', '-b', branch])
}

// Author is the agent, not the human, so git log keeps agent-written commits separate
// from hand-written ones.
export interface CommitAuthor {
  name: string
  email: string
}

// False when the agent changed nothing, so a run that edited no files does not produce an
// empty commit and a pull request with no diff.
export async function commitAll(
  git: GitRunner,
  message: string,
  author: CommitAuthor,
): Promise<boolean> {
  await git(['add', '-A'])
  const staged = await git(['diff', '--cached', '--name-only'])
  if (!staged) return false

  await git([
    '-c',
    `user.name=${author.name}`,
    '-c',
    `user.email=${author.email}`,
    'commit',
    '-m',
    message,
  ])
  return true
}

export async function pushBranch(
  git: GitRunner,
  branch: string,
): Promise<void> {
  await git(['push', '--set-upstream', 'origin', branch])
}
