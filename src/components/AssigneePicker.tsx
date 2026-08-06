import { useState } from 'react'

import type { ProjectMember } from '#/domain/project.ts'

// One component in both the New Ticket modal and Ticket Detail, on purpose. Assigning
// an agent has to mean the same thing in both places or the peer claim stops holding.
// TODO: agents render under a second heading once runs exist, with the picker disabled
// and the reason written beside it when a run is already active on the ticket
export default function AssigneePicker({
  members,
  value,
  valueLabel,
  onAssign,
}: {
  members: ProjectMember[]
  value: number | null
  // The current assignee may be an agent, and agents are not in the list yet. Without
  // this an agent-assigned ticket would read as Unassigned.
  valueLabel?: string | null
  onAssign: (assigneeId: number | null) => void
}) {
  // Controlled because the list narrows as it is typed into, which is the exception the
  // conventions allow.
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)

  const selected =
    members.find((member) => member.user_id === value)?.display_name ??
    valueLabel
  const matches = members.filter((member) =>
    member.display_name.toLowerCase().includes(search.toLowerCase()),
  )

  function choose(assigneeId: number | null) {
    onAssign(assigneeId)
    setOpen(false)
    setSearch('')
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between rounded border border-neutral-300 px-3 py-2 text-left text-sm"
      >
        <span>{selected ?? 'Unassigned'}</span>
        <span className="text-neutral-400">v</span>
      </button>

      {open ? (
        <div className="absolute z-10 mt-1 w-full rounded border border-neutral-300 bg-white shadow-lg">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search..."
            className="w-full border-b border-neutral-200 px-3 py-2 text-sm"
          />

          <ul className="max-h-56 overflow-y-auto py-1">
            <li>
              <button
                type="button"
                onClick={() => choose(null)}
                className="w-full px-3 py-1.5 text-left text-sm text-neutral-500 hover:bg-neutral-100"
              >
                Unassigned
              </button>
            </li>

            <li className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-neutral-500 uppercase">
              People
            </li>
            {matches.length === 0 ? (
              <li className="px-3 py-1.5 text-sm text-neutral-400">
                No matches
              </li>
            ) : (
              matches.map((member) => (
                <li key={member.user_id}>
                  <button
                    type="button"
                    onClick={() => choose(member.user_id)}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-neutral-100"
                  >
                    {/* The same chip the board and the comment thread draw. */}
                    <span className="rounded bg-neutral-200 px-1 font-mono text-xs">
                      {member.user_type === 'agent' ? 'A' : 'H'}
                    </span>
                    {member.display_name}
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
