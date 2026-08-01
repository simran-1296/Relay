import { pool, query } from '#/db/pool.ts'
import type { TicketRow } from '#/shared/rows.ts'
import type { TicketPriority, TicketStatus } from '#/shared/values.ts'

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

export async function createTicket(input: CreateTicketInput): Promise<TicketRow> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: projectRows } = await client.query<{ next_ticket_number: number }>(
      'SELECT next_ticket_number FROM project WHERE project_id = $1 FOR UPDATE',
      [input.projectId],
    )
    if (!projectRows[0]) throw new Error(`project ${input.projectId} not found`)
    const number = projectRows[0].next_ticket_number

    await client.query('UPDATE project SET next_ticket_number = $1 WHERE project_id = $2', [number + 1, input.projectId])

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
    await client.query('COMMIT')
    return rows[0]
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

export async function updateTicket(input: UpdateTicketInput): Promise<TicketRow> {
  const { rows } = await query<TicketRow>(
    `UPDATE ticket
     SET title = COALESCE($2, title),
         description = COALESCE($3, description),
         status = COALESCE($4, status),
         priority = COALESCE($5, priority),
         updated_at = now()
     WHERE ticket_id = $1
     RETURNING *`,
    [input.ticketId, input.title ?? null, input.description ?? null, input.status ?? null, input.priority ?? null],
  )
  if (!rows[0]) throw new Error(`ticket ${input.ticketId} not found`)
  return rows[0]
}

export async function listTickets(projectId: number): Promise<TicketRow[]> {
  return query<TicketRow>('SELECT * FROM ticket WHERE project_id = $1 ORDER BY number', [projectId])
}
