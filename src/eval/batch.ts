// Runs one arm of the evaluation, either assigning a list of tickets to an agent or
// queueing a review run for each. Reads with its own queries and only ever writes through
// the domain functions, so the one-active-run guard cannot be reached around.

import { pool, query } from '#/db/pool.ts'
import { createRunForAssignment, latestRunForTicket } from '#/domain/run.ts'
import { assignTicket, getTicketByNumber } from '#/domain/ticket.ts'
import type { ProjectRow, UserRow } from '#/shared/rows.ts'

async function projectByKey(key: string): Promise<ProjectRow> {
  const [project] = await query<ProjectRow>(
    'SELECT * FROM project WHERE key = $1',
    [key.toUpperCase()],
  )
  if (!project) throw new Error(`no project with key ${key}`)
  return project
}

async function agentByUsername(username: string): Promise<UserRow> {
  const [agent] = await query<UserRow>(
    `SELECT u.* FROM "user" u
     JOIN agent_profile p ON p.user_id = u.user_id
     WHERE u.username = $1 AND u.user_type = 'agent' AND p.is_active`,
    [username],
  )
  if (!agent) throw new Error(`no active agent named ${username}`)
  return agent
}

async function ticketIds(
  projectId: number,
  numbers: number[],
): Promise<{ number: number; ticket_id: number }[]> {
  const found = []
  for (const number of numbers) {
    const ticket = await getTicketByNumber(projectId, number)
    if (!ticket) throw new Error(`no ticket numbered ${number} in this project`)
    found.push({ number, ticket_id: ticket.ticket_id })
  }
  return found
}

// Assignment order is claim order, the queue takes the oldest first. Tickets meant to
// collide have to sit next to each other in the list or they never run at the same time.
async function assign(key: string, username: string, numbers: number[]) {
  const project = await projectByKey(key)
  const agent = await agentByUsername(username)
  const tickets = await ticketIds(project.project_id, numbers)

  for (const { number, ticket_id } of tickets) {
    const { run } = await assignTicket(ticket_id, agent.user_id)
    console.log(
      run
        ? `${key}-${number} assigned to ${username}, run ${run.run_id} queued`
        : `${key}-${number} assigned to ${username}, no run created`,
    )
  }
}

// A review run is an ordinary run with a different trigger, so nothing is passed in here.
// executeRun works out which pull request to review, fetches the diff and clones that branch.
async function review(key: string, username: string, numbers: number[]) {
  const project = await projectByKey(key)
  const reviewer = await agentByUsername(username)
  const tickets = await ticketIds(project.project_id, numbers)

  for (const { number, ticket_id } of tickets) {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const run = await createRunForAssignment(
        client,
        ticket_id,
        reviewer.user_id,
        'review',
      )
      await client.query('COMMIT')
      console.log(`${key}-${number} review queued as run ${run.run_id}`)
    } catch (err) {
      await client.query('ROLLBACK')
      console.log(
        `${key}-${number} not queued: ${err instanceof Error ? err.message : String(err)}`,
      )
    } finally {
      client.release()
    }
  }
}

async function status(key: string, numbers: number[]) {
  const project = await projectByKey(key)
  const tickets = await ticketIds(project.project_id, numbers)

  for (const { number, ticket_id } of tickets) {
    const run = await latestRunForTicket(ticket_id)
    if (!run) {
      console.log(`${key}-${number}  no run`)
      continue
    }
    const reason = run.failure_reason ? ` / ${run.failure_reason}` : ''
    const pr = run.pr_number ? `  PR #${run.pr_number}` : ''
    console.log(
      `${key}-${number}  run ${run.run_id}  ${run.trigger}  ${run.status}${reason}${pr}`,
    )
  }
}

function parseNumbers(args: string[]): number[] {
  const parsed = args.map(Number)
  if (parsed.some((n) => !Number.isInteger(n) || n < 1)) {
    throw new Error(
      `ticket numbers must be positive integers, got ${args.join(' ')}`,
    )
  }
  if (parsed.length === 0) throw new Error('no ticket numbers given')
  return parsed
}

const [command, key, ...rest] = process.argv.slice(2)

const usage = `usage:
  batch assign <projectKey> <agentUsername> <ticketNumber...>
  batch review <projectKey> <reviewerUsername> <ticketNumber...>
  batch status <projectKey> <ticketNumber...>`

try {
  if (!command || !key) throw new Error(usage)
  if (command === 'assign' || command === 'review') {
    const [username, ...ns] = rest
    if (!username) throw new Error(usage)
    const run = command === 'assign' ? assign : review
    await run(key, username, parseNumbers(ns))
  } else if (command === 'status') {
    await status(key, parseNumbers(rest))
  } else {
    throw new Error(usage)
  }
} finally {
  await pool.end()
}
