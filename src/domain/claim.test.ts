// The queue is the agent_run table and the exclusion is Postgres, so both claims below
// are about the database rather than about anything visible in the calling code.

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

  // Asserted against this run rather than against how many claims came back, because
  // the claim is deliberately global and node runs test files in parallel: the other
  // worker may legitimately have taken a run queued by a different file.
  const mine = [first, second].filter((claim) => claim?.run_id === run.run_id)
  assert.equal(mine.length, 1)
  assert.ok(['worker-a', 'worker-b'].includes(mine[0]?.worker_id ?? ''))
})

test('two workers and two runs take one each rather than both taking one', async (t) => {
  const { queueRun } = await fixture(t)
  await queueRun('First queued')
  await queueRun('Second queued')

  const [first, second] = await Promise.all([
    claimQueuedRun('worker-a'),
    claimQueuedRun('worker-b'),
  ])

  // The point of SKIP LOCKED rather than plain FOR UPDATE: the second worker steps over
  // the locked row and takes the next one instead of waiting behind it.
  assert.ok(first)
  assert.ok(second)
  assert.notEqual(first.run_id, second.run_id)
})

// The two tests above pass with plain FOR UPDATE as well: issuing both claims together
// is not contention, because the first UPDATE finishes before the second starts. This
// one holds a lock open by hand, which is the only way to make a worker meet one.
test('a locked row is stepped over rather than waited on', async (t) => {
  const { queueRun } = await fixture(t)
  const run = await queueRun('Locked by someone else')

  const holder = await pool.connect()
  try {
    await holder.query('BEGIN')
    await holder.query(
      'SELECT run_id FROM agent_run WHERE run_id = $1 FOR UPDATE',
      [run.run_id],
    )

    // SKIP LOCKED is what makes this return rather than block until the ROLLBACK below.
    // Without it this line waits, the test times out, and a worker in production would
    // sit idle behind one slow claim instead of finding other work.
    assert.equal(await claimQueuedRun('worker-b'), null)

    await holder.query('ROLLBACK')
  } finally {
    holder.release()
  }

  // The row was only skipped, not consumed: it is still there once the lock is gone.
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

  // Claiming is a state change, not a peek: the same row cannot be taken twice.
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

    // Uncommitted, so nothing outside this transaction can see it. A worker claiming
    // here would be executing a run whose assignment might still roll back.
    assert.equal(await claimQueuedRun('worker-a'), null)
    await client.query('COMMIT')
  } finally {
    client.release()
  }

  const claimed = await claimQueuedRun('worker-a')
  assert.equal(claimed?.ticket_id, ticket.ticket_id)
})
