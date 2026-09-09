// Runs the numbered sql files in migrations/ once each, in filename order.

import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import pg from 'pg'

const migrationsDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'migrations',
)

const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl:
    process.env.DATABASE_SSL === 'true'
      ? { rejectUnauthorized: false }
      : undefined,
})
await client.connect()

await client.query(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )
`)

const { rows: appliedRows } = await client.query(
  'SELECT name FROM schema_migrations',
)
const applied = new Set(appliedRows.map((row) => row.name))

const files = readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort()

for (const file of files) {
  if (applied.has(file)) continue

  const sql = readFileSync(path.join(migrationsDir, file), 'utf8')
  console.log(`applying ${file}`)

  await client.query('BEGIN')
  try {
    await client.query(sql)
    // Insert and migration share one transaction, so a file that
    // fails partway is not recorded as having run.
    await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [
      file,
    ])
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  }
}

await client.end()
