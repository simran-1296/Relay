// Git against a workspace directory, through execFile with argv arrays. Never a shell
// string: the branch name and commit message both carry ticket text the agent influenced.

import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export interface RepoTarget {
  owner: string
  repo: string
  defaultBranch: string
  token: string
}

// Sent as a per-invocation header rather than embedded in the remote URL. A URL with the
// token in it is written to .git/config, which sits inside the workspace the agent can
// read, and read_file would hand the credential straight back to the model.
function authArgs(token: string): string[] {
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64')
  return ['-c', `http.extraHeader=Authorization: Basic ${basic}`]
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', args, {
    cwd,
    maxBuffer: 10 * 1024 * 1024,
  })
  return stdout.trim()
}

// Run after every clone rather than trusting authArgs to have worked. A later wrapper
// that sets a remote URL would put the token here and nothing would say so.
export async function assertTokenAbsent(
  workspace: string,
  token: string,
): Promise<void> {
  const path = join(workspace, '.git', 'config')
  const config = await readFile(path, 'utf8')
  if (config.includes(token)) throw new Error(`${path} contains the token`)
}

// Returns the commit the workspace was cloned at, which is what agent_run.base_sha
// records.
export async function cloneRepo(
  target: RepoTarget,
  workspace: string,
): Promise<string> {
  const url = `https://github.com/${target.owner}/${target.repo}.git`
  await run(
    'git',
    [
      ...authArgs(target.token),
      'clone',
      '--depth',
      '1',
      '--branch',
      target.defaultBranch,
      url,
      workspace,
    ],
    { maxBuffer: 10 * 1024 * 1024 },
  )
  await assertTokenAbsent(workspace, target.token)
  return git(workspace, ['rev-parse', 'HEAD'])
}

// agent/REL-9-fix-the-board-header. // Number first so the branch identifies its ticket.
export function branchName(
  projectKey: string,
  ticketNumber: number,
  title: string,
): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '')
  return `agent/${projectKey}-${ticketNumber}${slug ? `-${slug}` : ''}`
}

export async function createBranch(
  workspace: string,
  branch: string,
): Promise<void> {
  await git(workspace, ['checkout', '-b', branch])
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
  workspace: string,
  message: string,
  author: CommitAuthor,
): Promise<boolean> {
  await git(workspace, ['add', '-A'])
  const staged = await git(workspace, ['diff', '--cached', '--name-only'])
  if (!staged) return false

  await git(workspace, [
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
  workspace: string,
  target: RepoTarget,
  branch: string,
): Promise<void> {
  await git(workspace, [
    ...authArgs(target.token),
    'push',
    '--set-upstream',
    'origin',
    branch,
  ])
}
