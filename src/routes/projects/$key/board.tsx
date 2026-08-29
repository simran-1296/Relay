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
import { listBoardTickets, listMembers, saveTicket } from '#/server/tickets.ts'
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
  const [draggingId, setDraggingId] = useState<number | null>(null)

  useEffect(() => {
    const timer = setInterval(() => router.invalidate(), POLL_MS)
    return () => clearInterval(timer)
  }, [router])

  const columns = showCancelled
    ? COLUMNS
    : COLUMNS.filter((status) => status !== 'Cancelled')

  async function moveTicket(ticket: TicketWithAssignee, status: TicketStatus) {
    if (ticket.status === status) return
    await saveTicket({
      data: { key: project.key, number: ticket.number, status },
    })
    await router.invalidate()
  }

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
            draggingId={draggingId}
            onDragStart={setDraggingId}
            onDragEnd={() => setDraggingId(null)}
            onDrop={(ticket) => moveTicket(ticket, status)}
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
  draggingId,
  onDragStart,
  onDragEnd,
  onDrop,
}: {
  status: TicketStatus
  projectKey: string
  tickets: TicketWithAssignee[]
  draggingId: number | null
  onDragStart: (ticketId: number) => void
  onDragEnd: () => void
  onDrop: (ticket: TicketWithAssignee) => void
}) {
  const [over, setOver] = useState(false)

  return (
    <section
      className="w-56 shrink-0"
      onDragOver={(event) => {
        if (draggingId === null) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        const ticketId = Number(event.dataTransfer.getData('text/plain'))
        const ticket = tickets.find((t) => t.ticket_id === ticketId)
        if (ticket) onDrop(ticket)
      }}
    >
      <h2 className="mb-3 text-xs font-semibold tracking-wide text-neutral-500 uppercase">
        {status}
      </h2>

      <ul
        className={`flex min-h-8 flex-col gap-2 rounded ${over ? 'bg-neutral-100' : ''}`}
      >
        {tickets.length === 0 ? (
          <p className="text-sm text-neutral-400">Nothing here</p>
        ) : (
          tickets.map((ticket) => (
            <li key={ticket.ticket_id}>
              <Card
                ticket={ticket}
                projectKey={projectKey}
                onDragStart={() => onDragStart(ticket.ticket_id)}
                onDragEnd={onDragEnd}
              />
            </li>
          ))
        )}
      </ul>
    </section>
  )
}

function Card({
  ticket,
  projectKey,
  onDragStart,
  onDragEnd,
}: {
  ticket: TicketWithAssignee
  projectKey: string
  onDragStart: () => void
  onDragEnd: () => void
}) {
  return (
    <Link
      to="/projects/$key/tickets/$number"
      params={{ key: projectKey, number: String(ticket.number) }}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', String(ticket.ticket_id))
        event.dataTransfer.effectAllowed = 'move'
        onDragStart()
      }}
      onDragEnd={onDragEnd}
      className="block rounded border border-neutral-200 bg-white p-3 hover:border-neutral-400"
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
