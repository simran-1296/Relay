// Queue is agent_run, exclusion is postgres. Both claims are about the database.
//
// - Assertions name this run, claims are global and files run in parallel
// - skip locked makes a second claim return instead of waiting behind the lock
// - Skipped is not consumed, the row is still there once the lock is gone
// - Claiming is a state change, the same row cannot be taken twice
// - An uncommitted assignment is invisible, claiming it could mean running a rolled back one
// - First two pass with plain for update, only the third holds a lock open by hand

import { after, test } from 'node:test'
import assert from 'node:assert/strict'

import { pool, query, queryOne } from '#/db/pool.ts'
import { createProject } from '#/domain/project.ts'
import { claimQueuedRun } from '#/domain/run.ts'
import { assignTicket, createTicket } from '#/domain/ticket.ts'
import type { AgentRunRow, ProjectRow, UserRow } from '#/shared/rows.ts'

after(() => pool.end())

async function fixture(t: { after: (fn: () => Promise<unknown>) => void }) {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const human = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Claim test', 'human') RETURNING *`,
    [`clm-${suffix}`, `clm-${suffix}@relay.test`],
  )
  const agent = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Claim test agent', 'agent') RETURNING *`,
    [`clmbot-${suffix}`, `clmbot-${suffix}@relay.test`],
  )
  const project: ProjectRow = await createProject({
    name: 'Claim test',
    key: `clm${Date.now()}${Math.floor(Math.random() * 1000)}`,
    createdBy: human.user_id,
  })

  t.after(async () => {
    await query(
      'DELETE FROM run_event WHERE run_id IN (SELECT run_id FROM agent_run WHERE ticket_id IN (SELECT ticket_id FROM ticket WHERE project_id = $1))',
      [project.project_id],
    )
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

  async function queueRun(title: string) {
    const ticket = await createTicket({
      projectId: project.project_id,
      title,
      creatorId: human.user_id,
    })
    const { run } = await assignTicket(ticket.ticket_id, agent.user_id)
    return run!
  }

  return { human, agent, project, queueRun }
}

test('two workers racing for one run produce exactly one claim', async (t) => {
  const { queueRun } = await fixture(t)
  const run = await queueRun('Only one of these may win')

  const [first, second] = await Promise.all([
    claimQueuedRun('worker-a'),
    claimQueuedRun('worker-b'),
  ])

  const mine = [first, second].filter((claim) => claim?.run_id === run.run_id)
  assert.equal(mine.length, 1)
  assert.ok(['worker-a', 'worker-b'].includes(mine[0]?.worker_id ?? ''))
})

test('two workers and two runs take one each and not both taking one', async (t) => {
  const { queueRun } = await fixture(t)
  await queueRun('First queued')
  await queueRun('Second queued')

  const [first, second] = await Promise.all([
    claimQueuedRun('worker-a'),
    claimQueuedRun('worker-b'),
  ])

  assert.ok(first)
  assert.ok(second)
  assert.notEqual(first.run_id, second.run_id)
})

test('a locked row is stepped over instead of waited on', async (t) => {
  const { queueRun } = await fixture(t)
  const run = await queueRun('Locked by someone else')

  const holder = await pool.connect()
  try {
    await holder.query('BEGIN')
    await holder.query(
      'SELECT run_id FROM agent_run WHERE run_id = $1 FOR UPDATE',
      [run.run_id],
    )

    assert.equal(await claimQueuedRun('worker-b'), null)

    await holder.query('ROLLBACK')
  } finally {
    holder.release()
  }

  const reclaimed = await claimQueuedRun('worker-b')
  assert.equal(reclaimed?.run_id, run.run_id)
})

test('a claimed run is Running and carries the worker that took it', async (t) => {
  const { queueRun } = await fixture(t)
  const run = await queueRun('Claimed once')

  const claimed = await claimQueuedRun('worker-a')
  assert.ok(claimed)
  assert.equal(claimed.status, 'Running')
  assert.equal(claimed.worker_id, 'worker-a')
  assert.ok(claimed.started_at)
  assert.ok(claimed.heartbeat_at)

  assert.equal(await claimQueuedRun('worker-b'), null)
  const row = await queryOne<AgentRunRow>(
    'SELECT * FROM agent_run WHERE run_id = $1',
    [run.run_id],
  )
  assert.equal(row.status, 'Running')
})

test('a run is invisible to a worker until the assignment commits', async (t) => {
  const { human, agent, project } = await fixture(t)
  const ticket = await createTicket({
    projectId: project.project_id,
    title: 'Not yet committed',
    creatorId: human.user_id,
  })

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO agent_run (ticket_id, agent_id, status, "trigger")
       VALUES ($1, $2, 'Queued', 'assignment')`,
      [ticket.ticket_id, agent.user_id],
    )

    assert.equal(await claimQueuedRun('worker-a'), null)
    await client.query('COMMIT')
  } finally {
    client.release()
  }

  const claimed = await claimQueuedRun('worker-a')
  assert.equal(claimed?.ticket_id, ticket.ticket_id)
})
