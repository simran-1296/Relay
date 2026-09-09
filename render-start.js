// Deployment entry for a host with no background worker service: the poller runs in the
// web service's own process. Both halves are started here and neither waits for the other,
// so the server still comes up if the worker cannot.

import('./src/worker/index.ts').catch((err) => {
  console.error('worker stopped:', err)
})

await import('./.output/server/index.mjs')
