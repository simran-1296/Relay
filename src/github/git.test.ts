// Branch naming and the local half of the git module, against a throwaway repository.
// Clone, push and pull request creation need the network and are exercised by hand.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import {
  assertTokenAbsent,
  branchName,
  commitAll,
  createBranch,
  hostGit,
} from '#/github/git.ts'

const run = promisify(execFile)
const author = { name: 'Sonny', email: 'sonny@relay.test' }
const gitConfig = (dir: string) => () =>
  readFile(join(dir, '.git', 'config'), 'utf8')

async function repo(t: { after: (fn: () => Promise<unknown>) => void }) {
  const dir = await mkdtemp(join(tmpdir(), 'relay-git-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await run('git', ['init', '--initial-branch=main', dir])
  return dir
}

test('a branch name carries the ticket and a slug of its title', () => {
  assert.equal(
    branchName('REL', 9, 'Fix the board header spacing'),
    'agent/REL-9-fix-the-board-header-spacing',
  )
})

test('punctuation and case never reach the branch name', () => {
  // Ticket titles are free text and end up in a shell-adjacent argument, so anything
  // outside a-z0-9 is collapsed rather than escaped.
  assert.equal(
    branchName('REL', 12, "Don't break the picker!! (again)"),
    'agent/REL-12-don-t-break-the-picker-again',
  )
})

test('a long title is truncated without leaving a trailing hyphen', () => {
  const branch = branchName('REL', 3, 'a'.repeat(20) + ' ' + 'b'.repeat(60))
  assert.ok(branch.length <= 'agent/REL-3-'.length + 50)
  assert.ok(!branch.endsWith('-'))
})

test('a title with nothing usable still gives a valid branch', () => {
  assert.equal(branchName('REL', 7, '!!!'), 'agent/REL-7')
})

test('committing with nothing staged reports false and writes no commit', async (t) => {
  const dir = await repo(t)
  await writeFile(join(dir, 'a.txt'), 'first\n')
  assert.equal(await commitAll(hostGit(dir), 'first commit', author), true)

  // An agent that edits nothing must not produce an empty commit and then a pull
  // request with no diff in it.
  assert.equal(
    await commitAll(hostGit(dir), 'should not happen', author),
    false,
  )

  const { stdout } = await run('git', ['rev-list', '--count', 'HEAD'], {
    cwd: dir,
  })
  assert.equal(stdout.trim(), '1')
})

test('the commit is authored by the agent, not by whoever runs the worker', async (t) => {
  const dir = await repo(t)
  await writeFile(join(dir, 'a.txt'), 'first\n')
  await commitAll(hostGit(dir), 'first commit', author)

  const { stdout } = await run('git', ['log', '-1', '--pretty=%an <%ae>'], {
    cwd: dir,
  })
  assert.equal(stdout.trim(), 'Sonny <sonny@relay.test>')
})

test('a token written into the remote URL is caught', async (t) => {
  const dir = await repo(t)
  // What a convenience wrapper setting an authenticated remote would leave behind.
  await run(
    'git',
    ['remote', 'add', 'origin', 'https://x:secret-tok@github.com/a/b.git'],
    { cwd: dir },
  )

  await assert.rejects(
    () => assertTokenAbsent(gitConfig(dir), 'secret-tok'),
    /contains the token/,
  )
})

test('a clean remote URL passes the token check', async (t) => {
  const dir = await repo(t)
  await run('git', ['remote', 'add', 'origin', 'https://github.com/a/b.git'], {
    cwd: dir,
  })

  await assertTokenAbsent(gitConfig(dir), 'secret-tok')
})

test('a token left anywhere in the config file is caught, not only in a value', async (t) => {
  const dir = await repo(t)
  // What git's own parser drops on the floor, which is the half a check on parsed values
  // would never see.
  await appendFile(join(dir, '.git', 'config'), '\t# left behind: secret-tok\n')

  await assert.rejects(
    () => assertTokenAbsent(gitConfig(dir), 'secret-tok'),
    /contains the token/,
  )
})

test('a new branch starts from the current commit', async (t) => {
  const dir = await repo(t)
  await writeFile(join(dir, 'a.txt'), 'first\n')
  await commitAll(hostGit(dir), 'first commit', author)
  const before = await run('git', ['rev-parse', 'HEAD'], { cwd: dir })

  await createBranch(hostGit(dir), 'agent/REL-1-something')

  const current = await run('git', ['branch', '--show-current'], { cwd: dir })
  assert.equal(current.stdout.trim(), 'agent/REL-1-something')
  const after = await run('git', ['rev-parse', 'HEAD'], { cwd: dir })
  assert.equal(after.stdout.trim(), before.stdout.trim())
})
