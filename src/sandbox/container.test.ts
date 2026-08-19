// The container, against a real Docker daemon. The equivalence test is the one that
// matters: a tool call through docker exec has to return the same bytes as the same call
// on the host, or the instrument changed when it moved inside.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import { MAX_OUTPUT_BYTES, runTool } from '#/agent/tools.ts'
import { assertTokenAbsent } from '#/github/git.ts'
import {
  SandboxError,
  destroySandbox,
  labelledRunIds,
  startSandbox,
} from '#/sandbox/container.ts'

const exec = promisify(execFile)

// Nothing is cloned in these tests, so the token is never used for anything.
const target = {
  owner: 'relay',
  repo: 'test',
  defaultBranch: 'main',
  token: 'not-a-real-token',
}

// Far above anything the database will hand out, so a test never removes a real run's
// container.
const LIMITS_RUN = 990001
const TOOLS_RUN = 990002
const NETWORK_RUN = 990003
const JANITOR_RUN = 990004
const GONE_RUN = 990005
const CONFIG_RUN = 990006

async function fixture() {
  const dir = await mkdtemp(path.join(tmpdir(), 'relay-sandbox-'))
  await writeFile(path.join(dir, 'one.txt'), 'alpha\nbeta\n', 'utf8')
  await mkdir(path.join(dir, 'nested'))
  await writeFile(path.join(dir, 'nested', 'two.txt'), 'beta\n', 'utf8')
  await mkdir(path.join(dir, 'empty'))
  await writeFile(
    path.join(dir, 'big.txt'),
    'x'.repeat(MAX_OUTPUT_BYTES + 1000),
    'utf8',
  )
  return dir
}

interface ToolReply {
  content: string
  isError: boolean
}

// Run in this order on both sides, so the two workspaces stay in step as the writes land.
// Each case also names what it is protecting, because two identical mistakes would pass an
// equality check between them quite happily.
const CALLS: {
  name: string
  input: unknown
  expect?: (reply: ToolReply) => void
}[] = [
  { name: 'list_files', input: {} },
  {
    name: 'list_files',
    input: { path: 'empty' },
    expect: (r) => assert.equal(r.content, ''),
  },
  { name: 'read_file', input: { path: 'one.txt' } },
  {
    name: 'read_file',
    input: { path: 'big.txt' },
    expect: (r) => {
      assert.ok(r.content.endsWith('\n... truncated at 50 KB'))
      assert.ok(Buffer.byteLength(r.content) > MAX_OUTPUT_BYTES)
    },
  },
  { name: 'search', input: { query: 'beta' } },
  {
    name: 'search',
    input: { query: 'nothing-here' },
    expect: (r) => assert.equal(r.content, ''),
  },
  {
    name: 'read_file',
    input: { path: '../../etc/passwd' },
    expect: (r) => {
      assert.match(r.content, /outside the workspace/)
      assert.equal(r.isError, true)
    },
  },
  {
    name: 'write_file',
    input: { path: 'one.txt', old_text: 'nope', new_text: 'x' },
    expect: (r) => assert.match(r.content, /old_text not found in one\.txt/),
  },
  {
    name: 'write_file',
    input: { path: 'one.txt', old_text: 'a', new_text: 'x' },
    expect: (r) =>
      assert.equal(r.content, 'Error: old_text appears 3 times in one.txt'),
  },
  {
    name: 'write_file',
    input: { path: 'one.txt', old_text: '', new_text: 'x' },
    expect: (r) => assert.match(r.content, /one\.txt already exists/),
  },
  {
    name: 'write_file',
    input: { path: 'made.txt', old_text: '', new_text: 'body\n' },
    expect: (r) => assert.equal(r.content, 'created made.txt'),
  },
  {
    name: 'write_file',
    input: { path: 'one.txt', old_text: 'beta', new_text: 'gamma' },
    expect: (r) => assert.equal(r.content, 'replaced 1 occurrence in one.txt'),
  },
  {
    name: 'no_such_tool',
    input: {},
    expect: (r) => assert.equal(r.content, 'no tool named no_such_tool'),
  },
]

test('a tool call through the container returns the same bytes as one on the host', async (t) => {
  const dir = await fixture()
  const box = await startSandbox(TOOLS_RUN, target)
  t.after(() => box.destroy())
  await exec('docker', ['cp', `${dir}/.`, `${box.name}:/workspace`])

  for (const call of CALLS) {
    const inside = await box.runTool(call.name, call.input)
    const outside = await runTool(call.name, call.input, dir)
    assert.deepEqual(
      inside,
      outside,
      `${call.name} ${JSON.stringify(call.input)} differs inside the container`,
    )
    call.expect?.(inside)
  }
})

test('the container carries its label and all three limits', async (t) => {
  const box = await startSandbox(LIMITS_RUN, target)
  t.after(() => box.destroy())

  const { stdout } = await exec('docker', [
    'inspect',
    '--format',
    '{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}} {{.HostConfig.MemorySwap}} {{.HostConfig.PidsLimit}} {{index .Config.Labels "relay.run"}}',
    box.name,
  ])
  assert.equal(
    stdout.trim(),
    `1000000000 536870912 536870912 128 ${LIMITS_RUN}`,
  )
})

test('the container reaches nothing while the agent is acting', async (t) => {
  const box = await startSandbox(NETWORK_RUN, target)
  t.after(() => box.destroy())

  await box.detachNetwork()
  await box.assertOffline()

  // Not just bookkeeping: the name does not resolve from in there.
  await assert.rejects(
    () =>
      exec('docker', [
        'exec',
        box.name,
        'git',
        'ls-remote',
        'https://github.com/simran-1296/Relay.git',
      ]),
    /Could not resolve host/,
  )

  await box.attachNetwork()
  await assert.rejects(() => box.assertOffline(), /still has 1 network/)
})

test('the token check reads the config file inside the container', async (t) => {
  const box = await startSandbox(CONFIG_RUN, target)
  t.after(() => box.destroy())

  await box.git(['init', '--initial-branch=main', '.'])
  await box.git([
    'remote',
    'add',
    'origin',
    'https://x:leak-tok@github.com/a/b.git',
  ])

  await assert.rejects(
    () => assertTokenAbsent(box.readGitConfig, 'leak-tok'),
    /contains the token/,
  )
})

test('the janitor finds a labelled container and removes it', async () => {
  const box = await startSandbox(JANITOR_RUN, target)

  assert.ok((await labelledRunIds()).includes(JANITOR_RUN))
  await destroySandbox(JANITOR_RUN)
  assert.ok(!(await labelledRunIds()).includes(JANITOR_RUN))
  assert.equal(box.name, `relay-run-${JANITOR_RUN}`)
})

test('a container that vanishes is a SandboxError, so the run does not blame GitHub', async () => {
  const box = await startSandbox(GONE_RUN, target)
  await box.destroy()

  await assert.rejects(
    () => box.runTool('list_files', {}),
    (err) => err instanceof SandboxError,
  )
})
