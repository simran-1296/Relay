// Ticket creation, updates and listing. A ticket's number is per project and is its
// display identity, in the interface, in branch names and in PR titles.

import { pool, query } from '#/db/pool.ts'
import type { TicketRow } from '#/shared/rows.ts'
import type { TicketPriority, TicketStatus, UserType } from '#/shared/values.ts'

export interface CreateTicketInput {
  projectId: number
  title: string
  description?: string
  status?: TicketStatus
  priority?: TicketPriority
  creatorId: number
  assigneeId?: number
  parentTicketId?: number
  // TODO: assigneeId only ever holds a human while the picker offers humans only. once
  // agents are selectable this transaction has to create the AgentRun too, or a ticket
  // can end up pointing at an agent with no run queued
}

export async function createTicket(
  input: CreateTicketInput,
): Promise<TicketRow> {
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
        input.title,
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
// TODO: no run is created yet. once agents are selectable this needs a transaction and
// the CN7 guard inside it
export async function assignTicket(
  ticketId: number,
  assigneeId: number | null,
): Promise<TicketRow> {
  const [ticket] = await query<TicketRow>(
    'UPDATE ticket SET assignee_id = $2, updated_at = now() WHERE ticket_id = $1 RETURNING *',
    [ticketId, assigneeId],
  )
  if (!ticket) throw new Error(`ticket ${ticketId} not found`)
  return ticket
}

export interface TicketDetail extends TicketRow {
  assignee_display_name: string | null
  assignee_user_type: UserType | null
  creator_display_name: string
}

// Looked up by the number people actually use, REL-9, rather than by ticket_id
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

export async function listTickets(
  projectId: number,
): Promise<TicketWithAssignee[]> {
  return query<TicketWithAssignee>(
    `SELECT t.*, u.display_name AS assignee_display_name,
            u.user_type AS assignee_user_type
     FROM ticket t
     LEFT JOIN "user" u ON u.user_id = t.assignee_id
     WHERE t.project_id = $1
     ORDER BY t.number`,
    [projectId],
  )
}
