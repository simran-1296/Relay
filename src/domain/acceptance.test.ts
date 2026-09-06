// Each merged ticket against the condition written for it before any agent ran.
//
// - Conditions are transcribed from the pre-registration, not invented here
// - Error identity is checked by what it is not, since no condition names a class
// - Two tickets are only half checkable, the prose half is not tested

import { after, test } from 'node:test'
import assert from 'node:assert/strict'

import { pool, query, queryOne } from '#/db/pool.ts'
import { addComment } from '#/domain/comment.ts'
import { NotAllowed } from '#/domain/errors.ts'
import { createProject, updateProjectDescription } from '#/domain/project.ts'
import { registerUser } from '#/domain/auth.ts'
import {
  assignTicket,
  createTicket,
  listBoardTickets,
  listTickets,
} from '#/domain/ticket.ts'
import { describeFailureReason } from '#/shared/failureReasons.ts'
import type { ProjectRow, UserRow } from '#/shared/rows.ts'

const S = Date.now()
const KEY = () =>
  Array.from({ length: 5 }, () =>
    String.fromCharCode(65 + Math.floor(Math.random() * 26)),
  ).join('')

after(() => pool.end())

async function human(tag: string): Promise<UserRow> {
  return queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Acceptance', 'human') RETURNING *`,
    [`acc-${tag}-${S}`, `acc-${tag}-${S}@relay.test`],
  )
}

async function project(tag: string, creator: number): Promise<ProjectRow> {
  return createProject({
    name: `Acceptance ${tag}`,
    key: KEY(),
    createdBy: creator,
  })
}

test('REL-17 a comment that is empty or only whitespace is refused, one with text is stored as typed', async () => {
  const u = await human('c')
  const p = await project('C', u.user_id)
  const t = await createTicket({
    projectId: p.project_id,
    title: 'Comment host',
    creatorId: u.user_id,
    status: 'Todo',
  })

  await assert.rejects(() =>
    addComment({ ticketId: t.ticket_id, authorId: u.user_id, body: '' }),
  )
  await assert.rejects(() =>
    addComment({ ticketId: t.ticket_id, authorId: u.user_id, body: '  \n\t ' }),
  )

  const kept = await addComment({
    ticketId: t.ticket_id,
    authorId: u.user_id,
    body: '  real text  ',
  })
  assert.equal(kept.body, '  real text  ')
})

test('REL-18 tickets in a column read Urgent, High, Medium, Low, None with number breaking ties', async () => {
  const u = await human('o')
  const p = await project('O', u.user_id)
  for (const priority of ['None', 'Low', 'Medium', 'High', 'Urgent'] as const) {
    await createTicket({
      projectId: p.project_id,
      title: `Ordered ${priority}`,
      creatorId: u.user_id,
      status: 'Todo',
      priority,
    })
  }
  const todo = (await listTickets(p.project_id)).filter(
    (t) => t.status === 'Todo',
  )
  assert.deepEqual(
    todo.map((t) => t.priority),
    ['Urgent', 'High', 'Medium', 'Low', 'None'],
  )
})

test('REL-19 a 200 character title padded with spaces is accepted and stored trimmed', async () => {
  const u = await human('t')
  const p = await project('T', u.user_id)
  const title = 'a'.repeat(200)
  const made = await createTicket({
    projectId: p.project_id,
    title: `   ${title}   `,
    creatorId: u.user_id,
    status: 'Todo',
  })
  assert.equal(made.title, title)
})

test('REL-21 a project description over 500 characters is refused and the message names the limit', async () => {
  const u = await human('d')
  await assert.rejects(
    () =>
      createProject({
        name: 'Too long',
        key: KEY(),
        description: 'x'.repeat(501),
        createdBy: u.user_id,
      }),
    (err: Error) => {
      assert.ok(!(err instanceof NotAllowed))
      assert.match(err.message, /500/)
      return true
    },
  )
  const ok = await createProject({
    name: 'Exactly five hundred',
    key: KEY(),
    description: 'x'.repeat(500),
    createdBy: u.user_id,
  })
  assert.equal(ok.description?.length, 500)
  const empty = await createProject({
    name: 'No description',
    key: KEY(),
    createdBy: u.user_id,
  })
  assert.ok(empty)
  await assert.rejects(() =>
    updateProjectDescription({
      key: empty.key,
      userId: u.user_id,
      description: 'y'.repeat(501),
    }),
  )
  const cleared = await updateProjectDescription({
    key: empty.key,
    userId: u.user_id,
    description: null,
  })
  assert.equal(cleared.description, null)
})

test('REL-26 assigning to an inactive agent is refused with its own error and creates no run', async () => {
  const u = await human('a')
  const p = await project('A', u.user_id)
  const agent = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Switched off', 'agent') RETURNING *`,
    [`acc-off-${S}`, `acc-off-${S}@relay.local`],
  )
  await query(
    `INSERT INTO agent_profile (user_id, model_name, system_prompt, max_turns, token_budget, is_active)
     VALUES ($1, 'claude-sonnet-5', 'x', 20, 30000, false)`,
    [agent.user_id],
  )
  await query(
    `INSERT INTO project_membership (project_id, user_id, role) VALUES ($1, $2, 'member')`,
    [p.project_id, agent.user_id],
  )
  const t = await createTicket({
    projectId: p.project_id,
    title: 'For an inactive agent',
    creatorId: u.user_id,
    status: 'Todo',
  })

  await assert.rejects(
    () => assignTicket(t.ticket_id, agent.user_id),
    (err: Error) => {
      assert.ok(!(err instanceof NotAllowed))
      return true
    },
  )
  const runs = await query(
    'SELECT run_id FROM agent_run WHERE ticket_id = $1',
    [t.ticket_id],
  )
  assert.equal(runs.length, 0)
})

test('REL-27 a taken username or email is refused with its own error, and the message names neither field', async () => {
  const first = await registerUser({
    username: `dup-${S}`,
    email: `dup-${S}@relay.test`,
    password: 'relay-dev-password',
  })
  assert.ok(first)
  const said: string[] = []
  for (const dup of [
    { username: `dup-${S}`, email: `other-${S}@relay.test` },
    { username: `other-${S}`, email: `dup-${S}@relay.test` },
  ]) {
    await assert.rejects(
      () => registerUser({ ...dup, password: 'relay-dev-password' }),
      (err: Error) => {
        assert.ok(!(err instanceof NotAllowed))
        said.push(err.message)
        return true
      },
    )
  }
  assert.equal(
    said[0],
    said[1],
    'a username clash and an email clash must read the same, or the form tells you which exists',
  )
})

test('REL-29 the board still returns every field a card renders', async () => {
  const u = await human('b')
  const p = await project('B', u.user_id)
  await createTicket({
    projectId: p.project_id,
    title: 'On the board',
    creatorId: u.user_id,
    status: 'Todo',
  })
  const [card] = await listBoardTickets(p.project_id)
  assert.ok(card, 'the board returned no tickets')
  for (const field of [
    'ticket_id',
    'number',
    'title',
    'status',
    'priority',
    'assignee_display_name',
  ]) {
    assert.ok(field in card, `board ticket is missing ${field}`)
  }
})

// The eleven values migration 006's check constraint allows.
const FAILURE_REASONS = [
  'worker_lost',
  'budget_exceeded',
  'max_turns',
  'response_truncated',
  'tool_error',
  'github_error',
  'refusal',
  'unrecognised_stop',
  'agent_blocked',
  'no_completion_marker',
  'sandbox_error',
] as const

test('REL-30 every failure reason a run can carry has wording, and none is the stored value', () => {
  for (const reason of FAILURE_REASONS) {
    const words = describeFailureReason(reason)
    assert.ok(words && words.length > 0, `${reason} has no wording`)
    assert.notEqual(words, reason, `${reason} is shown as its stored value`)
  }
})
