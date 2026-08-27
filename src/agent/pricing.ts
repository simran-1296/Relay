// Token prices and all the maths behind agent_run.cost_estimate (us dollars
// per million tokens) checked anthropic's published costs

export interface Rates {
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
}

// Cache writes are more than input rate and cache reads are much lesser so
// a run cost is not really token total, we need to see which is which.
const RATES: Record<string, Rates> = {
  'claude-sonnet-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 },
}

function family(model: string): string {
  return model.replace(/-\d{8}$/, '')
}

// Making sure a model with no rate would otherwise not put a 0 in evaluation
export function ratesFor(model: string): Rates {
  const rates = RATES[family(model)]
  if (!rates) throw new Error(`no token rates for model ${model}`)
  return rates
}

export interface BillingUsage {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

// Takes the summed up usage of a run's turns, not from the run row
export function costOf(rates: Rates, usage: BillingUsage): number {
  const dollars =
    (usage.input_tokens * rates.input +
      usage.output_tokens * rates.output +
      usage.cache_read_input_tokens * rates.cacheRead +
      usage.cache_creation_input_tokens * rates.cacheWrite) /
    1_000_000

  return Math.round(dollars * 10_000) / 10_000
}
