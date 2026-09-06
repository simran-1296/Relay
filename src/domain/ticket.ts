// Ticket creation, updates and listing. A ticket's number is per project and is its
// display identity, in the interface, in branch names and in pr titles.

import type { PoolClient } from 'pg'
import { pool, query } from '#/db/pool.ts'
import { AgentInactive, InvalidTicket } from '#/domain/errors.ts'
import { createRunForAssignment } from '#/domain/run.ts'
import type { AgentRunRow, TicketRow } from '#/shared/rows.ts'
import type { TicketPriority, TicketStatus, UserType } from '#/shared/values.ts'

const MAX_TITLE_LENGTH = 200

export interface CreateTicketInput {
  projectId: number
  title: string
  description?: string
  status?: TicketStatus
  priority?: TicketPriority
  creatorId: number
  assigneeId?: number
  parentTicketId?: number
}

export interface AssignResult {
  ticket: TicketRow
  run: AgentRunRow | null
}

// Both ways of putting an assignee on a ticket come through here, so neither can queue
// a run without the one-active-run guard. A second route past this is how it gets bypassed.
async function runForAssignee(
  client: PoolClient,
  ticketId: number,
  assigneeId: number | null,
): Promise<AgentRunRow | null> {
  if (assigneeId === null) return null
  const { rows } = await client.query<{
    user_type: UserType
    is_active: boolean | null
  }>(
    `SELECT u.user_type, p.is_active
     FROM "user" u
     LEFT JOIN agent_profile p ON p.user_id = u.user_id
     WHERE u.user_id = $1`,
    [assigneeId],
  )
  const assignee = rows[0]
  if (!assignee) throw new Error(`user ${assigneeId} not found`)
  if (assignee.user_type !== 'agent') return null
  if (assignee.is_active === false)
    throw new AgentInactive(`agent ${assigneeId} is not active`)
  return createRunForAssignment(client, ticketId, assigneeId)
}

export async function createTicket(
  input: CreateTicketInput,
): Promise<TicketRow> {
  const title = input.title.trim()
  if (title.length > MAX_TITLE_LENGTH)
    throw new InvalidTicket(
      `title must be ${MAX_TITLE_LENGTH} characters or fewer`,
    )

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // The project row is locked before the number is read, so concurrent creations queue
    // instead of both being handed the same number.
    const { rows: projectRows } = await client.query<{
      next_ticket_number: number
    }>(
      'SELECT next_ticket_number FROM project WHERE project_id = $1 FOR UPDATE',
      [input.projectId],
    )
    if (!projectRows[0]) throw new Error(`project ${input.projectId} not found`)
    const number = projectRows[0].next_ticket_number

    await client.query(
      'UPDATE project SET next_ticket_number = $1 WHERE project_id = $2',
      [number + 1, input.projectId],
    )

    const { rows } = await client.query<TicketRow>(
      `INSERT INTO ticket (project_id, number, title, description, status, priority, creator_id, assignee_id, parent_ticket_id)
       VALUES ($1, $2, $3, $4, COALESCE($5, 'Backlog'), $6, $7, $8, $9)
       RETURNING *`,
      [
        input.projectId,
        number,
        title,
        input.description ?? null,
        input.status ?? null,
        input.priority ?? 'None',
        input.creatorId,
        input.assigneeId ?? null,
        input.parentTicketId ?? null,
      ],
    )
    const ticket = rows[0]
    if (!ticket)
      throw new Error(
        `ticket insert for project ${input.projectId} returned no row`,
      )

    // A ticket created pre-assigned to an agent needs its run here too, or the modal
    // becomes a way to reach an agent without one.
    await runForAssignee(client, ticket.ticket_id, ticket.assignee_id)
    await client.query('COMMIT')
    return ticket
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export interface UpdateTicketInput {
  ticketId: number
  title?: string
  description?: string
  status?: TicketStatus
  priority?: TicketPriority
}

export async function updateTicket(
  input: UpdateTicketInput,
): Promise<TicketRow> {
  const [row] = await query<TicketRow>(
    `UPDATE ticket
     SET title = COALESCE($2, title),
         description = COALESCE($3, description),
         status = COALESCE($4, status),
         priority = COALESCE($5, priority),
         updated_at = now()
     WHERE ticket_id = $1
     RETURNING *`,
    [
      input.ticketId,
      input.title ?? null,
      input.description ?? null,
      input.status ?? null,
      input.priority ?? null,
    ],
  )
  if (!row) throw new Error(`ticket ${input.ticketId} not found`)
  return row
}

// Separate from updateTicket because assigning to an agent has to create the AgentRun
// in the same transaction, and updateTicket is also called by the worker and webhook.
export async function assignTicket(
  ticketId: number,
  assigneeId: number | null,
): Promise<AssignResult> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query<TicketRow>(
      'UPDATE ticket SET assignee_id = $2, updated_at = now() WHERE ticket_id = $1 RETURNING *',
      [ticketId, assigneeId],
    )
    const ticket = rows[0]
    if (!ticket) throw new Error(`ticket ${ticketId} not found`)

    const run = await runForAssignee(client, ticketId, assigneeId)
    await client.query('COMMIT')
    return { ticket, run }
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export interface TicketDetail extends TicketRow {
  assignee_display_name: string | null
  assignee_user_type: UserType | null
  creator_display_name: string
}

// Looked up by the number people use, REL-9, instead of by ticket_id
export async function getTicketByNumber(
  projectId: number,
  number: number,
): Promise<TicketDetail | null> {
  const [ticket] = await query<TicketDetail>(
    `SELECT t.*, a.display_name AS assignee_display_name,
            a.user_type AS assignee_user_type,
            c.display_name AS creator_display_name
     FROM ticket t
     JOIN "user" c ON c.user_id = t.creator_id
     LEFT JOIN "user" a ON a.user_id = t.assignee_id
     WHERE t.project_id = $1 AND t.number = $2`,
    [projectId, number],
  )
  return ticket ?? null
}

// The assignee is joined in rather than fetched per card, because the board draws one
// chip per ticket and would otherwise issue a query for each.
export interface TicketWithAssignee extends TicketRow {
  assignee_display_name: string | null
  assignee_user_type: UserType | null
}

// The board card never shows description, so it is left out here rather than pulled
// with t.* and thrown away, which was the cost that grew with every ticket in a project.
export type BoardTicket = Omit<TicketWithAssignee, 'description'>

// The board groups by status client-side, so ordering here only has to satisfy each
// column: priority high to low, then ticket number to break ties.
export async function listTickets(
  projectId: number,
): Promise<TicketWithAssignee[]> {
  return query<TicketWithAssignee>(
    `SELECT t.*, u.display_name AS assignee_display_name,
            u.user_type AS assignee_user_type
     FROM ticket t
     LEFT JOIN "user" u ON u.user_id = t.assignee_id
     WHERE t.project_id = $1
     ORDER BY CASE t.priority
                WHEN 'Urgent' THEN 0
                WHEN 'High' THEN 1
                WHEN 'Medium' THEN 2
                WHEN 'Low' THEN 3
                WHEN 'None' THEN 4
              END,
              t.number`,
    [projectId],
  )
}

export async function listBoardTickets(
  projectId: number,
): Promise<BoardTicket[]> {
  return query<BoardTicket>(
    `SELECT t.ticket_id, t.project_id, t.number, t.title, t.status, t.priority,
            t.creator_id, t.assignee_id, t.parent_ticket_id, t.created_at, t.updated_at,
            u.display_name AS assignee_display_name,
            u.user_type AS assignee_user_type
     FROM ticket t
     LEFT JOIN "user" u ON u.user_id = t.assignee_id
     WHERE t.project_id = $1
     ORDER BY t.number`,
    [projectId],
  )
}
