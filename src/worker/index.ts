// Polls for queued runs, claims one at a time and executes it. Several of these can run
// at once: the claim is what keeps them off each other, not anything in this file.

import { hostname } from 'node:os'

import { pool } from '#/db/pool.ts'
import { executeRun } from '#/domain/execute.ts'
import { claimQueuedRun, runningRunIds } from '#/domain/run.ts'
import { destroySandbox, labelledRunIds } from '#/sandbox/container.ts'

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set')
}

const IDLE_MS = 2000
const workerId = `${hostname()}-${process.pid}`

// Finishes the run in hand before exiting. Killing a worker mid-run leaves the row
// Running with nothing to recover it, which is what the reaper is for.
const shutdown = new AbortController()
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => shutdown.abort())
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// A killed worker runs no cleanup, so its container is still here. Only runs that have
// reached a terminal state are reaped, because a Running one may belong to a live worker.
// TODO: nothing moves a crashed worker's run out of Running yet, so its container
// survives every boot until the heartbeat reaper exists
const running = new Set(await runningRunIds())
for (const runId of await labelledRunIds()) {
  if (running.has(runId)) continue
  await destroySandbox(runId)
  console.log(`reaped sandbox for run ${runId}`)
}

console.log(`worker ${workerId} polling`)

while (!shutdown.signal.aborted) {
  const run = await claimQueuedRun(workerId)
  if (!run) {
    await sleep(IDLE_MS)
    continue
  }

  console.log(`run ${run.run_id} claimed`)
  try {
    await executeRun(run.run_id)
  } catch (err) {
    // executeRun has already marked the run Failed with a reason. Swallowed here so one
    // bad run does not take the worker down and leave the rest of the queue unclaimed.
    console.error(`run ${run.run_id} failed:`, err)
  }
}

console.log(`worker ${workerId} stopping`)
await pool.end()
