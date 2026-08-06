// Ticket creation, updates and listing. A ticket's number is per project and is its
// display identity, in the interface, in branch names and in PR titles.

import { pool, query } from '#/db/pool.ts'
import type { TicketRow } from '#/shared/rows.ts'
import type { TicketPriority, TicketStatus, UserType } from '#/shared/values.ts'

export interface CreateTicketInput {
  projectId: number
  title: string
  description?: string
  priority?: TicketPriority
  creatorId: number
  parentTicketId?: number
  // TODO: no assigneeId here on purpose, assignment needs its own domain function later
  // so it can create an AgentRun in the same transaction when the assignee is an agent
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
      `INSERT INTO ticket (project_id, number, title, description, priority, creator_id, parent_ticket_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        input.projectId,
        number,
        input.title,
        input.description ?? null,
        input.priority ?? 'None',
        input.creatorId,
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

export interface TicketDetail extends TicketRow {
  assignee_display_name: string | null
  assignee_user_type: UserType | null
  creator_display_name: string
}

// Looked up by the number people actually use, REL-9, rather than by ticket_id, which
// never appears in a URL.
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
