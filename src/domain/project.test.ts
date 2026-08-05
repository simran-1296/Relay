// Covers the rules the domain owns rather than borrows from the database: key
// normalisation, the creator's lead membership, and who is allowed to change
// a project.

import { after, test } from 'node:test'
import assert from 'node:assert/strict'

import { pool, query, queryOne } from '#/db/pool.ts'
import { NotAllowed } from '#/domain/errors.ts'
import {
  createProject,
  getProjectForUser,
  updateProjectGithub,
} from '#/domain/project.ts'
import type { UserRow } from '#/shared/rows.ts'

after(() => pool.end())

async function makeUser(suffix: number) {
  return queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Project test', 'human')
     RETURNING *`,
    [`projtest-${suffix}`, `projtest-${suffix}@relay.test`],
  )
}

async function cleanUp(userId: number) {
  await query(
    'DELETE FROM project_membership WHERE project_id IN (SELECT project_id FROM project WHERE created_by = $1)',
    [userId],
  )
  await query('DELETE FROM project WHERE created_by = $1', [userId])
  await query('DELETE FROM "user" WHERE user_id = $1', [userId])
}

test('a lowercase key is stored uppercase', async (t) => {
  const user = await makeUser(Date.now())
  t.after(() => cleanUp(user.user_id))

  const project = await createProject({
    name: 'Lower case key',
    key: ` tst${user.user_id} `,
    createdBy: user.user_id,
  })

  assert.equal(project.key, `TST${user.user_id}`)
})

test('the creator is a lead on the project they created', async (t) => {
  const user = await makeUser(Date.now() + 1)
  t.after(() => cleanUp(user.user_id))

  const created = await createProject({
    name: 'Lead membership',
    key: `led${user.user_id}`,
    createdBy: user.user_id,
  })

  const loaded = await getProjectForUser(created.key, user.user_id)
  assert.equal(loaded?.role, 'lead')
})

test('a member cannot change the github settings', async (t) => {
  const lead = await makeUser(Date.now() + 10)
  const member = await makeUser(Date.now() + 11)
  t.after(async () => {
    await cleanUp(lead.user_id)
    await query('DELETE FROM "user" WHERE user_id = $1', [member.user_id])
  })

  const project = await createProject({
    name: 'Lead only',
    key: `mem${lead.user_id}`,
    createdBy: lead.user_id,
  })
  await query(
    `INSERT INTO project_membership (project_id, user_id, role) VALUES ($1, $2, 'member')`,
    [project.project_id, member.user_id],
  )

  await assert.rejects(
    () =>
      updateProjectGithub({
        key: project.key,
        userId: member.user_id,
        githubOwner: 'hijack',
        githubRepo: 'x',
        defaultBranch: 'main',
        githubTokenRef: 'GITHUB_TOKEN',
      }),
    NotAllowed,
  )

  const unchanged = await getProjectForUser(project.key, lead.user_id)
  assert.equal(unchanged?.github_owner, null)
})

test('someone with no membership cannot reach a project at all', async (t) => {
  const lead = await makeUser(Date.now() + 20)
  const outsider = await makeUser(Date.now() + 21)
  t.after(async () => {
    await cleanUp(lead.user_id)
    await query('DELETE FROM "user" WHERE user_id = $1', [outsider.user_id])
  })

  const project = await createProject({
    name: 'Not yours',
    key: `out${lead.user_id}`,
    createdBy: lead.user_id,
  })

  assert.equal(await getProjectForUser(project.key, outsider.user_id), null)
  await assert.rejects(
    () =>
      updateProjectGithub({
        key: project.key,
        userId: outsider.user_id,
        githubOwner: 'hijack',
        githubRepo: 'x',
        defaultBranch: 'main',
        githubTokenRef: 'GITHUB_TOKEN',
      }),
    NotAllowed,
  )
})

test('two projects cannot share a key', async (t) => {
  const user = await makeUser(Date.now() + 2)
  t.after(() => cleanUp(user.user_id))

  const key = `dup${user.user_id}`
  await createProject({ name: 'First', key, createdBy: user.user_id })

  // Case-insensitively the same key, which is the point: normalising before the insert
  // is what lets the unique constraint see them as a clash at all.
  await assert.rejects(() =>
    createProject({
      name: 'Second',
      key: key.toUpperCase(),
      createdBy: user.user_id,
    }),
  )
})
