// Fills a local database with one of every shape the interface has to render: humans
// and agents, tickets across the statuses, runs in each terminal state.

import { pool, query, queryOne } from '#/db/pool.ts'
import { registerUser } from '#/domain/auth.ts'
import { createProject } from '#/domain/project.ts'
import { createTicket } from '#/domain/ticket.ts'
import { addComment } from '#/domain/comment.ts'
import type { AgentRunRow, UserRow } from '#/shared/rows.ts'

async function main() {
  // Through registerUser so the seeded human can sign in locally. Agents are
  // inserted raw below and keep a null hash, because they have no password at all.
  const human = await registerUser({
    username: 'hooman',
    email: 'hooman@example.com',
    password: 'relay-dev-password',
  })
  await query(`UPDATE "user" SET display_name = 'Hooman' WHERE user_id = $1`, [
    human.user_id,
  ])

  const sonny = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ('sonny', 'sonny@relay.local', 'Sonny', 'agent')
     RETURNING *`,
  )
  await query(
    `INSERT INTO agent_profile (user_id, model_name, system_prompt, max_turns, token_budget)
     VALUES ($1, 'claude-sonnet-5', 'You are Sonny, an engineering peer working through Relay tickets.', 20, 30000)`,
    [sonny.user_id],
  )

  // Same settings as Sonny, down to the token budget, so the only thing separating them
  // is which one a ticket went to. Two agents on one model is what the concurrent arm
  // needs, since Sonny and Hai together would vary the model and the concurrency at once.
  const sonic = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ('sonic', 'sonic@relay.local', 'Sonic', 'agent')
     RETURNING *`,
  )
  await query(
    `INSERT INTO agent_profile (user_id, model_name, system_prompt, max_turns, token_budget)
     VALUES ($1, 'claude-sonnet-5', 'You are Sonic, an engineering peer working through Relay tickets.', 20, 30000)`,
    [sonic.user_id],
  )

  const hai = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ('hai', 'hai@relay.local', 'Hai', 'agent')
     RETURNING *`,
  )
  // 30,000 against 20 turns. A full-length run of the shape seen so far costs 25,000 to
  // 29,000, so a normal run finishes and budget_exceeded stays reachable for a heavy one.
  await query(
    `INSERT INTO agent_profile (user_id, model_name, system_prompt, max_turns, token_budget)
     VALUES ($1, 'claude-haiku-4-5-20251001', 'You are Hai, an engineering peer working through Relay tickets.', 20, 30000)`,
    [hai.user_id],
  )

  // Inactive, and the only one anywhere in the data. The picker excludes inactive agents
  // and the roster shows them, so without this neither behaviour can be told from a bug.
  const archivist = await queryOne<UserRow>(
    `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ('archivist', 'archivist@relay.local', 'Archivist', 'agent')
     RETURNING *`,
  )
  await query(
    `INSERT INTO agent_profile (user_id, model_name, system_prompt, max_turns, token_budget, is_active)
     VALUES ($1, 'claude-haiku-4-5', 'You are Archivist, an engineering peer working through Relay tickets.', 20, 60000, false)`,
    [archivist.user_id],
  )

  const project = await createProject({
    name: 'Relay',
    key: 'REL',
    description: 'A throwaway demo project for local development.',
    githubOwner: 'relay-demo',
    githubRepo: 'relay-demo-repo',
    createdBy: human.user_id,
  })

  // createProject already made Hooman 'lead'. The agents need membership rows too, and
  // Archivist needs one despite being inactive or the roster has nothing to show either.
  await query(
    `INSERT INTO project_membership (project_id, user_id, role)
     VALUES ($1, $2, 'member'), ($1, $3, 'member'), ($1, $4, 'member'), ($1, $5, 'member')`,
    [
      project.project_id,
      sonny.user_id,
      sonic.user_id,
      hai.user_id,
      archivist.user_id,
    ],
  )

  const tickets = [
    { title: 'Fix login redirect loop', priority: 'High' as const },
    { title: 'Add empty state to board columns', priority: 'Medium' as const },
    {
      title: 'Write onboarding copy for new projects',
      priority: 'Low' as const,
    },
    {
      title: 'Investigate flaky ticket-number test',
      priority: 'Urgent' as const,
    },
    { title: 'Tidy up README setup steps', priority: 'None' as const },
    { title: 'Cache assignee avatars', priority: 'Medium' as const },
    {
      title: 'Switch board polling to websockets',
      priority: 'Low' as const,
    },
  ]

  const created = []
  for (const ticket of tickets) {
    created.push(
      await createTicket({
        projectId: project.project_id,
        title: ticket.title,
        priority: ticket.priority,
        creatorId: human.user_id,
      }),
    )
  }
  const [
    loginTicket,
    boardTicket,
    onboardingTicket,
    flakyTestTicket,
    ,
    avatarTicket,
    websocketTicket,
  ] = created
  // The agent runs below are written against these by name, so shortening the list
  // above without updating them should fail here instead of halfway through
  if (
    !loginTicket ||
    !boardTicket ||
    !onboardingTicket ||
    !flakyTestTicket ||
    !avatarTicket ||
    !websocketTicket
  ) {
    throw new Error(`seed needs at least seven tickets, got ${created.length}`)
  }

  const now = new Date()
  const minutesAgo = (minutes: number) =>
    new Date(now.getTime() - minutes * 60_000)

  // Raw sql, not the domain function. Seeding must not enqueue real work.
  const failedRun = await queryOne<AgentRunRow>(
    `INSERT INTO agent_run
       (ticket_id, agent_id, status, "trigger", branch_name, created_at, started_at, finished_at,
        error_summary, failure_reason, input_tokens, output_tokens, worker_id, heartbeat_at)
     VALUES ($1, $2, 'Failed', 'assignment', $3, $4, $5, $6, $7, 'worker_lost', $8, $9, $10, $11)
     RETURNING *`,
    [
      loginTicket.ticket_id,
      sonny.user_id,
      'agent/REL-1-fix-login-redirect-loop',
      minutesAgo(180),
      minutesAgo(179),
      minutesAgo(169),
      'Worker process stopped sending heartbeats.',
      8000,
      1200,
      'worker-1',
      minutesAgo(174),
    ],
  )

  // A second run on the same ticket. This only inserts because the first one reached a
  // terminal state.
  await query(
    `INSERT INTO agent_run
       (ticket_id, agent_id, status, "trigger", branch_name, pr_number, pr_url, pr_state,
        created_at, started_at, finished_at, input_tokens, output_tokens, worker_id, heartbeat_at)
     VALUES ($1, $2, 'Succeeded', 'assignment', $3, $4, $5, 'Merged', $6, $7, $8, $9, $10, $11, $12)`,
    [
      loginTicket.ticket_id,
      sonny.user_id,
      'agent/REL-1-fix-login-redirect-loop',
      41,
      'https://github.com/relay-demo/relay-demo-repo/pull/41',
      minutesAgo(150),
      minutesAgo(149),
      minutesAgo(140),
      42000,
      3100,
      'worker-2',
      minutesAgo(141),
    ],
  )

  await query(
    'UPDATE ticket SET assignee_id = $1, status = $2 WHERE ticket_id = $3',
    [sonny.user_id, 'Done', loginTicket.ticket_id],
  )

  const events: Array<[string, unknown]> = [
    ['status_change', { from: 'Queued', to: 'Running' }],
    ['turn', { turn: 1 }],
    ['tool_call', { tool: 'read_file', args: { path: 'src/auth/session.ts' } }],
    [
      'tool_result',
      {
        tool: 'read_file',
        summary: 'Found the redirect loop in the callback handler.',
      },
    ],
    [
      'status_change',
      { from: 'Running', to: 'Failed', failure_reason: 'worker_lost' },
    ],
  ]
  for (const [index, [eventType, payload]] of events.entries()) {
    await query(
      'INSERT INTO run_event (run_id, seq, event_type, payload) VALUES ($1, $2, $3, $4)',
      [failedRun.run_id, index + 1, eventType, JSON.stringify(payload)],
    )
  }

  // Tokens sum above the agent's budget on purpose, so the failure reason is earned
  await query(
    `INSERT INTO agent_run
       (ticket_id, agent_id, status, "trigger", branch_name, created_at, started_at, finished_at,
        error_summary, failure_reason, input_tokens, output_tokens, worker_id, heartbeat_at)
     VALUES ($1, $2, 'Failed', 'assignment', $3, $4, $5, $6, $7, 'budget_exceeded', $8, $9, $10, $11)`,
    [
      boardTicket.ticket_id,
      hai.user_id,
      'agent/REL-2-add-empty-state-to-board-columns',
      minutesAgo(90),
      minutesAgo(89),
      minutesAgo(70),
      'Token budget exceeded before the run could finish.',
      95000,
      8600,
      'worker-1',
      minutesAgo(71),
    ],
  )
  await query(
    'UPDATE ticket SET assignee_id = $1, status = $2 WHERE ticket_id = $3',
    [hai.user_id, 'Todo', boardTicket.ticket_id],
  )

  await query(
    `INSERT INTO agent_run
       (ticket_id, agent_id, status, "trigger", branch_name, created_at, started_at, finished_at,
        error_summary, failure_reason, input_tokens, output_tokens, worker_id, heartbeat_at)
     VALUES ($1, $2, 'Failed', 'assignment', $3, $4, $5, $6, $7, 'max_turns', $8, $9, $10, $11)`,
    [
      onboardingTicket.ticket_id,
      sonny.user_id,
      'agent/REL-3-write-onboarding-copy-for-new-projects',
      minutesAgo(60),
      minutesAgo(59),
      minutesAgo(45),
      'Reached the maximum number of turns without a terminal result.',
      61000,
      4200,
      'worker-2',
      minutesAgo(46),
    ],
  )
  await query(
    'UPDATE ticket SET assignee_id = $1, status = $2 WHERE ticket_id = $3',
    [sonny.user_id, 'Todo', onboardingTicket.ticket_id],
  )

  // No seeded run is left Running. A row saying it is in progress has nothing running it,
  // so it never heartbeats, and the reaper cannot tell it from a run whose worker died.
  // The board shows a live run when there is one, which takes about fifteen seconds.
  // This one is what the reaper did to it, and the ticket stays In Progress
  // because nothing moves a ticket back when its run dies.
  await query(
    `INSERT INTO agent_run
       (ticket_id, agent_id, status, "trigger", branch_name, created_at, started_at,
        finished_at, failure_reason, error_summary,
        input_tokens, output_tokens, worker_id, heartbeat_at)
     VALUES ($1, $2, 'Failed', 'assignment', $3, $4, $5, $6, 'worker_lost', $7, $8, $9, $10, $11)`,
    [
      flakyTestTicket.ticket_id,
      hai.user_id,
      'agent/REL-4-investigate-flaky-ticket-number-test',
      minutesAgo(4),
      minutesAgo(3),
      minutesAgo(2),
      'no heartbeat for 60s',
      15000,
      1100,
      'worker-1',
      minutesAgo(3),
    ],
  )
  await query(
    'UPDATE ticket SET assignee_id = $1, status = $2 WHERE ticket_id = $3',
    [hai.user_id, 'In Progress', flakyTestTicket.ticket_id],
  )

  // Succeeded with the pull request still open, which is what a ticket sitting
  // In Review looks like and the only place pr_state 'Open' is exercised.
  await query(
    `INSERT INTO agent_run
       (ticket_id, agent_id, status, "trigger", branch_name, pr_number, pr_url, pr_state,
        created_at, started_at, finished_at, input_tokens, output_tokens, worker_id, heartbeat_at)
     VALUES ($1, $2, 'Succeeded', 'assignment', $3, $4, $5, 'Open', $6, $7, $8, $9, $10, $11, $12)`,
    [
      avatarTicket.ticket_id,
      sonny.user_id,
      'agent/REL-6-cache-assignee-avatars',
      47,
      'https://github.com/relay-demo/relay-demo-repo/pull/47',
      minutesAgo(35),
      minutesAgo(34),
      minutesAgo(28),
      31000,
      2400,
      'worker-2',
      minutesAgo(29),
    ],
  )
  await query(
    'UPDATE ticket SET assignee_id = $1, status = $2 WHERE ticket_id = $3',
    [sonny.user_id, 'In Review', avatarTicket.ticket_id],
  )

  // Cancelled instead of deleted: websockets are ruled out, and a
  // rejected ticket is part of the record.
  await query('UPDATE ticket SET status = $1 WHERE ticket_id = $2', [
    'Cancelled',
    websocketTicket.ticket_id,
  ])

  // Only human assignee in the data. Every other assigned ticket goes to an agent, so without
  // this the board never draws a human chip at all.
  const readmeTicket = created[4]
  if (!readmeTicket) throw new Error('seed expected a fifth ticket')
  await query('UPDATE ticket SET assignee_id = $1 WHERE ticket_id = $2', [
    human.user_id,
    readmeTicket.ticket_id,
  ])

  await addComment({
    ticketId: loginTicket.ticket_id,
    authorId: sonny.user_id,
    body: 'Found the redirect loop in the auth callback. Opened PR #41 with a fix.',
  })
  await addComment({
    ticketId: loginTicket.ticket_id,
    authorId: human.user_id,
    body: 'Thanks, looks good, merging.',
  })

  console.log(
    `seeded project ${project.key} with ${tickets.length} tickets and 6 agent runs`,
  )
}

try {
  await main()
} finally {
  await pool.end()
}
