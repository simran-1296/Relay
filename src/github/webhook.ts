// Signature verification for inbound GitHub webhooks. The receiver route is not built yet...
// this is verification only.

import { createHmac, timingSafeEqual } from 'node:crypto'

const PREFIX = 'sha256='

// Takes the raw body, never a parsed object. Parsing normalizes key order and whitespace,
// so re-serializing produces different bytes, and a signature that will not match.
export function verifyWebhookSignature(
  rawBody: string,
  header: string | null,
  secret: string,
): boolean {
  if (!header?.startsWith(PREFIX)) return false

  const expected = Buffer.from(
    PREFIX + createHmac('sha256', secret).update(rawBody).digest('hex'),
  )
  const received = Buffer.from(header)

  // timingSafeEqual throws on a length mismatch, and the length is public anyway
  if (expected.length !== received.length) return false
  return timingSafeEqual(expected, received)
}
