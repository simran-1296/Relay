// Polls for queued runs, claims one at a time and executes it. Several of these can run
// at once: the claim is what keeps them off each other instead of anything in this file.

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

// Must clear the longest gap between heartbeats, which is one whole turn. The longest
// recorded is 7.04s, so 60 is generous.. too short terminates a live run and records
// a false worker_lost.
const STALE_AFTER_SECONDS = 60

// Finishes the run in hand before exiting. Killing a worker mid-run leaves the row
// Running with nothing to recover it, which is what the reaper is for.
const shutdown = new AbortController()
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => shutdown.abort())
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// A killed worker runs no cleanup, so its container survives. Only finished runs are
// removed: a Running one may belong to a live worker. Nothing else deletes a container.
// Swallowing the failure because this host has no docker daemon to ask, and there are no
// containers to leak when nothing creates one.
async function removeFinishedContainers() {
  try {
    for (const runId of await finishedRunIds(await labelledRunIds())) {
      await destroySandbox(runId)
      console.log(`removed sandbox for run ${runId}`)
    }
  } catch (err) {
    console.log(
      `sandbox janitor skipped: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

await removeFinishedContainers()
console.log(`worker ${workerId} polling`)

while (!shutdown.signal.aborted) {
  // Only ever between runs. A busy worker is inside executeRun and never gets here, so an
  // idle one does the reaping for it.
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
