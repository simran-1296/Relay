import {
  Link,
  createFileRoute,
  useLoaderData,
  useRouter,
} from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import AssigneeChip from '#/components/AssigneeChip.tsx'

import NewTicket from '#/components/NewTicket.tsx'
import type { TicketWithAssignee } from '#/domain/ticket.ts'
import {
  changeTicketStatus,
  listBoardTickets,
  listMembers,
} from '#/server/tickets.ts'
import type { TicketStatus } from '#/shared/values.ts'

const COLUMNS: TicketStatus[] = [
  'Backlog',
  'Todo',
  'In Progress',
  'In Review',
  'Done',
  'Cancelled',
]

const POLL_MS = 5000

export const Route = createFileRoute('/projects/$key/board')({
  component: Board,
  loader: async ({ params }) => ({
    tickets: await listBoardTickets({ data: params.key }),
    members: await listMembers({ data: params.key }),
  }),
})

function Board() {
  const { tickets, members } = Route.useLoaderData()
  const project = useLoaderData({ from: '/projects/$key' })
  const router = useRouter()
  const [creating, setCreating] = useState(false)
  // Cancelled is irrelevant but has to stay reachable, so it collapses rather
  // than being filtered out.
  const [showCancelled, setShowCancelled] = useState(false)

  useEffect(() => {
    const timer = setInterval(() => router.invalidate(), POLL_MS)
    return () => clearInterval(timer)
  }, [router])

  const columns = showCancelled
    ? COLUMNS
    : COLUMNS.filter((status) => status !== 'Cancelled')

  return (
    <main className="px-6 py-6">
      <div className="mb-4 flex items-center justify-end gap-4">
        <button
          onClick={() => setCreating(true)}
          className="rounded bg-neutral-900 px-3 py-1.5 text-sm text-white"
        >
          + New ticket
        </button>
        <button
          onClick={() => setShowCancelled(!showCancelled)}
          className="text-sm text-neutral-500 underline"
        >
          {showCancelled ? 'Hide cancelled' : 'Show cancelled'}
        </button>
      </div>

      <div className="flex gap-4 overflow-x-auto">
        {columns.map((status) => (
          <Column
            key={status}
            status={status}
            projectKey={project.key}
            tickets={tickets.filter((ticket) => ticket.status === status)}
          />
        ))}
      </div>

      {creating ? (
        <NewTicket
          projectKey={project.key}
          members={members}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false)
            router.invalidate()
          }}
        />
      ) : null}
    </main>
  )
}

function Column({
  status,
  projectKey,
  tickets,
}: {
  status: TicketStatus
  projectKey: string
  tickets: TicketWithAssignee[]
}) {
  const router = useRouter()
  const [isDragOver, setIsDragOver] = useState(false)

  const handleDragOver = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    setIsDragOver(true)
  }

  const handleDragLeave = () => {
    setIsDragOver(false)
  }

  const handleDrop = async (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault()
    setIsDragOver(false)

    const data = event.dataTransfer.getData('application/json')
    if (!data) return

    const { ticketNumber } = JSON.parse(data)
    if (ticketNumber === undefined) return

    await changeTicketStatus({
      data: { key: projectKey, number: ticketNumber, status },
    })
    await router.invalidate()
  }

  return (
    <section
      className={`w-56 shrink-0 rounded p-3 ${isDragOver ? 'bg-blue-50' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <h2 className="mb-3 text-xs font-semibold tracking-wide text-neutral-500 uppercase">
        {status}
      </h2>

      {tickets.length === 0 ? (
        <p className="text-sm text-neutral-400">Nothing here</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {tickets.map((ticket) => (
            <li key={ticket.ticket_id}>
              <Card ticket={ticket} projectKey={projectKey} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Card({
  ticket,
  projectKey,
}: {
  ticket: TicketWithAssignee
  projectKey: string
}) {
  const handleDragStart = (event: React.DragEvent<HTMLAnchorElement>) => {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(
      'application/json',
      JSON.stringify({ ticketNumber: ticket.number }),
    )
  }

  return (
    <Link
      to="/projects/$key/tickets/$number"
      params={{ key: projectKey, number: String(ticket.number) }}
      className="block rounded border border-neutral-200 bg-white p-3 hover:border-neutral-400 cursor-grab active:cursor-grabbing"
      draggable
      onDragStart={handleDragStart}
    >
      <p className="font-mono text-xs text-neutral-500">
        {projectKey}-{ticket.number}
      </p>
      <p className="mt-1 text-sm">{ticket.title}</p>
      <div className="mt-3 flex items-center justify-between text-xs text-neutral-600">
        <span>{ticket.priority}</span>
        {/* An agent chip is the same shape, size and position as a human*/}
        {ticket.assignee_display_name ? (
          <span className="flex items-center gap-1">
            <AssigneeChip userType={ticket.assignee_user_type ?? 'human'} />
            {ticket.assignee_display_name}
          </span>
        ) : null}
      </div>
    </Link>
  )
}
