import {
  Link,
  createFileRoute,
  notFound,
  useRouter,
} from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { cancelRun, loadRun } from '#/server/runs.ts'
import { describeFailureReason } from '#/shared/failureReasons.ts'

// Matches the board. A live run changes underneath the page and there is nothing pushing
// state in, so the page asks again.
const POLL_MS = 5000

export const Route = createFileRoute('/projects/$key/runs/$runId')({
  component: RunDetail,
  loader: async ({ params }) => {
    const runId = Number(params.runId)
    if (!Number.isInteger(runId)) throw notFound()

    return loadRun({ data: { key: params.key, runId } })
  },
})

function RunDetail() {
  const { run, progress, events } = Route.useLoaderData()
  const { key } = Route.useParams()
  const router = useRouter()
  const [copied, setCopied] = useState(false)

  const live = run.status === 'Queued' || run.status === 'Running'
  const stopping = run.status === 'Running' && run.cancel_requested_at !== null

  useEffect(() => {
    if (!live) return
    const timer = setInterval(() => router.invalidate(), POLL_MS)
    return () => clearInterval(timer)
  }, [router, live])

  const time = (at: Date | null) =>
    at ? new Date(at).toLocaleTimeString('en-GB') : '—'

  return (
    <main className="px-6 py-6">
      <div className="flex items-baseline justify-between">
        <Link
          to="/projects/$key/tickets/$number"
          params={{ key, number: String(progress.ticket_number) }}
          className="text-sm text-neutral-500 underline"
        >
          Back to {progress.project_key}-{progress.ticket_number}
        </Link>
        <span className="text-sm text-neutral-500">{progress.agent_name}</span>
      </div>

      <h1 className="mt-3 font-mono text-xl font-semibold">Run {run.run_id}</h1>

      <div className="mt-4 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
        <Field label="Status">
          {stopping ? 'Cancelling' : run.status}
          {run.failure_reason
            ? ` / ${describeFailureReason(run.failure_reason)}`
            : ''}
        </Field>
        <Field label="Started">{time(run.started_at)}</Field>
        <Field label="Branch">{run.branch_name ?? 'none'}</Field>
        <Field label="Ended">{time(run.finished_at)}</Field>
        {/* Against the caps instead of as bare numbers, so the guardrails are visible
            while the run is alive and not only in the reason for its death. */}
        <Field label="Turns">
          {progress.turns_used} of {progress.max_turns}
        </Field>
        <Field label="Tokens">
          {progress.tokens_used.toLocaleString('en-GB')} of{' '}
          {progress.token_budget.toLocaleString('en-GB')}
        </Field>
        <Field label="Pull request">
          {run.pr_url && run.pr_number ? (
            <a href={run.pr_url} className="underline">
              #{run.pr_number} {run.pr_state}
            </a>
          ) : (
            'none'
          )}
        </Field>
      </div>

      {run.error_summary ? (
        <p className="mt-3 text-sm text-neutral-600">{run.error_summary}</p>
      ) : null}

      <div className="mt-4 flex gap-2">
        {/* Run ids get copied out often enough to be worth a button instead of a careful
            selection by hand. */}
        <button
          onClick={async () => {
            await navigator.clipboard.writeText(String(run.run_id))
            setCopied(true)
          }}
          className="rounded border border-neutral-300 px-2 py-1 text-sm"
        >
          {copied ? 'Copied' : 'Copy run id'}
        </button>

        {live ? (
          <button
            onClick={async () => {
              await cancelRun({ data: { key, runId: run.run_id } })
              await router.invalidate()
            }}
            disabled={stopping}
            className="rounded border border-neutral-300 px-2 py-1 text-sm disabled:text-neutral-400"
          >
            {stopping ? 'Cancelling...' : 'Cancel run'}
          </button>
        ) : null}
      </div>

      <section className="mt-8">
        <h2 className="mb-3 text-xs font-semibold tracking-wide text-neutral-500 uppercase">
          Event log
          <span className="ml-2 normal-case">append-only, oldest first</span>
        </h2>

        {events.length === 0 ? (
          <p className="text-sm text-neutral-400">No events yet.</p>
        ) : (
          <ol className="flex flex-col gap-1 font-mono text-xs">
            {events.map((event) => (
              <li key={event.event_id} className="flex gap-3">
                <span className="shrink-0 text-neutral-400">
                  {new Date(event.timestamp).toLocaleTimeString('en-GB')}
                </span>
                <span className="w-28 shrink-0">{event.event_type}</span>
                <span className="break-all text-neutral-600">
                  {event.detail}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </main>
  )
}

function Field({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <p className="flex justify-between gap-4">
      <span className="text-neutral-500">{label}</span>
      <span className="text-right">{children}</span>
    </p>
  )
}
