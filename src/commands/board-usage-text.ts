// `seeyourai board usage <id>`: what one card cost in LLM use, as text and as JSON (same shapes as board summary's pair).
// Every dollar figure is the equivalent API cost at list prices (the Usage page says the same); "n/a" is no data, never $0.

import type { CardUsage } from '../lib/bot/board-usage.ts'
import type { RebuildResult } from '../lib/bot/board-usage-turns.ts'
import { OUTLIER_MIN_CARDS, OUTLIER_MIN_USD, type UsageReport } from '../lib/bot/board-usage-report.ts'
import { whereLabel } from '../lib/bot/usage-where.ts'
import { money, unattributedSplit, usageLabel } from '../ui/format.ts'

const dollars = (n: number | null): string => (n === null ? 'n/a' : money(n))

/** What `board usage --rebuild-turns` prints: the agent's turn lines before and after. */
export function rebuildText(r: RebuildResult): string {
  const side = (t: RebuildResult['before']) => `unattributed ${dollars(t.unattributedUsd)}; top cards ${t.topCards.length ? t.topCards.map(c => `${c.card} ${dollars(c.costUsd)}`).join(', ') : 'none'}`
  return [`Rebuilt the turn lines of ${r.agent}: ${r.removed} replaced by ${r.written}.`, `  before: ${side(r.before)}`, `  after:  ${side(r.after)}`].join('\n')
}

/** "session on demo-host $1.20 · clone i-3f9a on demo-host $0.40 · job on demo-linux $2.10": the places that worked on a card. */
export const placesLine = (places: readonly { label: string; costUsd: number | null; subagentUsd?: number }[]): string => places.map(p => `${p.label} ${dollars(p.costUsd)}${p.subagentUsd ? ` (sub-agents ${dollars(p.subagentUsd)})` : ''}`).join(' · ')

export function usageText(id: string, u: CardUsage | null): string {
  if (!u) return `${id}: no LLM usage recorded.`
  const t = u.tokens
  const kinds = (['job', 'turns'] as const).filter(k => u.byKind[k].slices).map(k => `${k === 'job' ? 'jobs' : 'own turns'}: ${u.byKind[k].slices} (${dollars(u.byKind[k].costUsd)})`)
  return [
    `${id}: ${usageLabel({ costUsd: u.costUsd, tokens: u.totalTokens })}`,
    `  ${kinds.join(', ')}`,
    ...(u.places.length ? [`  where: ${placesLine(u.places)}`] : []),
    ...(u.sessions.length ? [`  sessions: ${u.sessions.map(x => `${x.id} ${dollars(x.costUsd)}`).join(' · ')}`] : []),
    `  tokens: ${t.input} input, ${t.output} output, ${t.cacheRead} cache read, ${t.cacheWrite} cache write`,
    '  (cost is the equivalent API price at list prices)',
  ].join('\n')
}

export function usageJson(id: string, u: CardUsage | null): unknown {
  return u ? { id, ...u, card: undefined } : { id, slices: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, totalTokens: 0, costUsd: null, byKind: { job: { slices: 0, costUsd: null }, turns: { slices: 0, costUsd: null } }, places: [], sessions: [] }
}

/** The grouped report as text: one line per group, then the outliers (only those, with `onlyOutliers`). */
export function reportText(r: UsageReport, onlyOutliers = false): string {
  if (r.by === 'where') return whereText(r)
  if (r.by === 'session') return sessionText(r)
  if (r.by === 'kind') return kindText(r)
  const out: string[] = []
  const span = r.since ? ` over the last ${r.since}` : ''
  if (!onlyOutliers) {
    out.push(`LLM usage by ${r.by}${span} (equivalent API cost at list prices):`)
    if (!r.groups.length) out.push('  no costed cards yet.')
    for (const g of r.groups) out.push(`  ${g.key}: ${g.cards} card${g.cards === 1 ? '' : 's'}, mean ${money(g.meanUsd)}, median ${money(g.medianUsd)}, p90 ${money(g.p90Usd)}, total ${money(g.totalUsd)}`)
    const agents = Object.entries(r.unattributed.byAgent).map(([a, c]) => `${a} ${money(c)}`)
    const u = r.unattributed
    if (u.costUsd > 0) out.push(`  not on any card: ${money(u.costUsd)}${agents.length ? ` (${agents.join(', ')})` : ''}`)
    const split = unattributedSplit(u)
    if (split) out.push(`    by kind: ${split}`)
  }
  out.push(r.outliers.length ? `Outliers (above p90 of their label, groups of ${OUTLIER_MIN_CARDS}+ cards, over ${money(OUTLIER_MIN_USD)}):` : `No outliers (a label needs ${OUTLIER_MIN_CARDS}+ costed cards, and a card over ${money(OUTLIER_MIN_USD)} above its p90).`)
  for (const o of r.outliers) out.push(`  ${o.id}: ${money(o.costUsd)}${o.xMedian === null ? '' : ` (${o.xMedian}x the median)`}, ${o.label}, ${o.agent}`)
  return out.join('\n')
}

/** `--by kind`: each kind of work with its cost and share, split by who spent it. Unlabeled and no-card are rows of their own. */
export function kindText(r: UsageReport): string {
  const out = [`LLM usage by kind of work${r.since ? ` over the last ${r.since}` : ''} (equivalent API cost at list prices):`]
  if (!r.kinds.length) out.push('  nothing recorded yet.')
  for (const k of r.kinds) {
    const parts = ([['main session', k.split.main], ['sub-agents', k.split.subagents], ['clones', k.split.clones], ['jobs', k.split.jobs]] as const).filter(([, v]) => v > 0).map(([n, v]) => `${n} ${money(v)}`)
    out.push(`  ${k.label}: ${money(k.costUsd)} (${Math.round(k.share * 100)}%)${parts.length ? ` · ${parts.join(' · ')}` : ''}`)
  }
  return out.join('\n')
}

/** `--by where`: each agent's total, then its session, clones and workers, dearest first. */
export function whereText(r: UsageReport): string {
  const out = [`LLM usage by where it ran${r.since ? ` over the last ${r.since}` : ''} (equivalent API cost at list prices):`]
  if (!r.agents.length) out.push('  nothing recorded yet.')
  for (const a of r.agents) {
    out.push(`  ${a.agent}: ${dollars(a.costUsd)} · ${a.totalTokens.toLocaleString('en-US')} tokens`)
    for (const p of a.places) out.push(`    ${p.label}: ${dollars(p.costUsd)} · ${(p.tokens.input + p.tokens.output + p.tokens.cacheRead + p.tokens.cacheWrite).toLocaleString('en-US')} tokens${p.subagentUsd ? ` · incl. sub-agents ${dollars(p.subagentUsd)}` : ''}`)
  }
  return out.join('\n')
}

/** `--by session`: one block per session, dearest first, with the cards it worked on and what was on no single card. */
export function sessionText(r: UsageReport): string {
  const out = [`LLM usage by session${r.since ? ` over the last ${r.since}` : ''} (equivalent API cost at list prices):`]
  if (!r.sessions.length) out.push('  nothing recorded yet.')
  const day = (s: string | null) => (s ? s.slice(0, 16).replace('T', ' ') : '?')
  for (const s of r.sessions) {
    out.push(`  ${s.agent} · ${s.id} · ${whereLabel(s.where)}: ${dollars(s.costUsd)} · ${s.totalTokens.toLocaleString('en-US')} tokens · ${dollars(s.costPerDayUsd)}/day${s.subagentUsd ? ` · incl. sub-agents ${dollars(s.subagentUsd)}` : ''}`)
    out.push(`    ${day(s.started)} to ${day(s.lastActive)} UTC, ${s.slices} slice${s.slices === 1 ? '' : 's'}`)
    for (const c of s.cards) out.push(`    ${c.card}: ${dollars(c.costUsd)} (${Math.round(c.share * 100)}%)`)
    if (s.offCardUsd > 0) out.push(`    not on one card: ${dollars(s.offCardUsd)}`)
  }
  return out.join('\n')
}
