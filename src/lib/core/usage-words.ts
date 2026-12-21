// How a cost and the tokens behind it are said: the dashboard and `board usage` use the same words.

export const money = (n: number): string =>
  n >= 100 ? '$' + n.toFixed(0) : n >= 1 ? '$' + n.toFixed(2) : '$' + n.toFixed(3)

export const compact = (n: number): string =>
  n >= 1e9 ? (n / 1e9).toFixed(1) + 'B'
    : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M'
      : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K'
        : String(n)

/** What a card cost, as the chip and `board usage` say it: "$0.42 · 38k tok"; "n/a" when only the tokens are known. */
export const usageLabel = (u: { costUsd: number | null; tokens: number }): string =>
  `${u.costUsd === null ? 'n/a' : u.costUsd > 0 && u.costUsd < 0.01 ? '<$0.01' : money(u.costUsd).replace(/^(\$\d+\.\d\d)0$/, '$1')} · ${u.tokens >= 1e4 && u.tokens < 1e6 ? Math.round(u.tokens / 1e3) + 'k' : compact(u.tokens)} tok`

/** "chat $1.20, schedule $0.40, mail n/a (12,000 tokens)": the spend on no card by what started it; a source with tokens and no cost reads n/a, never $0. Empty when nothing was spent. */
export function unattributedSplit(u: { bySource?: Record<string, number>; tokensBySource?: Record<string, number> }): string {
  const by = u.bySource ?? {}
  const tok = u.tokensBySource ?? {}
  const order = ['chat', 'schedule', 'mail', 'clone', 'subagent', 'other']
  const names = order.filter(k => tok[k] !== undefined)
  return names.map(k => { const n = k === 'subagent' ? 'sub-agents' : k; return (by[k] !== undefined ? `${n} ${money(by[k]!)}` : `${n} n/a (${tok[k]!.toLocaleString('en-US')} tokens)`) }).join(', ')
}
