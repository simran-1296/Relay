import { useState } from 'react'

import AssigneeChip from '#/components/AssigneeChip.tsx'
import type { ProjectMember } from '#/domain/project.ts'

// One component in both the New Ticket modal and Ticket Detail, on purpose. Assigning
// an agent has to mean the same thing in both places or the peer claim stops holding.
export default function AssigneePicker({
  members,
  value,
  valueLabel,
  disabledReason,
  onAssign,
}: {
  members: ProjectMember[]
  value: number | null
  // The assignee may be an agent the list no longer offers, an inactive one especially.
  // Without this such a ticket would read as Unassigned.
  valueLabel?: string | null
  // Set when a run is already active. The rule is a partial unique index in the
  // database; this is that rule made visible rather than a second copy of it.
  disabledReason?: string | null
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
  const people = matches.filter((member) => member.user_type === 'human')
  const agents = matches.filter((member) => member.user_type === 'agent')

  function choose(assigneeId: number | null) {
    onAssign(assigneeId)
    setOpen(false)
    setSearch('')
  }

  return (
    <div className="relative">
      <button
        type="button"
        disabled={Boolean(disabledReason)}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between rounded border border-neutral-300 px-3 py-2 text-left text-sm disabled:bg-neutral-100 disabled:text-neutral-500"
      >
        <span>{selected ?? 'Unassigned'}</span>
        <span className="text-neutral-400">v</span>
      </button>

      {disabledReason ? (
        <p className="mt-1 text-xs text-neutral-600">{disabledReason}</p>
      ) : (
        // The one place the interface says agents and people differ, because here they
        // genuinely do. Everywhere else the restraint is the argument.
        <p className="mt-1 text-xs text-neutral-500">
          Assigning to an agent starts a run.
        </p>
      )}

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

            {matches.length === 0 ? (
              <li className="px-3 py-1.5 text-sm text-neutral-400">
                No matches
              </li>
            ) : null}

            {people.length > 0 ? (
              <li className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                People
              </li>
            ) : null}
            {people.map((member) => (
              <li key={member.user_id}>
                <button
                  type="button"
                  onClick={() => choose(member.user_id)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-neutral-100"
                >
                  <AssigneeChip userType="human" />
                  {member.display_name}
                </button>
              </li>
            ))}

            {agents.length > 0 ? (
              <li className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-neutral-500 uppercase">
                Agents
              </li>
            ) : null}
            {agents.map((member) => (
              <li key={member.user_id}>
                <button
                  type="button"
                  onClick={() => choose(member.user_id)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-neutral-100"
                >
                  <AssigneeChip userType="agent" />
                  {member.display_name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
