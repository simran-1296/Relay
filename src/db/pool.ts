// Shared pool and the helpers for statements that stand alone. Each helper takes its
// own connection, so anything spanning statements must borrow a client instead.

import pg from 'pg'

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

export async function query<T>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await pool.query(sql, params)
  return result.rows
}

// For statements that must produce exactly one row, INSERT ... RETURNING above all.
// Throwing here keeps an undefined from travelling into a caller that has no way to
// tell "no row came back" from "the row came back empty".
export async function queryOne<T>(
  sql: string,
  params: unknown[] = [],
): Promise<T> {
  const [row] = await query<T>(sql, params)
  if (!row)
    throw new Error(`expected one row, got none: ${sql.trim().split('\n')[0]}`)
  return row
}
