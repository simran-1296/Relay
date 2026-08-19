import {
  Link,
  createFileRoute,
  notFound,
  useRouter,
} from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'

import AssigneeChip from '#/components/AssigneeChip.tsx'
import AssigneePicker from '#/components/AssigneePicker.tsx'
import RunPanel from '#/components/RunPanel.tsx'
import { cancelRun } from '#/server/runs.ts'
import {
  listMembers,
  loadTicket,
  postComment,
  saveTicket,
  setAssignee,
} from '#/server/tickets.ts'
import type { TicketPriority, TicketStatus } from '#/shared/values.ts'

const STATUSES: TicketStatus[] = [
  'Backlog',
  'Todo',
  'In Progress',
  'In Review',
  'Done',
  'Cancelled',
]

const PRIORITIES: TicketPriority[] = ['Urgent', 'High', 'Medium', 'Low', 'None']

// Matches the board. A live run changes underneath the page and nothing pushes state in.
const POLL_MS = 5000

export const Route = createFileRoute('/projects/$key/tickets/$number')({
  component: TicketDetail,
  loader: async ({ params }) => {
    const number = Number(params.number)
    if (!Number.isInteger(number)) throw notFound()

    const found = await loadTicket({ data: { key: params.key, number } })
    if (!found) throw notFound()
    return { ...found, members: await listMembers({ data: params.key }) }
  },
})

function TicketDetail() {
  const { ticket, comments, members, activeRun, latestRun, runProgress } =
    Route.useLoaderData()
  const { key, number } = Route.useParams()
  const router = useRouter()
  const [editingDescription, setEditingDescription] = useState(false)

  const runIsLive =
    latestRun?.status === 'Queued' || latestRun?.status === 'Running'

  useEffect(() => {
    if (!runIsLive) return
    const timer = setInterval(() => router.invalidate(), POLL_MS)
    return () => clearInterval(timer)
  }, [router, runIsLive])

  async function save(fields: Parameters<typeof saveTicket>[0]['data']) {
    await saveTicket({ data: fields })
    await router.invalidate()
  }

  return (
    <main className="px-6 py-6">
      <Link
        to="/projects/$key/board"
        params={{ key }}
        className="text-sm text-neutral-500 underline"
      >
        Back to board
      </Link>

      <h1 className="mt-3 text-xl font-semibold">{ticket.title}</h1>
      <p className="font-mono text-sm text-neutral-500">
        {key}-{number}
      </p>

      <div className="mt-6 flex flex-col gap-8 lg:flex-row">
        <div className="flex-1">
          <section>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                Description
              </h2>
              {editingDescription ? null : (
                <button
                  onClick={() => setEditingDescription(true)}
                  className="text-sm underline"
                >
                  Edit
                </button>
              )}
            </div>

            {editingDescription ? (
              <Description
                initial={ticket.description ?? ''}
                onCancel={() => setEditingDescription(false)}
                onSave={async (description) => {
                  await save({ key, number: Number(number), description })
                  setEditingDescription(false)
                }}
              />
            ) : (
              // Held as plain text with line breaks preserved. M3 asks for markdown,
              // which needs a dependency that has not been agreed.
              <p className="text-sm whitespace-pre-wrap text-neutral-700">
                {ticket.description || 'No description yet.'}
              </p>
            )}
          </section>

          <section className="mt-8">
            <h2 className="mb-3 text-xs font-semibold tracking-wide text-neutral-500 uppercase">
              Activity
            </h2>

            {comments.length === 0 ? (
              <p className="text-sm text-neutral-400">No comments yet.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {comments.map((comment) => (
                  <li
                    key={comment.comment_id}
                    className="rounded border border-neutral-200 p-3"
                  >
                    <div className="flex items-center gap-2 text-xs text-neutral-600">
                      {/* Same chip as the board, and the same one an agent gets. */}
                      <AssigneeChip userType={comment.author_user_type} />
                      <span>{comment.author_display_name}</span>
                      <span className="text-neutral-400">
                        {new Date(comment.created_at).toLocaleString('en-GB')}
                      </span>
                    </div>
                    <p className="mt-2 text-sm whitespace-pre-wrap">
                      {comment.body}
                    </p>
                  </li>
                ))}
              </ul>
            )}

            <NewComment
              onPost={async (body) => {
                await postComment({
                  data: { key, number: Number(number), body },
                })
                await router.invalidate()
              }}
            />
          </section>
        </div>

        <aside className="w-full shrink-0 lg:w-64">
          <div className="flex flex-col gap-4 rounded border border-neutral-200 p-4 text-sm">
            <label className="flex flex-col gap-1">
              Status
              <select
                value={ticket.status}
                onChange={(event) =>
                  save({
                    key,
                    number: Number(number),
                    status: event.target.value as TicketStatus,
                  })
                }
                className="rounded border border-neutral-300 px-2 py-1"
              >
                {STATUSES.map((status) => (
                  <option key={status}>{status}</option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              Priority
              <select
                value={ticket.priority}
                onChange={(event) =>
                  save({
                    key,
                    number: Number(number),
                    priority: event.target.value as TicketPriority,
                  })
                }
                className="rounded border border-neutral-300 px-2 py-1"
              >
                {PRIORITIES.map((priority) => (
                  <option key={priority}>{priority}</option>
                ))}
              </select>
            </label>

            <div className="flex flex-col gap-1">
              <span>Assignee</span>
              <AssigneePicker
                members={members}
                value={ticket.assignee_id}
                valueLabel={ticket.assignee_display_name}
                disabledReason={
                  activeRun
                    ? `Run ${activeRun.run_id} is ${activeRun.status.toLowerCase()}. Reassigning is blocked until it finishes.`
                    : null
                }
                onAssign={async (assigneeId) => {
                  await setAssignee({
                    data: { key, number: Number(number), assigneeId },
                  })
                  await router.invalidate()
                }}
              />
            </div>

            <div className="flex flex-col gap-1">
              <span>Created</span>
              <span className="text-neutral-600">
                {ticket.creator_display_name},{' '}
                {new Date(ticket.created_at).toLocaleDateString('en-GB')}
              </span>
            </div>
          </div>

          {latestRun && runProgress ? (
            <div className="mt-4 flex flex-col gap-4">
              <RunPanel
                run={latestRun}
                turnsUsed={runProgress.turns_used}
                maxTurns={runProgress.max_turns}
                tokensUsed={runProgress.tokens_used}
                tokenBudget={runProgress.token_budget}
                projectKey={key}
                onCancel={async () => {
                  await cancelRun({
                    data: { key, runId: latestRun.run_id },
                  })
                  await router.invalidate()
                }}
              />

              {latestRun.branch_name ? (
                <div className="flex flex-col gap-2 rounded border border-neutral-200 p-4 text-sm">
                  <h2 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                    GitHub
                  </h2>
                  {latestRun.pr_number ? (
                    <p className="flex justify-between">
                      <span className="text-neutral-500">
                        PR #{latestRun.pr_number}
                      </span>
                      <span>{latestRun.pr_state}</span>
                    </p>
                  ) : (
                    <p className="text-neutral-500">No pull request</p>
                  )}
                  <p className="font-mono text-xs break-all text-neutral-600">
                    {latestRun.branch_name}
                  </p>
                  {latestRun.pr_url ? (
                    <a href={latestRun.pr_url} className="underline">
                      Open on GitHub
                    </a>
                  ) : null}
                  {/* Stays, rather than being a placeholder for the webhook: with nothing
                      pushing pull request state in, this is how it arrives. */}
                  <button
                    onClick={() => router.invalidate()}
                    className="rounded border border-neutral-300 px-2 py-1"
                  >
                    Refresh
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </aside>
      </div>
    </main>
  )
}

function Description({
  initial,
  onSave,
  onCancel,
}: {
  initial: string
  onSave: (description: string) => Promise<void>
  onCancel: () => void
}) {
  const [saving, setSaving] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSaving(true)
    await onSave(String(form.get('description')))
    setSaving(false)
  }

  return (
    <form onSubmit={handleSubmit}>
      <textarea
        name="description"
        defaultValue={initial}
        rows={6}
        className="w-full rounded border border-neutral-300 p-2 text-sm"
      />
      <div className="mt-2 flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50"
        >
          {saving ? 'Saving' : 'Save'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1.5 text-sm"
        >
          Cancel
        </button>
      </div>
    </form>
  )
}

function NewComment({ onPost }: { onPost: (body: string) => Promise<void> }) {
  const [posting, setPosting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const body = String(new FormData(form).get('body')).trim()
    if (!body) return

    setPosting(true)
    await onPost(body)
    setPosting(false)
    form.reset()
  }

  return (
    <form onSubmit={handleSubmit} className="mt-4">
      <textarea
        name="body"
        rows={3}
        placeholder="Write a comment..."
        className="w-full rounded border border-neutral-300 p-2 text-sm"
      />
      <button
        type="submit"
        disabled={posting}
        className="mt-2 rounded bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50"
      >
        {posting ? 'Posting' : 'Post'}
      </button>
    </form>
  )
}
