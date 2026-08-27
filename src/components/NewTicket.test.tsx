// A rejected title has to leave the form open with the text still in it.
//
// - addTicket is mocked, this is about what the component does with the answer
// - The failing case discarded the error and closed the form as though it had worked

import { afterEach, expect, test, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'

import NewTicket from '#/components/NewTicket.tsx'
import type { ProjectMember } from '#/domain/project.ts'

// vi.mock is hoisted above the imports, so the spy has to be hoisted with it
const { addTicket } = vi.hoisted(() => ({ addTicket: vi.fn() }))
vi.mock('#/server/tickets.ts', () => ({ addTicket }))

afterEach(() => {
  cleanup()
  addTicket.mockReset()
})

const members: ProjectMember[] = [
  { user_id: 1, display_name: 'Hooman', user_type: 'human' },
]

function form(onCreated = () => {}) {
  return render(
    <NewTicket
      projectKey="REL"
      members={members}
      onClose={() => {}}
      onCreated={onCreated}
    />,
  )
}

const titleBox = () => screen.getByRole('textbox', { name: 'Title' })

test('a rejected title is shown and the form stays open', async () => {
  addTicket.mockResolvedValue({
    number: null,
    error: 'Title must be 200 characters or fewer.',
  })
  const onCreated = vi.fn()
  form(onCreated)

  fireEvent.change(titleBox(), { target: { value: 'x'.repeat(201) } })
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))

  await waitFor(() =>
    expect(
      screen.getByText('Title must be 200 characters or fewer.'),
    ).toBeTruthy(),
  )
  expect(onCreated).not.toHaveBeenCalled()
  expect(titleBox().getAttribute('value')?.length ?? 0).toBe(201)
})

test('an accepted title closes the form', async () => {
  addTicket.mockResolvedValue({ number: 12, error: null })
  const onCreated = vi.fn()
  form(onCreated)

  fireEvent.change(titleBox(), { target: { value: 'Add a status filter' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))

  await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
  expect(screen.queryByText(/200 characters/)).toBeNull()
})
