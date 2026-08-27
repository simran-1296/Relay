// Agents are drawn like people, and an assigned agent is named.
//
// - cleanup explicit, vitest globals off, renders would stack
// - Chip check is markup, not appearance
// - Inactive agent stays on tickets it has, absent from the list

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

afterEach(cleanup)

const members: ProjectMember[] = [
  { user_id: 1, display_name: 'Hooman', user_type: 'human' },
  { user_id: 2, display_name: 'Sonny', user_type: 'agent' },
]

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
  expect(screen.queryByText(/starts a run/)).toBeNull()
})
