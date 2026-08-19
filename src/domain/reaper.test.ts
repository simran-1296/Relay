// The reaper is the first thing here that mutates rows it did not create, so these run
// against relay_test rather than the development database. Every other test could be
// scoped by cleaning up after itself; a scan cannot, because it finds whatever is there.

import { after, test } from 'node:test'
import assert from 'node:assert/strict'

import { pool, query, queryOne } from '#/db/pool.ts'
import { createProject } from '#/domain/project.ts'
import {
  claimQueuedRun,
  reapStalledRuns,
  requestRunCancellation,
} from '#/domain/run.ts'
import { createTicket } from '#/domain/ticket.ts'
import type {
  AgentRunRow,
  ProjectRow,
  TicketRow,
  UserRow,
} from '#/shared/rows.ts'

after(() => pool.end())

const STALE = 60

async function fixture(t: { after: (fn: () => Promise<unknown>) => void }) {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const human = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Reaper test', 'human') RETURNING *`,
    [`rp-${suffix}`, `rp-${suffix}@relay.test`],
  )
  const agent = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Reaper test agent', 'agent') RETURNING *`,
    [`rpbot-${suffix}`, `rpbot-${suffix}@relay.test`],
  )
  const project: ProjectRow = await createProject({
    name: 'Reaper test',
    key: `rp${Date.now()}${Math.floor(Math.random() * 1000)}`,
    createdBy: human.user_id,
  })

  t.after(async () => {
    await query(
      'DELETE FROM agent_run WHERE ticket_id IN (SELECT ticket_id FROM ticket WHERE project_id = $1)',
      [project.project_id],
    )
    await query('DELETE FROM ticket WHERE project_id = $1', [
      project.project_id,
    ])
    await query('DELETE FROM project_membership WHERE project_id = $1', [
      project.project_id,
    ])
    await query('DELETE FROM project WHERE project_id = $1', [
      project.project_id,
    ])
    await query('DELETE FROM "user" WHERE user_id = ANY($1)', [
      [human.user_id, agent.user_id],
    ])
  })

  // Inserted rather than assigned, because these tests are about a run's heartbeat and
  // need to choose it.
  async function runningRun(title: string, secondsSinceHeartbeat: number) {
    const ticket: TicketRow = await createTicket({
      projectId: project.project_id,
      title,
      creatorId: human.user_id,
    })
    return queryOne<AgentRunRow>(
      `INSERT INTO agent_run
         (ticket_id, agent_id, status, "trigger", started_at, worker_id, heartbeat_at)
       VALUES ($1, $2, 'Running', 'assignment', now(), 'gone-worker',
               now() - make_interval(secs => $3::double precision))
       RETURNING *`,
      [ticket.ticket_id, agent.user_id, secondsSinceHeartbeat],
    )
  }

  return { runningRun }
}

test('a run whose worker stopped heartbeating ends as worker_lost', async (t) => {
  const { runningRun } = await fixture(t)
  const stalled = await runningRun('stalled', STALE * 2)

  const reaped = await reapStalledRuns(STALE)
  assert.ok(reaped.includes(stalled.run_id))

  const terminated = await queryOne<AgentRunRow>(
    'SELECT * FROM agent_run WHERE run_id = $1',
    [stalled.run_id],
  )
  assert.equal(terminated.status, 'Failed')
  assert.equal(terminated.failure_reason, 'worker_lost')
  assert.notEqual(terminated.finished_at, null)
})

test('a run still heartbeating is left alone', async (t) => {
  const { runningRun } = await fixture(t)
  const alive = await runningRun('alive', 1)

  const reaped = await reapStalledRuns(STALE)
  assert.equal(reaped.includes(alive.run_id), false)

  const untouched = await queryOne<AgentRunRow>(
    'SELECT * FROM agent_run WHERE run_id = $1',
    [alive.run_id],
  )
  assert.equal(untouched.status, 'Running')
})

test('nothing puts a lost run back on the queue, which is the second half of CN6', async (t) => {
  const { runningRun } = await fixture(t)
  const stalled = await runningRun('not retried', STALE * 2)
  await reapStalledRuns(STALE)

  // The queue is Queued rows, so a terminal run is invisible to a worker asking for work.
  // Nothing in the codebase writes Queued after a run has started; this is what asserts it.
  assert.equal(await claimQueuedRun('a-fresh-worker'), null)

  const lost = await queryOne<AgentRunRow>(
    'SELECT * FROM agent_run WHERE run_id = $1',
    [stalled.run_id],
  )
  assert.equal(lost.status, 'Failed')
  assert.equal(lost.failure_reason, 'worker_lost')

  const runs = await query<AgentRunRow>(
    'SELECT * FROM agent_run WHERE ticket_id = $1',
    [stalled.ticket_id],
  )
  assert.equal(runs.length, 1)
})

test('reaping twice does not touch a run a second time', async (t) => {
  const { runningRun } = await fixture(t)
  const stalled = await runningRun('reaped once', STALE * 2)

  await reapStalledRuns(STALE)
  const first = await queryOne<AgentRunRow>(
    'SELECT * FROM agent_run WHERE run_id = $1',
    [stalled.run_id],
  )
  const again = await reapStalledRuns(STALE)

  assert.equal(again.includes(stalled.run_id), false)
  const second = await queryOne<AgentRunRow>(
    'SELECT * FROM agent_run WHERE run_id = $1',
    [stalled.run_id],
  )
  assert.deepEqual(second.finished_at, first.finished_at)
})

test('asking a run to stop marks it without changing its status', async (t) => {
  const { runningRun } = await fixture(t)
  const live = await runningRun('cancel me', 1)

  await requestRunCancellation(live.run_id)

  const marked = await queryOne<AgentRunRow>(
    'SELECT * FROM agent_run WHERE run_id = $1',
    [live.run_id],
  )
  // Cancelling is this pair of values, not a sixth status.
  assert.equal(marked.status, 'Running')
  assert.notEqual(marked.cancel_requested_at, null)
})
