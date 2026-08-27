// Signature verification against the raw body.
//
// - Last test earns the rule. Same data, different bytes, so re-serialising before the
//   check would reject valid requests and accepting it would protect nothing

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'

import { verifyWebhookSignature } from '#/github/webhook.ts'

const SECRET = 'a-test-secret'
const BODY = '{"action":"closed","pull_request":{"number":41,"merged":true}}'

function sign(body: string, secret = SECRET): string {
  return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')
}

test('a body signed with the shared secret is accepted', () => {
  assert.equal(verifyWebhookSignature(BODY, sign(BODY), SECRET), true)
})

test('a body signed with a different secret is refused', () => {
  assert.equal(
    verifyWebhookSignature(BODY, sign(BODY, 'not-the-secret'), SECRET),
    false,
  )
})

test('a body changed after signing is refused', () => {
  const tampered = BODY.replace('"merged":true', '"merged":false')
  assert.equal(verifyWebhookSignature(tampered, sign(BODY), SECRET), false)
})

test('a missing or malformed header is refused instead of throwing', () => {
  const valid = sign(BODY)
  assert.equal(verifyWebhookSignature(BODY, null, SECRET), false)
  assert.equal(verifyWebhookSignature(BODY, '', SECRET), false)
  assert.equal(verifyWebhookSignature(BODY, valid.slice(7), SECRET), false)
  assert.equal(
    verifyWebhookSignature(BODY, 'sha1=' + 'a'.repeat(40), SECRET),
    false,
  )
  assert.equal(verifyWebhookSignature(BODY, 'sha256=short', SECRET), false)
})

test('the same JSON with different bytes is refused, which is why the raw body is signed', () => {
  const reserialised = JSON.stringify(JSON.parse(BODY), null, 2)

  assert.deepEqual(JSON.parse(reserialised), JSON.parse(BODY))
  assert.notEqual(reserialised, BODY)
  assert.equal(verifyWebhookSignature(reserialised, sign(BODY), SECRET), false)
})
