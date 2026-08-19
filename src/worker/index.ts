// Polls for queued runs, claims one at a time and executes it. Several of these can run
// at once: the claim is what keeps them off each other, not anything in this file.

import { hostname } from 'node:os'

import { pool } from '#/db/pool.ts'
import { executeRun } from '#/domain/execute.ts'
import {
  claimQueuedRun,
  finishedRunIds,
  reapStalledRuns,
} from '#/domain/run.ts'
import { destroySandbox, labelledRunIds } from '#/sandbox/container.ts'

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set')
}

const IDLE_MS = 2000
const workerId = `${hostname()}-${process.pid}`

// The heartbeat lands at turn boundaries, so this has to clear the longest gap between
// two of them. The longest yet recorded is 7.04s, and a run's opening, before any turn
// exists, is now about 5s. Sixty is roughly eight times the worst observed silence.
// The two mistakes are not equal: too long only delays a stuck ticket, while too short
// terminates a healthy run, destroys the container under it and writes a worker_lost that
// the evaluation would read as a real failure.
const STALE_AFTER_SECONDS = 60

// Finishes the run in hand before exiting. Killing a worker mid-run leaves the row
// Running with nothing to recover it, which is what the reaper is for.
const shutdown = new AbortController()
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => shutdown.abort())
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// A killed worker runs no cleanup, so its container is still here. Only runs that have
// reached a terminal state are removed, because a Running one may belong to a live worker.
// This is the single owner of container removal: the reaper below only moves rows, so no
// container has two things entitled to delete it.
async function removeFinishedContainers() {
  for (const runId of await finishedRunIds(await labelledRunIds())) {
    await destroySandbox(runId)
    console.log(`removed sandbox for run ${runId}`)
  }
}

await removeFinishedContainers()
console.log(`worker ${workerId} polling`)

while (!shutdown.signal.aborted) {
  // Only ever between runs: a worker executing one is inside executeRun and not here, so a
  // busy worker never reaps and an idle one reaps for it.
  const lost = await reapStalledRuns(STALE_AFTER_SECONDS)
  if (lost.length > 0) {
    console.log(`worker_lost: ${lost.join(', ')}`)
    await removeFinishedContainers()
  }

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
