// REL-24: Create and edit agent profiles.
// Functions to create and update agent profiles with their system prompts and settings.
// Handles both the user record and the agent_profile record as a unit.

import { pool, queryOne } from '#/db/pool.ts'
import { NotAllowed } from '#/domain/errors.ts'
import { getProjectForUser } from '#/domain/project.ts'
import type { AgentProfileRow, UserRow } from '#/shared/rows.ts'

export interface CreateAgentInput {
  projectKey: string
  userId: number
  username: string
  displayName: string
  model: string
  instructions: string
  turnLimit: number
  tokenBudget: number
  isActive: boolean
}

export async function createAgent(
  input: CreateAgentInput,
): Promise<{ user: UserRow; profile: AgentProfileRow }> {
  const project = await getProjectForUser(input.projectKey, input.userId)
  if (!project) {
    throw new NotAllowed(
      `user ${input.userId} cannot reach project ${input.projectKey}`,
    )
  }
  if (project.role !== 'lead') {
    throw new NotAllowed(
      `user ${input.userId} is not a lead on project ${input.projectKey}`,
    )
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    // Create the user record
    const userResult = await client.query<UserRow>(
      `INSERT INTO "user" (username, email, display_name, user_type)
       VALUES ($1, $2, $3, 'agent')
       RETURNING *`,
      [
        input.username.trim(),
        `${input.username.trim()}@relay.local`,
        input.displayName.trim(),
      ],
    )
    const user = userResult.rows[0]
    if (!user) throw new Error(`user insert returned no row`)

    // Create the agent profile
    const profileResult = await client.query<AgentProfileRow>(
      `INSERT INTO agent_profile (user_id, model_name, system_prompt, max_turns, token_budget, is_active)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        user.user_id,
        input.model.trim(),
        input.instructions.trim(),
        input.turnLimit,
        input.tokenBudget,
        input.isActive,
      ],
    )
    const profile = profileResult.rows[0]
    if (!profile) throw new Error(`agent_profile insert returned no row`)

    // Add to project membership
    await client.query(
      `INSERT INTO project_membership (project_id, user_id, role)
       VALUES ($1, $2, 'member')`,
      [project.project_id, user.user_id],
    )

    await client.query('COMMIT')
    return { user, profile }
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export interface UpdateAgentInput {
  projectKey: string
  userId: number
  agentId: number
  displayName: string
  model: string
  instructions: string
  turnLimit: number
  tokenBudget: number
  isActive: boolean
}

export async function updateAgent(
  input: UpdateAgentInput,
): Promise<{ user: UserRow; profile: AgentProfileRow }> {
  const project = await getProjectForUser(input.projectKey, input.userId)
  if (!project) {
    throw new NotAllowed(
      `user ${input.userId} cannot reach project ${input.projectKey}`,
    )
  }
  if (project.role !== 'lead') {
    throw new NotAllowed(
      `user ${input.userId} is not a lead on project ${input.projectKey}`,
    )
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    // Update the user record
    const userResult = await client.query<UserRow>(
      `UPDATE "user"
       SET display_name = $2
       WHERE user_id = $1
       RETURNING *`,
      [input.agentId, input.displayName.trim()],
    )
    const user = userResult.rows[0]
    if (!user) throw new Error(`agent user ${input.agentId} not found`)

    // Update the agent profile
    const profileResult = await client.query<AgentProfileRow>(
      `UPDATE agent_profile
       SET model_name = $2, system_prompt = $3, max_turns = $4, token_budget = $5, is_active = $6
       WHERE user_id = $1
       RETURNING *`,
      [
        input.agentId,
        input.model.trim(),
        input.instructions.trim(),
        input.turnLimit,
        input.tokenBudget,
        input.isActive,
      ],
    )
    const profile = profileResult.rows[0]
    if (!profile) throw new Error(`agent_profile for user ${input.agentId} not found`)

    await client.query('COMMIT')
    return { user, profile }
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}
