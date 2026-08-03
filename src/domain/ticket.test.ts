// Ticket number allocation under concurrency, against a real database. The guarantee
// lives in the row lock, not in anything visible from the calling code.

import { after, test } from 'node:test'
import assert from 'node:assert/strict'

import { pool, query, queryOne } from '#/db/pool.ts'
import { createProject } from '#/domain/project.ts'
import { createTicket } from '#/domain/ticket.ts'
import type { ProjectRow, UserRow } from '#/shared/rows.ts'

// More callers than the pool has connections, on purpose. The ones that queue
// still have to read next_ticket_number after the earlier writers commit.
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

  // allSettled rather than all: on failure the cleanup below has to run against a
  // database nobody is still writing to, or it races the calls that are in flight.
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
