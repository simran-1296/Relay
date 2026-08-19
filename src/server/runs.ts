// Reads for the run screens, and the one write a person can make to a live run. A run in
// a project you are not a member of is indistinguishable from one that does not exist.

import { createServerFn } from '@tanstack/react-start'

import { NotAllowed } from '#/domain/errors.ts'
import { getProjectForUser } from '#/domain/project.ts'
import {
  getRun,
  getRunProgress,
  listRunEvents,
  requestRunCancellation,
} from '#/domain/run.ts'
import { requireSessionUser } from '#/server/current-user.ts'
import type { EventType } from '#/shared/values.ts'

// One readable line per event, in log order. The whole payload stays in run_event, which
// is what the evaluation reads; this is the version a person skims, and it is derived here
// because a jsonb column arrives as unknown and cannot cross the server boundary.
function describe(type: EventType, payload: unknown): string {
  const fields = (payload ?? {}) as Record<string, unknown>
  const short = (value: unknown) => {
    if (value === undefined) return ''
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    // write_file carries a whole file body, so an uncapped line would be the file.
    return text.length > 120 ? `${text.slice(0, 120)}...` : text
  }

  switch (type) {
    case 'turn': {
      const usage = (fields.usage ?? {}) as Record<string, unknown>
      return `turn ${String(fields.turn)}, ${String(usage.input_tokens)} in, ${String(usage.output_tokens)} out`
    }
    case 'tool_call':
      return `${String(fields.name)}  ${short(fields.input)}`
    case 'tool_result':
      return `${String(fields.name)}  ${fields.isError ? 'error' : 'ok'}`
    case 'llm_message':
      return short(fields.text)
    case 'status_change':
      return `to ${String(fields.to)}`
    case 'error':
      return short(fields.message)
    default:
      return ''
  }
}

// The run's own project comes back from the progress query, so a run id from another
// project fails here rather than being read and then filtered in the page.
async function requireRun(key: string, runId: number) {
  const user = await requireSessionUser()
  const project = await getProjectForUser(key, user.user_id)
  if (!project) throw new NotAllowed(`user ${user.user_id} cannot reach ${key}`)

  const progress = await getRunProgress(runId)
  if (!progress || progress.project_key !== key) {
    throw new NotAllowed(`run ${runId} is not in ${key}`)
  }
  return progress
}

export const loadRun = createServerFn()
  .validator((data: { key: string; runId: number }) => data)
  .handler(async ({ data }) => {
    const progress = await requireRun(data.key, data.runId)
    const run = await getRun(data.runId)
    if (!run) throw new NotAllowed(`run ${data.runId} is not in ${data.key}`)

    const events = await listRunEvents(data.runId)
    return {
      run,
      progress,
      events: events.map((event) => ({
        event_id: event.event_id,
        seq: event.seq,
        timestamp: event.timestamp,
        event_type: event.event_type,
        detail: describe(event.event_type, event.payload),
      })),
    }
  })

export const cancelRun = createServerFn({ method: 'POST' })
  .validator((data: { key: string; runId: number }) => data)
  .handler(async ({ data }) => {
    await requireRun(data.key, data.runId)
    // The run stops itself at its next turn boundary, so this returns long before it has.
    await requestRunCancellation(data.runId)
  })
