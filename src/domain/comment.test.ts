// REL-17: Reject a comment that is only whitespace.
// Covers addComment's validation, using a real ticket and project.
// Cleans up its own rows, following ticket.test.ts's pattern.

import { after, test } from 'node:test'
import assert from 'node:assert/strict'

import { pool, query, queryOne } from '#/db/pool.ts'
import { addComment } from '#/domain/comment.ts'
import { InvalidComment } from '#/domain/errors.ts'
import { createProject } from '#/domain/project.ts'
import { createTicket } from '#/domain/ticket.ts'
import type { UserRow } from '#/shared/rows.ts'

after(() => pool.end())

async function setUp(suffix: number) {
  const creator = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Comment test', 'human')
     RETURNING *`,
    [`cmt-${suffix}`, `cmt-${suffix}@relay.test`],
  )
  const project = await createProject({
    name: 'Comment test',
    key: `CMT${suffix}`,
    createdBy: creator.user_id,
  })
  const ticket = await createTicket({
    projectId: project.project_id,
    title: 'Comment test ticket',
    creatorId: creator.user_id,
  })
  return { creator, project, ticket }
}

async function tearDown(
  creator: UserRow,
  project: { project_id: number },
) {
  await query('DELETE FROM comment WHERE ticket_id IN (SELECT ticket_id FROM ticket WHERE project_id = $1)', [
    project.project_id,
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
  await query('DELETE FROM "user" WHERE user_id = $1', [creator.user_id])
}

test('addComment rejects an empty body', async (t) => {
  const { creator, project, ticket } = await setUp(Date.now())
  t.after(() => tearDown(creator, project))

  await assert.rejects(
    addComment({
      ticketId: ticket.ticket_id,
      authorId: creator.user_id,
      body: '',
    }),
    InvalidComment,
  )
})

test('addComment rejects a body of only spaces and newlines', async (t) => {
  const { creator, project, ticket } = await setUp(Date.now() + 1)
  t.after(() => tearDown(creator, project))

  await assert.rejects(
    addComment({
      ticketId: ticket.ticket_id,
      authorId: creator.user_id,
      body: '   \n  \n\t ',
    }),
    InvalidComment,
  )
})

test('addComment stores text with surrounding spaces as typed', async (t) => {
  const { creator, project, ticket } = await setUp(Date.now() + 2)
  t.after(() => tearDown(creator, project))

  const comment = await addComment({
    ticketId: ticket.ticket_id,
    authorId: creator.user_id,
    body: '  hello there  ',
  })

  assert.equal(comment.body, '  hello there  ')
})
