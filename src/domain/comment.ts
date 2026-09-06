// Comments on a ticket. Agent activity posts here as ordinary comments instead of through a
// channel of its own.

import { query, queryOne } from '#/db/pool.ts'
import { InvalidComment } from '#/domain/errors.ts'
import type { CommentRow } from '#/shared/rows.ts'
import type { UserType } from '#/shared/values.ts'

export interface AddCommentInput {
  ticketId: number
  authorId: number
  body: string
}

export async function addComment(input: AddCommentInput): Promise<CommentRow> {
  if (input.body.trim().length === 0)
    throw new InvalidComment('comment body must not be empty or whitespace')

  return queryOne<CommentRow>(
    'INSERT INTO comment (ticket_id, author_id, body) VALUES ($1, $2, $3) RETURNING *',
    [input.ticketId, input.authorId, input.body],
  )
}

export interface CommentWithAuthor extends CommentRow {
  author_display_name: string
  author_user_type: UserType
}

// Oldest first: the thread is read as a narrative, and the run event log it will sit
// beside is ordered the same way.
export async function listComments(
  ticketId: number,
): Promise<CommentWithAuthor[]> {
  return query<CommentWithAuthor>(
    `SELECT c.*, u.display_name AS author_display_name,
            u.user_type AS author_user_type
     FROM comment c
     JOIN "user" u ON u.user_id = c.author_id
     WHERE c.ticket_id = $1
     ORDER BY c.created_at`,
    [ticketId],
  )
}
