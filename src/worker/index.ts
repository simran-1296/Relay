if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set')
}

// TODO: worker doesn't actually do anything yet, needs to poll and claim runs
console.log('worker started')
