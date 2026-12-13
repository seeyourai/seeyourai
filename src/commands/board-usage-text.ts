// `seeyourai board usage <id>`: what one card cost in LLM use, as text and as JSON (same shapes as board summary's pair).
// Every dollar figure is the equivalent API cost at list prices (the Usage page says the same); "n/a" is no data, never $0.

import type { CardUsage } from '../lib/bot/board-usage.ts'
import { money, usageLabel } from '../ui/format.ts'

const dollars = (n: number | null): string => (n === null ? 'n/a' : money(n))

export function usageText(id: string, u: CardUsage | null): string {
  if (!u) return `${id}: no LLM usage recorded.`
  const t = u.tokens
  const kinds = (['job', 'turns'] as const).filter(k => u.byKind[k].slices).map(k => `${k === 'job' ? 'jobs' : 'own turns'}: ${u.byKind[k].slices} (${dollars(u.byKind[k].costUsd)})`)
  return [
    `${id}: ${usageLabel({ costUsd: u.costUsd, tokens: u.totalTokens })}`,
    `  ${kinds.join(', ')}`,
    `  tokens: ${t.input} input, ${t.output} output, ${t.cacheRead} cache read, ${t.cacheWrite} cache write`,
    '  (cost is the equivalent API price at list prices)',
  ].join('\n')
}

export function usageJson(id: string, u: CardUsage | null): unknown {
  return u ? { id, ...u, card: undefined } : { id, slices: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, totalTokens: 0, costUsd: null, byKind: { job: { slices: 0, costUsd: null }, turns: { slices: 0, costUsd: null } } }
}
