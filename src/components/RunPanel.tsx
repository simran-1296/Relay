// The agent run panel on a ticket. Eight states, because Queued and cancelling are things
// a person sits in and waiting is not a loading spinner. Cancelling is not a status: it is
// Running with a cancellation already asked for.

import { Link } from '@tanstack/react-router'

import { describeFailureReason } from '#/shared/failureReasons.ts'
import type { AgentRunRow } from '#/shared/rows.ts'

function elapsed(from: Date, to: Date): string {
  const seconds = Math.max(
    0,
    Math.round((to.getTime() - from.getTime()) / 1000),
  )
  const minutes = Math.floor(seconds / 60)
  return minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`
}

function clock(at: Date): string {
  return new Date(at).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

interface RunPanelProps {
  run: AgentRunRow
  turnsUsed: number
  maxTurns: number
  tokensUsed: number
  tokenBudget: number
  projectKey: string
  onCancel: () => void
}

export default function RunPanel({
  run,
  turnsUsed,
  maxTurns,
  tokensUsed,
  tokenBudget,
  projectKey,
  onCancel,
}: RunPanelProps) {
  const live = run.status === 'Queued' || run.status === 'Running'
  const stopping = run.status === 'Running' && run.cancel_requested_at !== null
  const started = run.started_at ? new Date(run.started_at) : null
  const finished = run.finished_at ? new Date(run.finished_at) : null

  // First thing someone reads. Cancelling only exists here, never in the database
  const heading = stopping ? 'Cancelling' : run.status

  return (
    <div className="flex flex-col gap-2 rounded border border-neutral-200 p-4 text-sm">
      <h2 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">
        Agent run
      </h2>

      <p className="flex justify-between">
        <span className="text-neutral-500">Status</span>
        <span className="font-medium">{heading}</span>
      </p>

      {run.status === 'Queued' ? (
        <p className="text-neutral-500">Waiting for a worker</p>
      ) : null}

      {started && !finished ? (
        <p className="flex justify-between">
          <span className="text-neutral-500">Started</span>
          <span>
            {clock(started)} ({elapsed(started, new Date())})
          </span>
        </p>
      ) : null}

      {started && finished ? (
        <p className="text-neutral-500">
          Ran {elapsed(started, finished)}, {turnsUsed}{' '}
          {turnsUsed === 1 ? 'turn' : 'turns'}
        </p>
      ) : null}

      {run.status === 'Running' && !stopping ? (
        <p className="flex justify-between">
          <span className="text-neutral-500">Turn</span>
          <span>{turnsUsed}</span>
        </p>
      ) : null}

      {stopping ? (
        <p className="text-neutral-500">Stopping after turn {turnsUsed}</p>
      ) : null}

      {run.status === 'Cancelled' ? (
        <p className="text-neutral-500">
          Stopped at turn {turnsUsed} of {maxTurns}
        </p>
      ) : null}

      {/* The reason is on the face of the panel instead of buried in the log, because a
          person needs to know a run stopped on a cap instead of on a bug. */}
      {run.failure_reason ? (
        <p className="text-xs text-neutral-700">
          {describeFailureReason(run.failure_reason)}
        </p>
      ) : null}

      {run.failure_reason === 'budget_exceeded' ? (
        <p className="text-neutral-500">
          {tokensUsed.toLocaleString('en-GB')} of{' '}
          {tokenBudget.toLocaleString('en-GB')} tokens
        </p>
      ) : run.failure_reason === 'max_turns' ? (
        <p className="text-neutral-500">
          {turnsUsed} of {maxTurns} turns used
        </p>
      ) : run.error_summary ? (
        <p className="text-neutral-500">{run.error_summary}</p>
      ) : null}

      {run.pr_number ? (
        <p className="text-neutral-500">PR #{run.pr_number} opened</p>
      ) : null}

      <Link
        to="/projects/$key/runs/$runId"
        params={{ key: projectKey, runId: String(run.run_id) }}
        className="mt-1 underline"
      >
        View full log
      </Link>

      {/* Disabled and relabelled, not removed: a button that vanishes reads as a
          completed action, and this one has not completed anything yet. */}
      {live ? (
        <button
          onClick={onCancel}
          disabled={stopping}
          className="rounded border border-neutral-300 px-2 py-1 disabled:text-neutral-400"
        >
          {stopping ? 'Cancelling...' : 'Cancel run'}
        </button>
      ) : null}
    </div>
  )
}
