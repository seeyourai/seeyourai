// Equivalent-API prices for Claude models, for everything that reads a cost out of a transcript.

// Per-model USD price per MILLION tokens. cacheWrite5m = input × 1.25,
// cacheWrite1h = input × 2, cacheRead = input × 0.1 (Anthropic cache economics).
export interface Price {
  input: number
  output: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
}
const price = (input: number, output: number): Price => ({
  input,
  output,
  cacheWrite5m: input * 1.25,
  cacheWrite1h: input * 2,
  cacheRead: input * 0.1,
})
const PRICING: Record<string, Price> = {
  'claude-fable-5': price(10, 50),
  'claude-mythos-5': price(10, 50),
  'claude-opus-5': price(5, 25),
  'claude-opus-4-8': price(5, 25),
  'claude-opus-4-7': price(5, 25),
  'claude-opus-4-6': price(5, 25),
  'claude-sonnet-4-6': price(3, 15),
  'claude-haiku-4-5': price(1, 5),
}
// Sonnet 5 launched with intro pricing ($2/$10 per MTok) through 2026-08-31; it
// reverts to $3/$15 on 2026-09-01. We price each message by its own timestamp so
// historical rows stay correct after the intro window closes.
const SONNET_INTRO_END = Date.UTC(2026, 8, 1) // 2026-09-01T00:00Z (exclusive)
const sonnetPrice = (when?: Date): Price =>
  !when || when.getTime() < SONNET_INTRO_END ? price(2, 10) : price(3, 15)

function priceFor(model: string, when?: Date): Price | null {
  if (model === 'claude-sonnet-5') return sonnetPrice(when)
  if (PRICING[model]) return PRICING[model]!
  if (model.includes('fable') || model.includes('mythos')) return price(10, 50)
  if (model.includes('opus')) return price(5, 25)
  if (model.includes('sonnet')) return sonnetPrice(when)
  if (model.includes('haiku')) return price(1, 5)
  return null // unknown/non-Anthropic model (e.g. a local model) → not priced
}

export interface CostBreakdown {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}
export const zeroBreak = (): CostBreakdown => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
export const breakTotal = (b: CostBreakdown): number => b.input + b.output + b.cacheRead + b.cacheWrite

// Split a single assistant message's equivalent API cost into billing categories.
// `when` (message timestamp) selects the right time-boxed rate (Sonnet intro).
export function costParts(
  model: string,
  u: Record<string, number>,
  cc: Record<string, number> | undefined,
  when: Date | undefined,
): { parts: CostBreakdown; priced: boolean } {
  const p = priceFor(model, when)
  if (!p) return { parts: zeroBreak(), priced: false }
  const w5 = cc?.ephemeral_5m_input_tokens
  const w1 = cc?.ephemeral_1h_input_tokens
  const cacheWrite =
    w5 !== undefined || w1 !== undefined
      ? ((w5 ?? 0) * p.cacheWrite5m + (w1 ?? 0) * p.cacheWrite1h) / 1e6
      : ((u.cache_creation_input_tokens ?? 0) * p.cacheWrite5m) / 1e6
  return {
    priced: true,
    parts: {
      input: ((u.input_tokens ?? 0) * p.input) / 1e6,
      output: ((u.output_tokens ?? 0) * p.output) / 1e6,
      cacheRead: ((u.cache_read_input_tokens ?? 0) * p.cacheRead) / 1e6,
      cacheWrite,
    },
  }
}

// One number: the equivalent API cost of a single assistant message, USD.
export function messageCostUsd(model: string, usage: Record<string, number>, when: Date | undefined): number {
  const { parts } = costParts(model, usage, (usage as { cache_creation?: Record<string, number> }).cache_creation, when)
  return breakTotal(parts)
}
