// The one figure in the coding sheet that is money.
//
// - Unknown model throws, a confident 0.0000 is worse
// - Cache reads asserted by direction, swapped rates still look plausible
// - numeric(10,4), so rounding lives here not in the database

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { costOf, ratesFor } from '#/agent/pricing.ts'

const NOTHING = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
}

test('a dated snapshot is priced as its family', () => {
  assert.deepEqual(
    ratesFor('claude-haiku-4-5-20251001'),
    ratesFor('claude-haiku-4-5'),
  )
})

test('a model with no published rate throws instead of costing nothing', () => {
  assert.throws(() => ratesFor('claude-something-6'), /no token rates/)
})

test('a million input tokens costs the input rate', () => {
  const rates = ratesFor('claude-sonnet-5')
  assert.equal(costOf(rates, { ...NOTHING, input_tokens: 1_000_000 }), 2)
  assert.equal(costOf(rates, { ...NOTHING, output_tokens: 1_000_000 }), 10)
})

test('a cache read costs a tenth of a fresh input token, and a write more than one', () => {
  const rates = ratesFor('claude-sonnet-5')
  const million = 1_000_000

  const fresh = costOf(rates, { ...NOTHING, input_tokens: million })
  const read = costOf(rates, { ...NOTHING, cache_read_input_tokens: million })
  const written = costOf(rates, {
    ...NOTHING,
    cache_creation_input_tokens: million,
  })

  assert.equal(read, fresh / 10)
  assert.ok(written > fresh)
})

test('Haiku costs half what Sonnet does for the same tokens', () => {
  const usage = { ...NOTHING, input_tokens: 500_000, output_tokens: 100_000 }
  assert.equal(
    costOf(ratesFor('claude-haiku-4-5'), usage),
    costOf(ratesFor('claude-sonnet-5'), usage) / 2,
  )
})

test('the figure is rounded to what the column can hold', () => {
  const cost = costOf(ratesFor('claude-sonnet-5'), {
    ...NOTHING,
    input_tokens: 1,
  })
  assert.equal(cost, 0)

  const visible = costOf(ratesFor('claude-sonnet-5'), {
    ...NOTHING,
    input_tokens: 100,
  })
  assert.equal(visible, 0.0002)
})
