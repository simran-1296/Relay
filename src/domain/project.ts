// Access runs through project_membership, so a non-member gets nothing back rather
// than a refusal.

import { pool, query } from '#/db/pool.ts'
import { NotAllowed } from '#/domain/errors.ts'
import type { ProjectRow } from '#/shared/rows.ts'
import type { MembershipRole, UserType } from '#/shared/values.ts'

export interface CreateProjectInput {
  name: string
  key: string
  description?: string
  githubOwner?: string
  githubRepo?: string
  defaultBranch?: string
  githubTokenRef?: string
  createdBy: number
}

export async function createProject(
  input: CreateProjectInput,
): Promise<ProjectRow> {
  // Uppercased here so every caller gets it, not just the form. The key is built into
  // ticket names like REL-1 and into branch names, and cannot be changed later.
  const key = input.key.trim().toUpperCase()

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query<ProjectRow>(
      `INSERT INTO project (name, key, description, github_owner, github_repo, default_branch, github_token_ref, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, 'GITHUB_TOKEN'), $8)
       RETURNING *`,
      [
        input.name,
        key,
        input.description ?? null,
        input.githubOwner ?? null,
        input.githubRepo ?? null,
        input.defaultBranch ?? null,
        input.githubTokenRef ?? null,
        input.createdBy,
      ],
    )
    const project = rows[0]
    if (!project)
      throw new Error(`project insert for key ${key} returned no row`)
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

export interface ProjectListItem {
  project_id: number
  key: string
  name: string
  github_owner: string | null
  github_repo: string | null
  open_tickets: number
}

export async function listProjectsForUser(
  userId: number,
): Promise<ProjectListItem[]> {
  // count() is bigint, which the driver hands back as a string. Casting in the query
  // keeps the awkwardness out of the interface above.
  return query<ProjectListItem>(
    `SELECT p.project_id, p.key, p.name, p.github_owner, p.github_repo,
            (count(t.ticket_id) FILTER (WHERE t.status NOT IN ('Done', 'Cancelled')))::int AS open_tickets
     FROM project p
     JOIN project_membership m ON m.project_id = p.project_id AND m.user_id = $1
     LEFT JOIN ticket t ON t.project_id = p.project_id
     GROUP BY p.project_id
     ORDER BY p.name`,
    [userId],
  )
}

export interface ProjectMember {
  user_id: number
  display_name: string
  user_type: UserType
}

// Humans first, then agents, each alphabetically. The picker draws them under two
// headings and relies on that order rather than sorting again.
// An inactive agent is absent rather than greyed: it cannot be assigned to, so offering
// it and refusing would be worse than not offering it. The roster shows them instead.
export async function listProjectMembers(
  projectId: number,
): Promise<ProjectMember[]> {
  return query<ProjectMember>(
    `SELECT u.user_id, u.display_name, u.user_type
     FROM project_membership m
     JOIN "user" u ON u.user_id = m.user_id
     LEFT JOIN agent_profile p ON p.user_id = u.user_id
     WHERE m.project_id = $1
       AND (u.user_type = 'human' OR p.is_active)
     ORDER BY u.user_type DESC, u.display_name`,
    [projectId],
  )
}

export interface ProjectForUser extends ProjectRow {
  role: MembershipRole
}

export async function getProjectForUser(
  key: string,
  userId: number,
): Promise<ProjectForUser | null> {
  const [project] = await query<ProjectForUser>(
    `SELECT p.*, m.role
     FROM project p
     JOIN project_membership m ON m.project_id = p.project_id AND m.user_id = $2
     WHERE p.key = $1`,
    [key, userId],
  )
  return project ?? null
}

export interface UpdateProjectGithubInput {
  key: string
  userId: number
  githubOwner: string | null
  githubRepo: string | null
  defaultBranch: string | null
  githubTokenRef: string
}

// Lead check lives here so the rule holds for the CLI and worker, not just forms.
// The key is not updatable: ticket numbers and branch names are built from it.
export async function updateProjectGithub(
  input: UpdateProjectGithubInput,
): Promise<ProjectRow> {
  const existing = await getProjectForUser(input.key, input.userId)
  if (!existing) {
    throw new NotAllowed(
      `user ${input.userId} cannot reach project ${input.key}`,
    )
  }
  if (existing.role !== 'lead') {
    throw new NotAllowed(
      `user ${input.userId} is not a lead on project ${input.key}`,
    )
  }

  const [project] = await query<ProjectRow>(
    `UPDATE project
     SET github_owner = $2, github_repo = $3, default_branch = $4, github_token_ref = $5
     WHERE project_id = $1
     RETURNING *`,
    [
      existing.project_id,
      input.githubOwner,
      input.githubRepo,
      input.defaultBranch,
      input.githubTokenRef,
    ],
  )
  if (!project) throw new Error(`project ${input.key} not found`)
  return project
}
