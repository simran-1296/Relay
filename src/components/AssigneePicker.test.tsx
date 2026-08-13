// The two claims the interface makes about agents that a reader could check by looking:
// that an agent is drawn exactly like a person, and that an assigned agent is named.

import { afterEach, expect, test } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'

import AssigneeChip from '#/components/AssigneeChip.tsx'
import AssigneePicker from '#/components/AssigneePicker.tsx'
import type { ProjectMember } from '#/domain/project.ts'

// Explicit because auto-cleanup only registers with vitest globals, which this project
// does not use. Without it each render stacks and getByRole finds two of everything.
afterEach(cleanup)

const members: ProjectMember[] = [
  { user_id: 1, display_name: 'Hooman', user_type: 'human' },
  { user_id: 2, display_name: 'Sonny', user_type: 'agent' },
]

// 06b names this as the single thing a reader should take from the board picture, and it
// was verified once by hand and then guarded by nothing. Markup, not appearance: two
// elements with the same tag and classes render the same however the stylesheet changes.
test('an agent chip and a human chip differ only in their letter', () => {
  const human = render(<AssigneeChip userType="human" />).container
    .firstElementChild
  const agent = render(<AssigneeChip userType="agent" />).container
    .firstElementChild

  expect(human?.tagName).toBe(agent?.tagName)
  expect(human?.className).toBe(agent?.className)
  expect(human?.textContent).toBe('H')
  expect(agent?.textContent).toBe('A')
})

test('an assignee missing from the list is still named, not shown as Unassigned', () => {
  // An inactive agent is exactly this case: it stays on tickets it was already given
  // while being absent from the list, which is what put Unassigned on screen before.
  render(
    <AssigneePicker
      members={members}
      value={99}
      valueLabel="Archivist"
      onAssign={() => {}}
    />,
  )

  expect(screen.getByRole('button', { name: /Archivist/ })).toBeTruthy()
  expect(screen.queryByText('Unassigned')).toBeNull()
})

test('agents and people are offered under separate headings', () => {
  render(<AssigneePicker members={members} value={null} onAssign={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: /Unassigned/ }))

  const list = screen.getByRole('list')
  expect(within(list).getByText('People')).toBeTruthy()
  expect(within(list).getByText('Agents')).toBeTruthy()
})

test('an active run disables the picker and says why', () => {
  render(
    <AssigneePicker
      members={members}
      value={2}
      disabledReason="Run 7 is running. Reassigning is blocked until it finishes."
      onAssign={() => {}}
    />,
  )

  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true)
  expect(screen.getByText(/Run 7 is running/)).toBeTruthy()
  // The line about starting a run belongs to a picker you can actually use.
  expect(screen.queryByText(/starts a run/)).toBeNull()
})
