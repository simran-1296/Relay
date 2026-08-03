// Proves the runner and the env file work, so a later failure means the code is wrong.

import { test } from 'node:test'
import assert from 'node:assert/strict'

test('DATABASE_URL is loaded from .env', () => {
  assert.ok(process.env.DATABASE_URL?.startsWith('postgres://'))
})
