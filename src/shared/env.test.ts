import { test } from 'node:test'
import assert from 'node:assert/strict'

test('DATABASE_URL is loaded from .env', () => {
  assert.ok(process.env.DATABASE_URL?.startsWith('postgres://'))
})
