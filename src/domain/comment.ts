import { query } from '#/db/pool.ts'
import type { CommentRow } from '#/shared/rows.ts'

export interface AddCommentInput {
  ticketId: number
  authorId: number
  body: string
}

export async function addComment(input: AddCommentInput): Promise<CommentRow> {
  const { rows } = await query<CommentRow>(
    'INSERT INTO comment (ticket_id, author_id, body) VALUES ($1, $2, $3) RETURNING *',
    [input.ticketId, input.authorId, input.body],
  )
  return rows[0]
}
