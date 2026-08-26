// The writer-reviewer arm. A review run is an ordinary run with a different trigger: same
// claim, same guardrails, same event log, and the same CN5 guard on the way in.

import { after, test } from 'node:test'
import assert from 'node:assert/strict'

import { buildSystemPrompt } from '#/agent/preamble.ts'
import { pool, query, queryOne } from '#/db/pool.ts'
import { RunAlreadyActive } from '#/domain/errors.ts'
import { createProject } from '#/domain/project.ts'
import { createRunForAssignment, reviewTargetFor } from '#/domain/run.ts'
import { createTicket } from '#/domain/ticket.ts'
import type {
  AgentRunRow,
  ProjectRow,
  TicketRow,
  UserRow,
} from '#/shared/rows.ts'

after(() => pool.end())

async function fixture(t: { after: (fn: () => Promise<unknown>) => void }) {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const human = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Review test', 'human') RETURNING *`,
    [`rv-${suffix}`, `rv-${suffix}@relay.test`],
  )
  const agent = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Review test agent', 'agent') RETURNING *`,
    [`rvbot-${suffix}`, `rvbot-${suffix}@relay.test`],
  )
  const project: ProjectRow = await createProject({
    name: 'Review test',
    key: `rv${Date.now()}${Math.floor(Math.random() * 1000)}`,
    createdBy: human.user_id,
  })
  const ticket: TicketRow = await createTicket({
    projectId: project.project_id,
    title: 'Something to review',
    creatorId: human.user_id,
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

  async function finishedRun(
    trigger: string,
    prNumber: number | null,
    minutesAgo: number,
  ) {
    return queryOne<AgentRunRow>(
      `INSERT INTO agent_run
         (ticket_id, agent_id, status, "trigger", branch_name, pr_number, pr_state,
          started_at, finished_at)
       VALUES ($1, $2, 'Succeeded', $3, $4, $5, $6,
               now() - make_interval(mins => $7::int),
               now() - make_interval(mins => $7::int))
       RETURNING *`,
      [
        ticket.ticket_id,
        agent.user_id,
        trigger,
        prNumber === null ? null : `agent/REL-${prNumber}-something`,
        prNumber,
        prNumber === null ? null : 'Open',
        minutesAgo,
      ],
    )
  }

  return { human, agent, project, ticket, finishedRun }
}

test('a review run reviews the writer, not the previous review', async (t) => {
  const { ticket, finishedRun } = await fixture(t)
  const writer = await finishedRun('assignment', 7, 30)
  await finishedRun('review', null, 20)

  const target = await reviewTargetFor(ticket.ticket_id)
  assert.ok(target)
  assert.equal(target.run_id, writer.run_id)
  assert.equal(target.pr_number, 7)
})

test('a run that opened no pull request is not reviewable', async (t) => {
  const { ticket, finishedRun } = await fixture(t)
  await finishedRun('assignment', null, 30)

  assert.equal(await reviewTargetFor(ticket.ticket_id), null)
})

test('the most recent writer wins when a ticket has been run twice', async (t) => {
  const { ticket, finishedRun } = await fixture(t)
  await finishedRun('assignment', 7, 60)
  const second = await finishedRun('assignment', 9, 10)

  const target = await reviewTargetFor(ticket.ticket_id)
  assert.ok(target)
  assert.equal(target.run_id, second.run_id)
})

test('a review run is created through the same function, so CN5 still holds', async (t) => {
  const { agent, ticket, finishedRun } = await fixture(t)
  await finishedRun('assignment', 7, 30)

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const review = await createRunForAssignment(
      client,
      ticket.ticket_id,
      agent.user_id,
      'review',
    )
    assert.equal(review.trigger, 'review')
    assert.equal(review.status, 'Queued')

    // The guard is not bypassed by the new trigger: the review run is itself active now.
    await assert.rejects(
      () =>
        createRunForAssignment(
          client,
          ticket.ticket_id,
          agent.user_id,
          'review',
        ),
      RunAlreadyActive,
    )
    await client.query('ROLLBACK')
  } finally {
    client.release()
  }
})

test('the reviewer is not told to write files or to commit', () => {
  const shared = {
    agentSystemPrompt: 'You are a reviewer.',
    repo: 'simran-1296/Relay',
    branch: 'agent/REL-9-something',
  }
  const write = buildSystemPrompt({ ...shared, kind: 'write' })
  const review = buildSystemPrompt({ ...shared, kind: 'review' })

  // The reviewer does mention COMMIT:, in the sentence forbidding it, so the assertion
  // has to be about the instruction rather than about the word appearing.
  assert.match(
    write.stable,
    /The COMMIT: line, which you write only after DONE:/,
  )
  assert.match(review.stable, /Write no COMMIT: line/)
  assert.match(review.stable, /reviewing, not changing/)

  // Both keep the finishing contract, so ending() reads either the same way.
  assert.match(review.stable, /DONE:/)
  assert.match(review.stable, /BLOCKED:/)

  // And the reviewer is told its output goes nowhere near a commit.
  assert.match(review.perRun, /Nothing you write is committed or pushed/)
  assert.match(write.perRun, /Committing, pushing and opening a pull request/)
})
