// "The last N hours": what was done, in which categories, and what each cost. Pure: items in, report out
// (the reading of transcripts, boards and ledgers is plan/usage-window-run.ts).
//
// An item is one turn of an agent's session (cost of its messages, sub-agents included), or one ledger line of a job
// or clone that ran elsewhere. Every row carries its cost and its share of the window.
//
// A turn that touched several cards is split evenly across them, and that is a guess, not a measurement: a card's
// row keeps the part from turns it had alone (`exactUsd`) apart from the part shared with others (`sharedUsd`), and
// says how many cards the widest share was with (`sharedWith`).

import type { TriggerKind } from '../lib/claude/trigger-kind.ts'

export type ItemKind = TriggerKind | 'worker'
export interface WindowItem {
  agent: string
  /** Session id, or a clone's / job's id for a worker item. */
  session: string
  /** Where it ran: a session or clone on a computer, or a job on a worker's computer. */
  where: { kind: 'session' | 'clone' | 'job'; host: string }
  kind: ItemKind
  label: string
  cards: string[]
  usd: number
  /** The cost is a list-price equivalent (shown ≈). */
  approx?: boolean
}
export interface CardInfo { title: string; labels: string[]; status: string; updated?: string }

export const KIND_NAMES: Record<ItemKind, string> = {
  chat: 'Chat with you', job: 'Job reviews', schedule: 'Schedules', 'agent-mail': "Other agents' mail", telegram: 'Telegram',
  terminal: 'Terminal', system: 'Compaction', other: 'Other', worker: 'Jobs and clones',
}
const ORDER: ItemKind[] = ['chat', 'job', 'schedule', 'agent-mail', 'telegram', 'terminal', 'worker', 'system', 'other']

export interface WindowRow { key: string; label: string; usd: number; pct: number; turns: number }
export interface TriggerRow extends WindowRow { kind: ItemKind; /** By name within the kind: each schedule, thread or sender. */ items: WindowRow[] }
export interface CardRow {
  card: string; title: string; labels: string[]; done: boolean
  usd: number
  /** Cost of turns that touched this card only. */
  exactUsd: number
  /** This card's even share of turns that touched several: an estimate. */
  sharedUsd: number
  /** The most cards any of those turns touched (0 when none was shared). */
  sharedWith: number
  pct: number; turns: number
  approxUsd: number
}
export interface WhereRow { agent: string; kind: 'session' | 'clone' | 'job'; id: string; host: string; usd: number; approxUsd: number; pct: number; turns: number }
export interface WindowReport {
  from: string; to: string; hours: number
  totalUsd: number
  /** Part of the total that is a list-price equivalent (≈). */
  approxUsd: number
  byTrigger: TriggerRow[]
  byCard: CardRow[]
  /** Spend on no card. */
  noCard: WindowRow
  byWhere: WhereRow[]
}

const round = (n: number): number => Math.round(n * 1e6) / 1e6
const pctOf = (n: number, total: number): number => (total > 0 ? Math.round((n / total) * 1000) / 10 : 0)

/** "24h", "90m", "7d" as hours; throws on anything else. */
export function windowHours(s: string): number {
  const m = /^(\d+(?:\.\d+)?)([mhdw])$/.exec(s.trim())
  if (!m || !+m[1]!) throw new Error(`--since wants a number and a unit, like 24h or 7d (got '${s}')`)
  return +m[1]! * { m: 1 / 60, h: 1, d: 24, w: 168 }[m[2] as 'm' | 'h' | 'd' | 'w']
}

export function buildWindowReport(items: readonly WindowItem[], cards: ReadonlyMap<string, CardInfo>, o: { from: number; to: number }): WindowReport {
  const live = items.filter(i => i.usd > 0)
  const total = live.reduce((n, i) => n + i.usd, 0)
  const approx = live.reduce((n, i) => n + (i.approx ? i.usd : 0), 0)

  const kinds = new Map<ItemKind, { usd: number; turns: number; by: Map<string, { usd: number; turns: number }> }>()
  for (const i of live) {
    const k = kinds.get(i.kind) ?? { usd: 0, turns: 0, by: new Map() }
    k.usd += i.usd
    k.turns++
    const name = i.label || KIND_NAMES[i.kind].toLowerCase()
    const b = k.by.get(name) ?? { usd: 0, turns: 0 }
    b.usd += i.usd
    b.turns++
    k.by.set(name, b)
    kinds.set(i.kind, k)
  }
  const byTrigger: TriggerRow[] = ORDER.filter(k => kinds.has(k)).map(kind => {
    const k = kinds.get(kind)!
    const items = [...k.by].map(([key, v]) => ({ key, label: key, usd: round(v.usd), pct: pctOf(v.usd, total), turns: v.turns })).sort((a, b) => b.usd - a.usd || a.key.localeCompare(b.key))
    return { kind, key: kind, label: KIND_NAMES[kind], usd: round(k.usd), pct: pctOf(k.usd, total), turns: k.turns, items }
  }).sort((a, b) => b.usd - a.usd)

  const byCardMap = new Map<string, CardRow>()
  const none = { usd: 0, turns: 0 }
  for (const i of live) {
    const ids = [...new Set(i.cards.map(c => c.toUpperCase()))]
    if (!ids.length) { none.usd += i.usd; none.turns++; continue }
    const share = i.usd / ids.length
    for (const id of ids) {
      const info = cards.get(id)
      const r = byCardMap.get(id) ?? { card: id, title: info?.title ?? '', labels: info?.labels ?? [], done: false, usd: 0, exactUsd: 0, sharedUsd: 0, sharedWith: 0, pct: 0, turns: 0, approxUsd: 0 }
      r.usd += share
      if (ids.length === 1) r.exactUsd += share
      else { r.sharedUsd += share; r.sharedWith = Math.max(r.sharedWith, ids.length) }
      if (i.approx) r.approxUsd += share
      r.turns++
      byCardMap.set(id, r)
    }
  }
  const byCard = [...byCardMap.values()].map(r => {
    const info = cards.get(r.card)
    const updated = info?.updated ? Date.parse(info.updated) : NaN
    return { ...r, done: /^done$/i.test(info?.status ?? '') && updated >= o.from && updated <= o.to, usd: round(r.usd), exactUsd: round(r.exactUsd), sharedUsd: round(r.sharedUsd), approxUsd: round(r.approxUsd), pct: pctOf(r.usd, total) }
  }).sort((a, b) => b.usd - a.usd || a.card.localeCompare(b.card))

  const wh = new Map<string, WhereRow>()
  for (const i of live) {
    const key = `${i.agent}\u0000${i.where.kind}\u0000${i.session}\u0000${i.where.host}`
    const r = wh.get(key) ?? { agent: i.agent, kind: i.where.kind, id: i.session, host: i.where.host, usd: 0, approxUsd: 0, pct: 0, turns: 0 }
    r.usd += i.usd
    if (i.approx) r.approxUsd += i.usd
    r.turns++
    wh.set(key, r)
  }
  const byWhere = [...wh.values()].map(r => ({ ...r, usd: round(r.usd), approxUsd: round(r.approxUsd), pct: pctOf(r.usd, total) })).sort((a, b) => b.usd - a.usd || a.id.localeCompare(b.id))

  return {
    from: new Date(o.from).toISOString(), to: new Date(o.to).toISOString(), hours: round((o.to - o.from) / 3_600_000),
    totalUsd: round(total), approxUsd: round(approx), byTrigger, byCard,
    noCard: { key: 'no card', label: 'no card', usd: round(none.usd), pct: pctOf(none.usd, total), turns: none.turns },
    byWhere,
  }
}

const money = (n: number, approx = false): string => `${approx ? '≈ ' : ''}$${n.toFixed(2)}`

export type WindowBy = 'trigger' | 'card' | 'where'
export const WINDOW_BYS: readonly WindowBy[] = ['trigger', 'card', 'where']

/** The plain-text report for the terminal. */
export function formatWindowText(r: WindowReport, by: WindowBy = 'trigger'): string {
  const out = [`Last ${r.hours}h: ${money(r.totalUsd)} at API list prices${r.approxUsd > 0 ? ` (of which ≈ ${money(r.approxUsd)} list-price equivalent)` : ''}`, '']
  if (by === 'trigger') {
    for (const t of r.byTrigger) {
      out.push(`${t.label.padEnd(22)} ${money(t.usd).padStart(10)} ${`${t.pct}%`.padStart(6)}  ${t.turns} turns`)
      if (t.items.length > 1 || (t.items[0] && t.items[0].key !== t.label.toLowerCase())) {
        for (const i of t.items.slice(0, 10)) out.push(`  ${i.label.padEnd(20)} ${money(i.usd).padStart(10)} ${`${i.pct}%`.padStart(6)}  ${i.turns} turns`)
      }
    }
  } else if (by === 'card') {
    for (const c of r.byCard) {
      const shared = c.sharedWith ? ` (incl. ${money(c.sharedUsd)} shared with ${c.sharedWith - 1} other card${c.sharedWith === 2 ? '' : 's'}, an even split)` : ''
      out.push(`${c.card.padEnd(10)} ${money(c.usd, c.approxUsd > 0).padStart(10)} ${`${c.pct}%`.padStart(6)}  ${c.done ? '[done] ' : ''}${c.title}${c.labels.length ? ` {${c.labels.join(', ')}}` : ''}${shared}`)
    }
    out.push(`${'no card'.padEnd(10)} ${money(r.noCard.usd).padStart(10)} ${`${r.noCard.pct}%`.padStart(6)}  ${r.noCard.turns} turns`)
  } else {
    for (const w of r.byWhere) out.push(`${w.agent.padEnd(14)} ${`${w.kind} ${w.id.slice(0, 12)}`.padEnd(24)} ${(w.host || 'an unrecorded computer').padEnd(16)} ${money(w.usd, w.approxUsd > 0).padStart(10)} ${`${w.pct}%`.padStart(6)}`)
  }
  return out.join('\n')
}
