// Project creation. The project and its creator's lead membership are written in one
// transaction, so a project cannot exist with nobody able to administer it.

import { pool } from '#/db/pool.ts'
import type { ProjectRow } from '#/shared/rows.ts'

export interface CreateProjectInput {
  name: string
  key: string
  description?: string
  githubOwner?: string
  githubRepo?: string
  defaultBranch?: string
  createdBy: number
}

export async function createProject(
  input: CreateProjectInput,
): Promise<ProjectRow> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query<ProjectRow>(
      `INSERT INTO project (name, key, description, github_owner, github_repo, default_branch, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        input.name,
        input.key,
        input.description ?? null,
        input.githubOwner ?? null,
        input.githubRepo ?? null,
        input.defaultBranch ?? null,
        input.createdBy,
      ],
    )
    const project = rows[0]
    if (!project)
      throw new Error(`project insert for key ${input.key} returned no row`)
    await client.query(
      `INSERT INTO project_membership (project_id, user_id, role) VALUES ($1, $2, 'lead')`,
      [project.project_id, input.createdBy],
    )
    await client.query('COMMIT')
    return project
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}
