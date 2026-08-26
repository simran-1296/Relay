// Agent runs and their event log. The log is append only: nothing here or anywhere else
// updates or deletes a run_event row. The evaluation reads the table directly.

import type { PoolClient } from 'pg'
import { pool, query } from '#/db/pool.ts'
import { RunAlreadyActive } from '#/domain/errors.ts'
import type { BillingUsage } from '#/agent/pricing.ts'
import type { AgentRunRow, RunEventRow } from '#/shared/rows.ts'
import type { EventType, RunTrigger } from '#/shared/values.ts'

// Takes a client rather than opening its own connection, because the run and the
// assignee write have to land together or a ticket ends up pointing at an agent with
// nothing queued.
export async function createRunForAssignment(
  client: PoolClient,
  ticketId: number,
  agentId: number,
  // A review run comes through here rather than through a creator of its own, so the CN5
  // guard and the partial unique index cannot be reached around.
  trigger: RunTrigger = 'assignment',
): Promise<AgentRunRow> {
  // Read first so an ordinary second assignment gets a reason rather than a constraint
  // violation. Two racing assignments can both pass this; the partial unique index is
  // what actually holds, and the catch below is where that lands.
  const { rows: active } = await client.query<{ run_id: number }>(
    `SELECT run_id FROM agent_run
     WHERE ticket_id = $1 AND status IN ('Queued', 'Running')`,
    [ticketId],
  )
  if (active[0]) {
    throw new RunAlreadyActive(
      `ticket ${ticketId} already has active run ${active[0].run_id}`,
    )
  }

  try {
    const { rows } = await client.query<AgentRunRow>(
      `INSERT INTO agent_run (ticket_id, agent_id, status, "trigger")
       VALUES ($1, $2, 'Queued', $3)
       RETURNING *`,
      [ticketId, agentId, trigger],
    )
    const run = rows[0]
    if (!run)
      throw new Error(`run insert for ticket ${ticketId} returned no row`)
    return run
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new RunAlreadyActive(`ticket ${ticketId} already has an active run`)
    }
    throw err
  }
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    err.code === '23505'
  )
}

export interface AppendRunEventInput {
  runId: number
  eventType: EventType
  payload: unknown
}

export async function appendRunEvent(
  input: AppendRunEventInput,
): Promise<RunEventRow> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // The run row is locked before seq is read, the same way ticket numbering locks the
    // project row. Two appends racing would otherwise read the same maximum, and the
    // unique index on (run_id, seq) refuses the loser rather than letting it through.
    const { rows: runs } = await client.query<{ run_id: number }>(
      'SELECT run_id FROM agent_run WHERE run_id = $1 FOR UPDATE',
      [input.runId],
    )
    if (!runs[0]) throw new Error(`run ${input.runId} not found`)

    const { rows } = await client.query<RunEventRow>(
      `INSERT INTO run_event (run_id, seq, event_type, payload)
       VALUES ($1, (SELECT coalesce(max(seq), 0) + 1 FROM run_event WHERE run_id = $1), $2, $3)
       RETURNING *`,
      [input.runId, input.eventType, JSON.stringify(input.payload)],
    )
    const event = rows[0]
    if (!event)
      throw new Error(`event insert for run ${input.runId} returned no row`)
    await client.query('COMMIT')
    return event
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

// Ordered by seq rather than by timestamp: two events written inside one transaction can
// share a timestamp, and the order they were appended in is what the evaluation reads.
export async function listRunEvents(runId: number): Promise<RunEventRow[]> {
  return query<RunEventRow>(
    'SELECT * FROM run_event WHERE run_id = $1 ORDER BY seq',
    [runId],
  )
}

// The row is the message: there is no broker, and Postgres supplies the exclusion. The
// inner SELECT locks one queued row; SKIP LOCKED makes a second worker step over it
// rather than queue behind it, so two workers never wait on each other or share a run.
// One statement, so a worker that dies mid-claim leaves the row Queued rather than half
// taken. Oldest first, because a run that has waited longest has waited longest.
export async function claimQueuedRun(
  workerId: string,
): Promise<AgentRunRow | null> {
  const [run] = await query<AgentRunRow>(
    `UPDATE agent_run
     SET status = 'Running', started_at = now(), worker_id = $1, heartbeat_at = now()
     WHERE run_id = (
       SELECT run_id FROM agent_run
       WHERE status = 'Queued'
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     RETURNING *`,
    [workerId],
  )
  return run ?? null
}

// What CN5 refuses a second run against. The picker reads it to disable itself, so the
// index and the disabled control are answering the same question.
export async function activeRunForTicket(
  ticketId: number,
): Promise<AgentRunRow | null> {
  const [run] = await query<AgentRunRow>(
    `SELECT * FROM agent_run
     WHERE ticket_id = $1 AND status IN ('Queued', 'Running')`,
    [ticketId],
  )
  return run ?? null
}

// What the run panel reads. activeRunForTicket answers CN5 and stops at Queued and
// Running, but the panel has to draw terminal runs too, so this one ignores status.
export async function latestRunForTicket(
  ticketId: number,
): Promise<AgentRunRow | null> {
  const [run] = await query<AgentRunRow>(
    `SELECT * FROM agent_run WHERE ticket_id = $1
     ORDER BY created_at DESC, run_id DESC LIMIT 1`,
    [ticketId],
  )
  return run ?? null
}

// Turns are counted from the log rather than stored on the run, because the log is what
// the evaluation reads and a second copy could disagree with it.
export interface RunProgress {
  turns_used: number
  max_turns: number
  tokens_used: number
  token_budget: number
  agent_name: string
  project_key: string
  ticket_number: number
}

export async function getRunProgress(
  runId: number,
): Promise<RunProgress | null> {
  const [progress] = await query<RunProgress>(
    `SELECT
       (SELECT count(*)::int FROM run_event e
        WHERE e.run_id = r.run_id AND e.event_type = 'turn') AS turns_used,
       p.max_turns,
       r.input_tokens + r.output_tokens AS tokens_used,
       p.token_budget,
       u.display_name AS agent_name,
       pr.key AS project_key,
       t.number AS ticket_number
     FROM agent_run r
     JOIN "user" u ON u.user_id = r.agent_id
     JOIN agent_profile p ON p.user_id = r.agent_id
     JOIN ticket t ON t.ticket_id = r.ticket_id
     JOIN project pr ON pr.project_id = t.project_id
     WHERE r.run_id = $1`,
    [runId],
  )
  return progress ?? null
}

// The bill, which is every turn added up, as against the figure on the run row, which is
// the size of the largest single prompt. The log is the only place the cumulative one
// survives, and it is append-only, so this stays recoverable for runs already finished.
export async function runBillingUsage(runId: number): Promise<BillingUsage> {
  const [totals] = await query<BillingUsage>(
    `SELECT
       coalesce(sum((payload->'usage'->>'input_tokens')::int), 0) AS input_tokens,
       coalesce(sum((payload->'usage'->>'output_tokens')::int), 0) AS output_tokens,
       coalesce(sum((payload->'usage'->>'cache_read_input_tokens')::int), 0)
         AS cache_read_input_tokens,
       coalesce(sum((payload->'usage'->>'cache_creation_input_tokens')::int), 0)
         AS cache_creation_input_tokens
     FROM run_event
     WHERE run_id = $1 AND event_type = 'turn'`,
    [runId],
  )
  return (
    totals ?? {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    }
  )
}

// What a review run reviews: the most recent run on this ticket that opened a pull
// request. Excludes review runs, so a second reviewer reviews the writer rather than the
// first review. No column records the pairing because the ticket already does.
export async function reviewTargetFor(
  ticketId: number,
): Promise<AgentRunRow | null> {
  const [run] = await query<AgentRunRow>(
    `SELECT * FROM agent_run
     WHERE ticket_id = $1 AND pr_number IS NOT NULL AND "trigger" <> 'review'
     ORDER BY finished_at DESC NULLS LAST, run_id DESC
     LIMIT 1`,
    [ticketId],
  )
  return run ?? null
}

// CN6, both halves. A run whose worker stopped saying it was alive ends as Failed with a
// reason, and nothing anywhere puts it back to Queued, so no retry can happen quietly.
// Returns what it terminated, because their containers are now reapable.
export async function reapStalledRuns(staleSeconds: number): Promise<number[]> {
  const rows = await query<{ run_id: number }>(
    `UPDATE agent_run
     SET status = 'Failed', failure_reason = 'worker_lost', finished_at = now(),
         error_summary = $2
     WHERE status = 'Running'
       AND heartbeat_at < now() - make_interval(secs => $1::double precision)
     RETURNING run_id`,
    [staleSeconds, `no heartbeat for ${staleSeconds}s`],
  )
  return rows.map((row) => row.run_id)
}

// Cancelling is Running with this column set. The run stops itself at its next turn
// boundary, so nothing here changes status.
export async function requestRunCancellation(runId: number): Promise<void> {
  await query(
    `UPDATE agent_run SET cancel_requested_at = now()
     WHERE run_id = $1 AND status = 'Running' AND cancel_requested_at IS NULL`,
    [runId],
  )
}

// The janitor's side of the question, answered positively: a container is removable only
// when this database can confirm its run has finished. A run still Running may belong to a
// live worker, and an id this database has never heard of belongs to another one, which is
// what a machine running the tests alongside development looks like.
export async function finishedRunIds(runIds: number[]): Promise<number[]> {
  if (runIds.length === 0) return []
  const rows = await query<{ run_id: number }>(
    `SELECT run_id FROM agent_run
     WHERE run_id = ANY($1) AND status NOT IN ('Queued', 'Running')`,
    [runIds],
  )
  return rows.map((row) => row.run_id)
}

export async function getRun(runId: number): Promise<AgentRunRow | null> {
  const [run] = await query<AgentRunRow>(
    'SELECT * FROM agent_run WHERE run_id = $1',
    [runId],
  )
  return run ?? null
}
