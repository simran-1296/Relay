// One active run per ticket, and event ordering, both against a real database. Neither
// guarantee is visible from the calling code: one is a partial index, one is a row lock.

import { after, test } from 'node:test'
import assert from 'node:assert/strict'

import { pool, query, queryOne } from '#/db/pool.ts'
import { RunAlreadyActive } from '#/domain/errors.ts'
import { createProject } from '#/domain/project.ts'
import {
  appendRunEvent,
  createRunForAssignment,
  listRunEvents,
} from '#/domain/run.ts'
import { assignTicket, createTicket } from '#/domain/ticket.ts'
import type { ProjectRow, UserRow } from '#/shared/rows.ts'

after(() => pool.end())

// One human to create things and one agent to assign them to, plus a project and a
// ticket. Returned rather than seeded globally so each test cleans up after itself.
async function fixture(t: { after: (fn: () => Promise<unknown>) => void }) {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const human = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Run test', 'human') RETURNING *`,
    [`run-${suffix}`, `run-${suffix}@relay.test`],
  )
  const agent = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Run test agent', 'agent') RETURNING *`,
    [`bot-${suffix}`, `bot-${suffix}@relay.test`],
  )
  const project: ProjectRow = await createProject({
    name: 'Run test',
    key: `run${Date.now()}${Math.floor(Math.random() * 1000)}`,
    createdBy: human.user_id,
  })
  const ticket = await createTicket({
    projectId: project.project_id,
    title: 'Run test ticket',
    creatorId: human.user_id,
  })

  t.after(async () => {
    await query(
      'DELETE FROM run_event WHERE run_id IN (SELECT run_id FROM agent_run WHERE ticket_id = $1)',
      [ticket.ticket_id],
    )
    await query('DELETE FROM agent_run WHERE ticket_id = $1', [
      ticket.ticket_id,
    ])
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

  return { human, agent, project, ticket }
}

test('assigning to an agent queues exactly one run', async (t) => {
  const { agent, ticket } = await fixture(t)

  const result = await assignTicket(ticket.ticket_id, agent.user_id)

  assert.equal(result.ticket.assignee_id, agent.user_id)
  assert.ok(result.run)
  assert.equal(result.run.status, 'Queued')
  assert.equal(result.run.trigger, 'assignment')
  // Written at clone time, so a queued run has none yet.
  assert.equal(result.run.base_sha, null)
})

test('assigning to a human queues nothing', async (t) => {
  const { human, ticket } = await fixture(t)

  const result = await assignTicket(ticket.ticket_id, human.user_id)

  assert.equal(result.run, null)
  const runs = await query('SELECT * FROM agent_run WHERE ticket_id = $1', [
    ticket.ticket_id,
  ])
  assert.equal(runs.length, 0)
})

test('concurrent assignments to one ticket produce one run, not two', async (t) => {
  const { agent, ticket } = await fixture(t)

  const results = await Promise.allSettled([
    assignTicket(ticket.ticket_id, agent.user_id),
    assignTicket(ticket.ticket_id, agent.user_id),
  ])

  const rejected = results.filter((result) => result.status === 'rejected')
  assert.equal(rejected.length, 1)
  assert.ok(rejected[0]?.reason instanceof RunAlreadyActive)

  const runs = await query('SELECT * FROM agent_run WHERE ticket_id = $1', [
    ticket.ticket_id,
  ])
  assert.equal(runs.length, 1)
})

// The test above never reaches the index: assignTicket updates the ticket first, and
// that row lock serialises the two callers before either reads agent_run. This one
// holds both transactions open so the second insert really does meet the index.
test('the partial index refuses a second run when the check cannot', async (t) => {
  const { agent, ticket } = await fixture(t)
  const first = await pool.connect()
  const second = await pool.connect()

  try {
    await first.query('BEGIN')
    await second.query('BEGIN')

    await createRunForAssignment(first, ticket.ticket_id, agent.user_id)
    // Started before the first commits, so its check sees no active run and it goes on
    // to insert. The insert then blocks on the index until the first transaction lands.
    const blocked = createRunForAssignment(
      second,
      ticket.ticket_id,
      agent.user_id,
    )

    await first.query('COMMIT')
    await assert.rejects(() => blocked, RunAlreadyActive)
    await second.query('ROLLBACK')
  } finally {
    first.release()
    second.release()
  }

  const runs = await query('SELECT * FROM agent_run WHERE ticket_id = $1', [
    ticket.ticket_id,
  ])
  assert.equal(runs.length, 1)
})

test('a second assignment is refused while the first run is still active', async (t) => {
  const { agent, ticket } = await fixture(t)

  await assignTicket(ticket.ticket_id, agent.user_id)
  await assert.rejects(
    () => assignTicket(ticket.ticket_id, agent.user_id),
    RunAlreadyActive,
  )
})

test('a finished run does not block the next one', async (t) => {
  const { agent, ticket } = await fixture(t)

  const first = await assignTicket(ticket.ticket_id, agent.user_id)
  assert.ok(first.run)
  await query(`UPDATE agent_run SET status = 'Succeeded' WHERE run_id = $1`, [
    first.run.run_id,
  ])

  // The index only covers Queued and Running, which is the whole reason it is partial.
  const second = await assignTicket(ticket.ticket_id, agent.user_id)
  assert.ok(second.run)
  assert.notEqual(second.run.run_id, first.run.run_id)
})

test('concurrent appends give every event its own seq', async (t) => {
  const { agent, ticket } = await fixture(t)
  const { run } = await assignTicket(ticket.ticket_id, agent.user_id)
  assert.ok(run)

  const results = await Promise.allSettled(
    Array.from({ length: 12 }, (_, index) =>
      appendRunEvent({
        runId: run.run_id,
        eventType: 'turn',
        payload: { turn: index },
      }),
    ),
  )
  assert.deepEqual(
    results.filter((result) => result.status === 'rejected').map(String),
    [],
  )

  const events = await listRunEvents(run.run_id)
  assert.deepEqual(
    events.map((event) => event.seq),
    Array.from({ length: 12 }, (_, index) => index + 1),
  )
})

test('the payload comes back as the object that went in', async (t) => {
  const { agent, ticket } = await fixture(t)
  const { run } = await assignTicket(ticket.ticket_id, agent.user_id)
  assert.ok(run)

  await appendRunEvent({
    runId: run.run_id,
    eventType: 'tool_call',
    payload: { name: 'write_file', input: { path: 'src/a.ts' } },
  })

  const [event] = await listRunEvents(run.run_id)
  assert.ok(event)
  assert.deepEqual(event.payload, {
    name: 'write_file',
    input: { path: 'src/a.ts' },
  })
})
