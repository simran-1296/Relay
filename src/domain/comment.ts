// Comments on a ticket. Agent activity posts here as ordinary comments, not through a
// channel of its own.

import { queryOne } from '#/db/pool.ts'
import type { CommentRow } from '#/shared/rows.ts'

export interface AddCommentInput {
  ticketId: number
  authorId: number
  body: string
}

export async function addComment(input: AddCommentInput): Promise<CommentRow> {
  return queryOne<CommentRow>(
    'INSERT INTO comment (ticket_id, author_id, body) VALUES ($1, $2, $3) RETURNING *',
    [input.ticketId, input.authorId, input.body],
  )
}
