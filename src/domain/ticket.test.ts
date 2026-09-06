// Number allocation under concurrency. The guarantee is the row lock.
//
// - More callers than pool connections, on purpose
// - allSettled not all, cleanup needs a database nobody is writing to
// - coalesce is what makes a partial update partial

import { after, test } from 'node:test'
import assert from 'node:assert/strict'

import { pool, query, queryOne } from '#/db/pool.ts'
import { createProject } from '#/domain/project.ts'
import {
  createTicket,
  getTicketByNumber,
  listTickets,
  updateTicket,
} from '#/domain/ticket.ts'
import type { ProjectRow, UserRow } from '#/shared/rows.ts'

const CONCURRENT = 40

after(() => pool.end())

test('concurrent createTicket calls never reuse a number', async (t) => {
  const suffix = Date.now()
  const creator = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Concurrency test', 'human')
     RETURNING *`,
    [`test-${suffix}`, `test-${suffix}@relay.test`],
  )
  const project = await createProject({
    name: 'Concurrency test',
    key: `TST${suffix}`,
    createdBy: creator.user_id,
  })

  t.after(async () => {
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
  })

  const results = await Promise.allSettled(
    Array.from({ length: CONCURRENT }, (_, index) =>
      createTicket({
        projectId: project.project_id,
        title: `Ticket ${index + 1}`,
        creatorId: creator.user_id,
      }),
    ),
  )

  const rejected = results
    .filter((result) => result.status === 'rejected')
    .map((result) => String(result.reason))
  assert.deepEqual(rejected, [])

  const numbers = results
    .filter((result) => result.status === 'fulfilled')
    .map((result) => result.value.number)
    .sort((a, b) => a - b)
  assert.deepEqual(
    numbers,
    Array.from({ length: CONCURRENT }, (_, index) => index + 1),
  )

  const refreshed = await queryOne<ProjectRow>(
    'SELECT * FROM project WHERE project_id = $1',
    [project.project_id],
  )
  assert.equal(refreshed.next_ticket_number, CONCURRENT + 1)
})

test('updateTicket changes only the fields it is given', async (t) => {
  const suffix = Date.now()
  const creator = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Update test', 'human')
     RETURNING *`,
    [`upd-${suffix}`, `upd-${suffix}@relay.test`],
  )
  const project = await createProject({
    name: 'Update test',
    key: `upd${suffix}`,
    createdBy: creator.user_id,
  })

  t.after(async () => {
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
  })

  const ticket = await createTicket({
    projectId: project.project_id,
    title: 'Original title',
    description: 'Original description',
    priority: 'Low',
    creatorId: creator.user_id,
  })

  const updated = await updateTicket({
    ticketId: ticket.ticket_id,
    status: 'In Review',
  })

  assert.equal(updated.status, 'In Review')
  assert.equal(updated.title, 'Original title')
  assert.equal(updated.description, 'Original description')
  assert.equal(updated.priority, 'Low')

  const reloaded = await getTicketByNumber(project.project_id, ticket.number)
  assert.ok(reloaded)
  assert.equal(reloaded.status, 'In Review')
  assert.equal(reloaded.creator_display_name, 'Update test')
})

test('listTickets orders by priority then by number', async (t) => {
  const suffix = Date.now()
  const creator = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Order test', 'human')
     RETURNING *`,
    [`ord-${suffix}`, `ord-${suffix}@relay.test`],
  )
  const project = await createProject({
    name: 'Order test',
    key: `ord${suffix}`,
    createdBy: creator.user_id,
  })

  t.after(async () => {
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
  })

  const none = await createTicket({
    projectId: project.project_id,
    title: 'Raised early, no priority',
    priority: 'None',
    creatorId: creator.user_id,
  })
  const urgent = await createTicket({
    projectId: project.project_id,
    title: 'Raised late, urgent',
    priority: 'Urgent',
    creatorId: creator.user_id,
  })
  const highFirst = await createTicket({
    projectId: project.project_id,
    title: 'High, earlier of the two',
    priority: 'High',
    creatorId: creator.user_id,
  })
  const highSecond = await createTicket({
    projectId: project.project_id,
    title: 'High, later of the two',
    priority: 'High',
    creatorId: creator.user_id,
  })

  const tickets = await listTickets(project.project_id)
  assert.deepEqual(
    tickets.map((ticket) => ticket.ticket_id),
    [
      urgent.ticket_id,
      highFirst.ticket_id,
      highSecond.ticket_id,
      none.ticket_id,
    ],
  )
})
