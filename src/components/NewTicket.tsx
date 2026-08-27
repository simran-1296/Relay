import { useState } from 'react'
import type { FormEvent } from 'react'

import AssigneePicker from '#/components/AssigneePicker.tsx'
import type { ProjectMember } from '#/domain/project.ts'
import { addTicket } from '#/server/tickets.ts'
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

export default function NewTicket({
  projectKey,
  members,
  onClose,
  onCreated,
}: {
  projectKey: string
  members: ProjectMember[]
  onClose: () => void
  onCreated: () => void
}) {
  // Title is controlled because create enables as it is typed into. Everything else on
  // this form reacts to nothing and is read once on submit.
  const [title, setTitle] = useState('')
  const [assigneeId, setAssigneeId] = useState<number | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSubmitting(true)
    setError(null)

    const result = await addTicket({
      data: {
        key: projectKey,
        title,
        description: String(form.get('description')),
        status: String(form.get('status')) as TicketStatus,
        priority: String(form.get('priority')) as TicketPriority,
        assigneeId,
      },
    })

    setSubmitting(false)
    // The form stays open on a rejected title, so the text is still there to edit
    if (result.error) {
      setError(result.error)
      return
    }
    onCreated()
  }

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-neutral-900/40 px-6">
      <div className="w-full max-w-lg rounded bg-white shadow-lg">
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
          <h2 className="text-sm font-semibold">New ticket</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="text-neutral-500"
          >
            x
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="flex flex-col gap-4 px-4 py-4">
            <label className="flex flex-col gap-1 text-sm">
              Title
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className="rounded border border-neutral-300 px-3 py-2"
              />
            </label>

            {error ? <p className="text-sm text-red-600">{error}</p> : null}

            <label className="flex flex-col gap-1 text-sm">
              Description
              <textarea
                name="description"
                rows={4}
                className="rounded border border-neutral-300 px-3 py-2"
              />
            </label>

            <div className="flex gap-4">
              <label className="flex flex-1 flex-col gap-1 text-sm">
                Status
                <select
                  name="status"
                  defaultValue="Backlog"
                  className="rounded border border-neutral-300 px-2 py-2"
                >
                  {STATUSES.map((status) => (
                    <option key={status}>{status}</option>
                  ))}
                </select>
              </label>

              <label className="flex flex-1 flex-col gap-1 text-sm">
                Priority
                <select
                  name="priority"
                  defaultValue="None"
                  className="rounded border border-neutral-300 px-2 py-2"
                >
                  {PRIORITIES.map((priority) => (
                    <option key={priority}>{priority}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-col gap-1 text-sm">
              Assignee
              <AssigneePicker
                members={members}
                value={assigneeId}
                onAssign={setAssigneeId}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-neutral-200 px-4 py-3">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !title.trim()}
              className="rounded bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50"
            >
              {submitting ? 'Creating' : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
