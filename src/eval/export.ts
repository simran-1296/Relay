// One row per finished run, in the shape the coding sheet wants. The columns only a person
// can judge are left blank. Nothing here writes anything, so an export cannot disturb the
// data it reads and can be run again as often as you like.

import { writeFileSync } from 'node:fs'
import { pool, query } from '#/db/pool.ts'

// The commit that put runs inside a container. Anything earlier ran against a plain
// workspace directory. A calendar date gets this wrong, since runs 785 and 786 began at
// 02:42 on the 17th and were not sandboxed.
const SANDBOX_AT = new Date('2026-08-19T01:18:55+01:00')

// The frozen commit. Runs before it are the development sample, kept here as history and
// counted separately, never coded. Everything after it is the study.
const FROZEN_AT = new Date('2026-08-28T18:37:32+01:00')

interface RunRow {
  run_id: number
  ticket_key: string
  model: string
  trigger: string
  status: string
  failure_reason: string | null
  error_summary: string | null
  base_sha: string | null
  created_at: Date
  started_at: Date | null
  finished_at: Date | null
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
  cost_estimate: string
  pr_number: number | null
  pr_state: string | null
  turns: number
}

interface Paths {
  written: string[]
  read: string[]
}

async function runs(projectKey: string): Promise<RunRow[]> {
  return query<RunRow>(
    `SELECT r.run_id,
            p.key || '-' || t.number AS ticket_key,
            ap.model_name AS model,
            r."trigger", r.status, r.failure_reason, r.error_summary, r.base_sha,
            r.created_at, r.started_at, r.finished_at,
            r.input_tokens, r.output_tokens,
            r.cache_read_input_tokens, r.cache_creation_input_tokens,
            r.cost_estimate, r.pr_number, r.pr_state,
            (SELECT count(*)::int FROM run_event e
             WHERE e.run_id = r.run_id AND e.event_type = 'turn') AS turns
     FROM agent_run r
     JOIN ticket t ON t.ticket_id = r.ticket_id
     JOIN project p ON p.project_id = t.project_id
     JOIN agent_profile ap ON ap.user_id = r.agent_id
     WHERE p.key = $1 AND r.started_at IS NOT NULL
     ORDER BY r.run_id`,
    [projectKey.toUpperCase()],
  )
}

// A search with no path given scans everything, so what the run actually read is whatever
// came back. Results arrive as path, line, text, and the paths are pulled out of those.
async function paths(runId: number): Promise<Paths> {
  const calls = await query<{ name: string; path: string | null }>(
    `SELECT payload->>'name' AS name, payload->'input'->>'path' AS path
     FROM run_event WHERE run_id = $1 AND event_type = 'tool_call'`,
    [runId],
  )
  const results = await query<{ name: string; content: string | null }>(
    `SELECT payload->>'name' AS name, payload->>'content' AS content
     FROM run_event WHERE run_id = $1 AND event_type = 'tool_result'`,
    [runId],
  )

  const written = new Set<string>()
  const read = new Set<string>()
  for (const c of calls) {
    if (!c.path) continue
    if (c.name === 'write_file') written.add(c.path)
    if (c.name === 'read_file' || c.name === 'search') read.add(c.path)
  }
  for (const r of results) {
    if (r.name !== 'search' || !r.content) continue
    for (const line of r.content.split('\n')) {
      const hit = /^([^\s:]+):\d+:/.exec(line)
      if (hit?.[1]) read.add(hit[1])
    }
  }
  return { written: [...written].sort(), read: [...read].sort() }
}

function overlaps(a: RunRow, b: RunRow): boolean {
  if (a.run_id === b.run_id) return false
  const aStart = a.started_at!.getTime()
  const aEnd = (a.finished_at ?? a.started_at!).getTime()
  const bStart = b.started_at!.getTime()
  const bEnd = (b.finished_at ?? b.started_at!).getTime()
  return aStart <= bEnd && bStart <= aEnd
}

function seconds(from: Date | null, to: Date | null): string {
  if (!from || !to) return ''
  return String(Math.round((to.getTime() - from.getTime()) / 1000))
}

function csv(value: string | number | null): string {
  const s = value === null ? '' : String(value)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const COLUMNS = [
  'run_id',
  'ticket_key',
  'tier',
  'arm',
  'batch',
  'model',
  'pre_sandbox',
  'pre_freeze',
  'outcome',
  'failure_reason',
  'error_summary',
  'base_sha',
  'base_behind_by',
  'concurrent_run_ids',
  'files_written',
  'files_read',
  'file_overlap_with',
  'turns',
  'input_tokens',
  'output_tokens',
  'cache_read_input_tokens',
  'cache_creation_input_tokens',
  'cost_estimate',
  'queue_latency',
  'wall_clock',
  'pr_number',
  'pr_fate',
  'human_interventions',
  'coordination_attributable',
  'rc_signal',
  'mast_category',
  'mast_mode',
  'mast_applicability',
  'secondary_modes',
  'evidence_seq',
  'evidence_quote',
  'unmapped_description',
  'coder',
  'coded_at',
]

const [projectKey, outPath] = process.argv.slice(2)
if (!projectKey) {
  throw new Error('usage: export <projectKey> [out.csv]')
}

try {
  const all = await runs(projectKey)
  const files = new Map<number, Paths>()
  for (const r of all) files.set(r.run_id, await paths(r.run_id))

  const rows = [COLUMNS.join(',')]
  for (const r of all) {
    const mine = files.get(r.run_id)!
    const concurrent = all.filter((o) => overlaps(r, o))
    const touched = new Set([...mine.written, ...mine.read])
    const clashes = concurrent.filter((o) => {
      const theirs = files.get(o.run_id)!
      return [...theirs.written].some((f) => touched.has(f))
    })

    rows.push(
      [
        r.run_id,
        r.ticket_key,
        '', // tier, from the pre-registration file
        '', // arm, from the pre-registration file
        '', // batch, from the pre-registration file
        r.model,
        r.started_at && r.started_at < SANDBOX_AT ? 'yes' : 'no',
        r.started_at && r.started_at < FROZEN_AT ? 'yes' : 'no',
        r.status,
        r.failure_reason,
        r.error_summary,
        r.base_sha,
        '', // base_behind_by, needs the round's branch and a git count
        concurrent.map((o) => o.run_id).join(' '),
        mine.written.join(' '),
        mine.read.join(' '),
        clashes.map((o) => o.run_id).join(' '),
        r.turns,
        r.input_tokens,
        r.output_tokens,
        r.cache_read_input_tokens,
        r.cache_creation_input_tokens,
        r.cost_estimate,
        seconds(r.created_at, r.started_at),
        seconds(r.started_at, r.finished_at),
        r.pr_number,
        r.pr_state ?? '', // pr_fate, refreshed by an Octokit poll before coding
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
      ]
        .map(csv)
        .join(','),
    )
  }

  const out = rows.join('\n') + '\n'
  if (outPath) {
    writeFileSync(outPath, out)
    console.log(`${all.length} runs written to ${outPath}`)
  } else {
    process.stdout.write(out)
  }
} finally {
  await pool.end()
}
