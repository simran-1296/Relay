// Real worker, real run, sigkill mid-flight so nothing on the way out runs. relay_test,
// the reaper it calls scans every row.
//
// - Kill lands after the opening comment, which is why one is deleted
// - Killed the moment the container exists, so no network and no spend
// - The clock is the only simulated part

import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'

import { pool, query, queryOne } from '#/db/pool.ts'
import { createProject } from '#/domain/project.ts'
import { reapStalledRuns } from '#/domain/run.ts'
import { createTicket } from '#/domain/ticket.ts'
import { destroySandbox, sandboxName } from '#/sandbox/container.ts'
import type {
  AgentRunRow,
  ProjectRow,
  TicketRow,
  UserRow,
} from '#/shared/rows.ts'

const exec = promisify(execFile)

after(() => pool.end())

const STALE = 60

async function containerExists(runId: number): Promise<boolean> {
  const { stdout } = await exec('docker', [
    'ps',
    '--all',
    '--quiet',
    '--filter',
    `name=^${sandboxName(runId)}$`,
  ])
  return stdout.trim().length > 0
}

// Waits for the run's container before sending the kill, and this branch runs without one.
test(
  'a worker killed mid-run leaves a row the reaper terminates',
  {
    skip: 'no container to wait for on the container-free sandbox',
  },
  async (t) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const human = await queryOne<UserRow>(
      `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Kill test', 'human') RETURNING *`,
      [`kl-${suffix}`, `kl-${suffix}@relay.test`],
    )
    const agent = await queryOne<UserRow>(
      `INSERT INTO "user" (username, email, display_name, user_type)
     VALUES ($1, $2, 'Kill test agent', 'agent') RETURNING *`,
      [`klbot-${suffix}`, `klbot-${suffix}@relay.test`],
    )
    await query(
      `INSERT INTO agent_profile (user_id, model_name, system_prompt, max_turns, token_budget)
     VALUES ($1, 'claude-haiku-4-5-20251001', 'You are a test agent.', 1, 1000)`,
      [agent.user_id],
    )
    const project: ProjectRow = await createProject({
      name: 'Kill test',
      key: `kl${Date.now()}${Math.floor(Math.random() * 1000)}`,
      createdBy: human.user_id,
      githubOwner: 'simran-1296',
      githubRepo: 'Relay',
      defaultBranch: 'main',
      githubTokenRef: 'GITHUB_TOKEN',
    })
    const ticket: TicketRow = await createTicket({
      projectId: project.project_id,
      title: 'Killed mid-run',
      creatorId: human.user_id,
    })
    const queued = await queryOne<AgentRunRow>(
      `INSERT INTO agent_run (ticket_id, agent_id, status, "trigger")
     VALUES ($1, $2, 'Queued', 'assignment') RETURNING *`,
      [ticket.ticket_id, agent.user_id],
    )

    t.after(async () => {
      await destroySandbox(queued.run_id)
      await query('DELETE FROM run_event WHERE run_id = $1', [queued.run_id])
      await query('DELETE FROM agent_run WHERE run_id = $1', [queued.run_id])
      await query('DELETE FROM comment WHERE ticket_id = $1', [
        ticket.ticket_id,
      ])
      await query('DELETE FROM ticket WHERE project_id = $1', [
        project.project_id,
      ])
      await query('DELETE FROM project_membership WHERE project_id = $1', [
        project.project_id,
      ])
      await query('DELETE FROM project WHERE project_id = $1', [
        project.project_id,
      ])
      await query('DELETE FROM agent_profile WHERE user_id = $1', [
        agent.user_id,
      ])
      await query('DELETE FROM "user" WHERE user_id = ANY($1)', [
        [human.user_id, agent.user_id],
      ])
    })

    const worker = spawn(
      process.execPath,
      ['--env-file=.env', '--env-file=.env.test', 'src/worker/index.ts'],
      { stdio: 'ignore' },
    )

    const deadline = Date.now() + 30_000
    while (!(await containerExists(queued.run_id))) {
      assert.ok(Date.now() < deadline, 'the worker never started the run')
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    worker.kill('SIGKILL')
    await new Promise((resolve) => worker.once('exit', resolve))

    const killed = await queryOne<AgentRunRow>(
      'SELECT * FROM agent_run WHERE run_id = $1',
      [queued.run_id],
    )
    assert.equal(killed.status, 'Running')
    assert.equal(killed.finished_at, null)
    assert.equal(await containerExists(queued.run_id), true)

    const turns = await query<{ event_id: number }>(
      "SELECT event_id FROM run_event WHERE run_id = $1 AND event_type = 'turn'",
      [queued.run_id],
    )
    assert.equal(turns.length, 0, 'the kill landed after the model was called')

    await query(
      `UPDATE agent_run
     SET heartbeat_at = now() - make_interval(secs => $2::double precision)
     WHERE run_id = $1`,
      [queued.run_id, STALE * 2],
    )

    assert.ok((await reapStalledRuns(STALE)).includes(queued.run_id))

    const reaped = await queryOne<AgentRunRow>(
      'SELECT * FROM agent_run WHERE run_id = $1',
      [queued.run_id],
    )
    assert.equal(reaped.status, 'Failed')
    assert.equal(reaped.failure_reason, 'worker_lost')
    assert.notEqual(reaped.finished_at, null)
  },
)
