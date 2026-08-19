// Eight drawn states, checked by looking. Queued and Cancelling are the two a person sits
// in, and Cancelling is the one that exists only here: the row still says Running.

import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import RunPanel from '#/components/RunPanel.tsx'
import type { AgentRunRow } from '#/shared/rows.ts'

// The panel links to the run page, which needs a router this test has no use for.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}))

afterEach(cleanup)

const started = new Date('2026-08-15T14:02:00Z')
const finished = new Date('2026-08-15T14:04:31Z')

function run(overrides: Partial<AgentRunRow> = {}): AgentRunRow {
  return {
    run_id: 41,
    ticket_id: 9,
    agent_id: 2,
    status: 'Running',
    trigger: 'assignment',
    branch_name: 'agent/REL-9-rate-limit',
    pr_number: null,
    pr_url: null,
    pr_state: null,
    created_at: started,
    started_at: started,
    finished_at: null,
    error_summary: null,
    failure_reason: null,
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    cost_estimate: '0.0000',
    worker_id: 'worker-1',
    heartbeat_at: started,
    cancel_requested_at: null,
    base_sha: 'abc123',
    ...overrides,
  }
}

function panel(row: AgentRunRow, turnsUsed = 3, tokensUsed = 4200) {
  return render(
    <RunPanel
      run={row}
      turnsUsed={turnsUsed}
      maxTurns={20}
      tokensUsed={tokensUsed}
      tokenBudget={30000}
      projectKey="REL"
      onCancel={() => {}}
    />,
  )
}

test('Queued says what it is waiting for rather than showing a spinner', () => {
  panel(run({ status: 'Queued', started_at: null }))

  expect(screen.getByText('Waiting for a worker')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Cancel run' })).toBeTruthy()
})

test('Running shows the turn it is on and can be cancelled', () => {
  panel(run(), 3)

  expect(screen.getByText('Running')).toBeTruthy()
  expect(screen.getByText('3')).toBeTruthy()
  expect(
    screen.getByRole('button', { name: 'Cancel run' }).hasAttribute('disabled'),
  ).toBe(false)
})

test('Cancelling is drawn from a row that still says Running', () => {
  const row = run({ cancel_requested_at: new Date() })
  panel(row, 4)

  // The claim: no sixth status exists, and the panel is the only place the word appears.
  expect(row.status).toBe('Running')
  expect(screen.getByText('Cancelling')).toBeTruthy()
  expect(screen.getByText('Stopping after turn 4')).toBeTruthy()

  // Disabled and relabelled rather than removed: a vanished button reads as done.
  const button = screen.getByRole('button', { name: 'Cancelling...' })
  expect(button.hasAttribute('disabled')).toBe(true)
})

test('Succeeded reports how long it ran and that a pull request exists', () => {
  panel(
    run({
      status: 'Succeeded',
      finished_at: finished,
      pr_number: 41,
      pr_state: 'Open',
    }),
    8,
  )

  expect(screen.getByText('Ran 2m 31s, 8 turns')).toBeTruthy()
  expect(screen.getByText('PR #41 opened')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})

test('worker_lost names the reason on the face of the panel', () => {
  panel(
    run({
      status: 'Failed',
      finished_at: finished,
      failure_reason: 'worker_lost',
      error_summary: 'no heartbeat for 60s',
    }),
  )

  expect(screen.getByText('worker_lost')).toBeTruthy()
  expect(screen.getByText('no heartbeat for 60s')).toBeTruthy()
})

test('budget_exceeded shows the spend against the cap, not a bare number', () => {
  panel(
    run({
      status: 'Failed',
      finished_at: finished,
      failure_reason: 'budget_exceeded',
    }),
    12,
    31402,
  )

  expect(screen.getByText('budget_exceeded')).toBeTruthy()
  expect(screen.getByText('31,402 of 30,000 tokens')).toBeTruthy()
})

test('max_turns shows the turns against the cap', () => {
  panel(
    run({
      status: 'Failed',
      finished_at: finished,
      failure_reason: 'max_turns',
    }),
    20,
  )

  expect(screen.getByText('20 of 20 turns used')).toBeTruthy()
})

test('Cancelled reports the turn it stopped at and carries no failure reason', () => {
  panel(run({ status: 'Cancelled', finished_at: finished }), 4)

  // The turn count is what makes a partial run comparable to a completed one.
  expect(screen.getByText('Stopped at turn 4 of 20')).toBeTruthy()
  expect(screen.getByText('Ran 2m 31s, 4 turns')).toBeTruthy()
  expect(screen.queryByText('worker_lost')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})
