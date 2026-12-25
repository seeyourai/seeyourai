// Averages and outliers over the usage ledger (design: docs/USING.md#usage-per-card).
// `buildReport` is pure: ledger lines in, the JSON shape of GET /api/board/usage and `board usage` out.
// `gatherReport` reads the boards, brings each agent's turn slices up to date, and calls it.

import { loadBoard } from './store.ts'
import { canonicalId } from '../lib/core/board-model.ts'
import { boardDir } from './spaces.ts'
import { mayUse } from './access.ts'
import { cardUsage, placesOf, withJobRecords, sessionIdOf, readUsageLines, type CardUsage, type PlaceUsage, type UsageLine, type UsageTokens } from './usage.ts'
import { KIND_LABELS, kindOfLabels, WORK_KINDS } from '../lib/bot/work-kind.ts'
import { type UsageWhere, whereLabel, whereOf } from '../plan/cost.ts'
import { recordTurnUsage, type RecordTurnsOpts } from './usage-turns.ts'
import type { BotDirRef } from './spaces.ts'
import type { Job } from '../workers/index.ts'

export type UsageBy = 'agent' | 'label' | 'kind' | 'model' | 'where' | 'session'
export const USAGE_BYS: readonly UsageBy[] = ['agent', 'label', 'kind', 'model', 'where', 'session']
/** An outlier needs a group of at least this many costed cards ... */
export const OUTLIER_MIN_CARDS = 10
/** ... and a cost over this many dollars. */
export const OUTLIER_MIN_USD = 0.5
export const UNLABELED = 'unlabeled'

export interface UsageGroup { key: string; cards: number; meanUsd: number; medianUsd: number; p90Usd: number; totalUsd: number; tokens: UsageTokens }
export interface UsageOutlier { id: string; agent: string; label: string; costUsd: number; xMedian: number | null }
/** One agent's spend by where it ran: its own session, each clone, each worker or this computer that ran jobs for it. Exact totals: every line counts, on a card or not. */
export interface AgentPlaces { agent: string; costUsd: number | null; totalTokens: number; tokens: UsageTokens; places: PlaceUsage[] }
/** One card a session worked on, with its cost and share of the session's total. */
export interface SessionCard { card: string; costUsd: number; share: number }
/** One session: an agent's own (by session id), a clone (`i-…`) or a job (`j-…`). `subagentUsd` is already inside `costUsd`. */
export interface SessionUsage {
  id: string; agent: string; where: UsageWhere; label: string
  /** ISO time of the first and the last slice. */
  started: string | null; lastActive: string | null
  slices: number; costUsd: number | null; tokens: UsageTokens; totalTokens: number
  /** Cost over the days from first to last slice, at least one day; null with no cost. */
  costPerDayUsd: number | null
  subagentUsd: number
  /** Part of `costUsd` that is a list-price equivalent (shown ≈): the runner reported no cost. 0 when none. */
  approxUsd: number
  cards: SessionCard[]
  /** Cost on no single card: shown plainly as "not on one card". */
  offCardUsd: number
}
/** Who spent it, inside one kind of work. */
export interface KindSplit { main: number; subagents: number; clones: number; jobs: number }
/** One kind of work (or `unlabeled`: on a card with no kind; `no-card`: on no card and no kind), with what it cost. */
export interface KindUsage { kind: string; label: string; costUsd: number; share: number; lines: number; split: KindSplit }
export const NO_CARD = 'no-card'
export interface UsageReport {
  since: string | null
  by: UsageBy
  /** Spend on no card. `bySource` splits it by what the turn was for (chat, schedule, mail, clone; `other` for lines kept before the source was); a source whose lines have no cost is left out of `bySource` but counted in `tokensBySource`. */
  unattributed: { costUsd: number; tokens: UsageTokens; byAgent: Record<string, number>; bySource: Record<string, number>; tokensBySource: Record<string, number> }
  groups: UsageGroup[]
  outliers: UsageOutlier[]
  /** With `by: 'where'`: one entry per agent, dearest first (empty otherwise). */
  agents: AgentPlaces[]
  /** With `by: 'session'`: one entry per session, dearest first (empty otherwise). */
  sessions: SessionUsage[]
  /** With `by: 'kind'`: one row per kind of work with its cost, share and who spent it, the kinds in their fixed order then unlabeled and no-card (empty otherwise). Every costed line counts exactly once. */
  kinds: KindUsage[]
}

/** The p-th percentile (0..1) of numbers, by linear interpolation between the closest ranks. */
export function percentile(xs: readonly number[], p: number): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const at = (s.length - 1) * Math.min(1, Math.max(0, p))
  const lo = Math.floor(at)
  return s[lo]! + (s[Math.min(lo + 1, s.length - 1)]! - s[lo]!) * (at - lo)
}

/** "7d", "24h", "90m", "2w" as milliseconds; throws on anything else. */
export function sinceMs(s: string): number {
  const m = /^(\d+)([mhdw])$/.exec(s.trim())
  if (!m || !+m[1]!) throw new Error(`--since wants a number and a unit, like 24h or 7d (got '${s}')`)
  return +m[1]! * { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[m[2] as 'm' | 'h' | 'd' | 'w']
}

const zero = (): UsageTokens => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
const round = (n: number): number => Math.round(n * 1e6) / 1e6
interface Row { key: string; costUsd: number; tokens: UsageTokens }

/** Lines summed per `keyOf`; a row with no cost on any line is left out (no data is not $0). */
function rows(lines: readonly UsageLine[], keyOf: (l: UsageLine) => string): Row[] {
  const by = new Map<string, { cost: number | null; tokens: UsageTokens }>()
  for (const l of lines) {
    const k = keyOf(l)
    const r = by.get(k) ?? { cost: null, tokens: zero() }
    if (l.costUsd !== null) r.cost = (r.cost ?? 0) + l.costUsd
    for (const t of Object.keys(r.tokens) as (keyof UsageTokens)[]) r.tokens[t] += l.tokens[t]
    by.set(k, r)
  }
  return [...by].flatMap(([key, r]) => (r.cost === null ? [] : [{ key, costUsd: r.cost, tokens: r.tokens }]))
}

function groupOf(key: string, rs: readonly { costUsd: number; tokens: UsageTokens }[]): UsageGroup {
  const costs = rs.map(r => r.costUsd)
  const total = costs.reduce((a, b) => a + b, 0)
  const tokens = zero()
  for (const r of rs) for (const t of Object.keys(tokens) as (keyof UsageTokens)[]) tokens[t] += r.tokens[t]
  return { key, cards: rs.length, meanUsd: round(total / rs.length), medianUsd: round(percentile(costs, 0.5)), p90Usd: round(percentile(costs, 0.9)), totalUsd: round(total), tokens }
}

/** Every line (on a card or not) grouped by agent, then by place. */
export function agentPlaces(lines: readonly UsageLine[], host?: string): AgentPlaces[] {
  const by = new Map<string, UsageLine[]>()
  for (const l of lines) by.set(l.agent || 'unknown', [...(by.get(l.agent || 'unknown') ?? []), l])
  const out = [...by].map(([agent, ls]): AgentPlaces => {
    const places = placesOf(ls, host).map(p => ({ ...p, costUsd: p.costUsd === null ? null : round(p.costUsd) }))
    const cost = places.reduce<number | null>((a, p) => (p.costUsd === null ? a : (a ?? 0) + p.costUsd), null)
    const tokens = zero()
    for (const p of places) for (const t of Object.keys(tokens) as (keyof UsageTokens)[]) tokens[t] += p.tokens[t]
    return { agent, costUsd: cost === null ? null : round(cost), tokens, totalTokens: tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite, places }
  })
  return out.sort((a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || a.agent.localeCompare(b.agent))
}

const DAY_MS = 86_400_000

/** Every line grouped by session (agent + session id), dearest first, each with the cards it worked on. */
export function sessionUsages(lines: readonly UsageLine[], host?: string): SessionUsage[] {
  const by = new Map<string, UsageLine[]>()
  for (const l of lines) {
    const k = `${l.agent || 'unknown'}\u0000${sessionIdOf(l)}`
    by.set(k, [...(by.get(k) ?? []), l])
  }
  const out = [...by].map(([k, ls]): SessionUsage => {
    const [agent, id] = k.split('\u0000') as [string, string]
    const w = whereOf(ls[0]!, host)
    const tokens = zero()
    let cost: number | null = null, sub = 0, off = 0, approx = 0
    const cards = new Map<string, { card: string; cost: number }>()
    const times: number[] = []
    for (const l of ls) {
      for (const t of Object.keys(tokens) as (keyof UsageTokens)[]) tokens[t] += l.tokens[t]
      const at = Date.parse(l.at)
      if (!Number.isNaN(at)) times.push(at)
      if (l.costUsd === null) continue
      cost = (cost ?? 0) + l.costUsd
      if (l.source === 'subagent') sub += l.costUsd
      if (l.approx) approx += l.costUsd
      if (!l.card) off += l.costUsd
      else { const c = cards.get(l.card.toLowerCase()) ?? { card: l.card, cost: 0 }; c.cost += l.costUsd; cards.set(l.card.toLowerCase(), c) }
    }
    const first = times.length ? Math.min(...times) : null
    const last = times.length ? Math.max(...times) : null
    const days = first === null || last === null ? 1 : Math.max(1, (last - first) / DAY_MS)
    return {
      id, agent, where: w, label: `${id} · ${whereLabel(w)}`,
      started: first === null ? null : new Date(first).toISOString(), lastActive: last === null ? null : new Date(last).toISOString(),
      slices: ls.length, costUsd: cost === null ? null : round(cost), tokens, totalTokens: tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite,
      costPerDayUsd: cost === null ? null : round(cost / days), subagentUsd: round(sub), approxUsd: round(approx),
      cards: [...cards.values()].sort((a, b) => b.cost - a.cost || a.card.localeCompare(b.card)).map(c => ({ card: c.card, costUsd: round(c.cost), share: cost ? round(c.cost / cost) : 0 })),
      offCardUsd: round(off),
    }
  })
  return out.sort((a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || a.id.localeCompare(b.id))
}

/**
 * Every costed line counted once under one kind: the line's own (stored at the time of the work), else its card's kind,
 * else `unlabeled` (a card with no kind) or `no-card`. Never a guess. Pure.
 */
export function kindUsages(lines: readonly UsageLine[], labelsOf: (card: string) => readonly string[]): KindUsage[] {
  const by = new Map<string, { cost: number; lines: number; split: KindSplit }>()
  let total = 0
  for (const l of lines) {
    if (l.costUsd === null) continue
    const kind = l.work ?? (l.card ? kindOfLabels(labelsOf(l.card)) : null) ?? (l.card ? UNLABELED : NO_CARD)
    const r = by.get(kind) ?? { cost: 0, lines: 0, split: { main: 0, subagents: 0, clones: 0, jobs: 0 } }
    const who: keyof KindSplit = l.kind === 'job' ? (l.source === 'clone' ? 'clones' : 'jobs') : l.source === 'subagent' ? 'subagents' : l.source === 'clone' || l.where?.kind === 'clone' ? 'clones' : 'main'
    r.cost += l.costUsd
    r.lines++
    r.split[who] += l.costUsd
    total += l.costUsd
    by.set(kind, r)
  }
  const order = [...WORK_KINDS as readonly string[], UNLABELED, NO_CARD]
  return [...by].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([kind, r]) => ({
    kind, label: kind === UNLABELED ? 'Unlabeled' : kind === NO_CARD ? 'On no card' : KIND_LABELS[kind as keyof typeof KIND_LABELS], costUsd: round(r.cost), share: total ? round(r.cost / total) : 0, lines: r.lines,
    split: { main: round(r.split.main), subagents: round(r.split.subagents), clones: round(r.split.clones), jobs: round(r.split.jobs) },
  })).sort((a, b) => b.costUsd - a.costUsd || order.indexOf(a.kind) - order.indexOf(b.kind))
}

/** Pure. `labelsOf(card)` is the card's labels (none known: unlabeled); a card with several labels counts once under each. */
export function buildReport(all: readonly UsageLine[], labelsOf: (card: string) => readonly string[], o: { by?: UsageBy; since?: string; now: number; host?: string }): UsageReport {
  const by = o.by ?? 'label'
  if (!USAGE_BYS.includes(by)) throw new Error(`--by is one of ${USAGE_BYS.join(', ')} (got '${by}')`)
  const from = o.since ? o.now - sinceMs(o.since) : -Infinity
  const lines = all.filter(l => !(Date.parse(l.at) < from))
  const un = lines.filter(l => !l.card)
  const carded = lines.filter(l => l.card)

  const unattributed: UsageReport['unattributed'] = { costUsd: 0, tokens: zero(), byAgent: {}, bySource: {}, tokensBySource: {} }
  for (const l of un) {
    const src = l.source ?? 'other'
    unattributed.tokensBySource[src] = (unattributed.tokensBySource[src] ?? 0) + l.tokens.input + l.tokens.output + l.tokens.cacheRead + l.tokens.cacheWrite
    if (l.costUsd !== null) {
      unattributed.costUsd += l.costUsd
      unattributed.byAgent[l.agent] = round((unattributed.byAgent[l.agent] ?? 0) + l.costUsd)
      unattributed.bySource[src] = round((unattributed.bySource[src] ?? 0) + l.costUsd)
    }
    for (const t of Object.keys(unattributed.tokens) as (keyof UsageTokens)[]) unattributed.tokens[t] += l.tokens[t]
  }
  unattributed.costUsd = round(unattributed.costUsd)

  const display = new Map<string, string>() // lower-case id -> id as written
  for (const l of carded) display.set(l.card.toLowerCase(), l.card)
  const labelsFor = (card: string): string[] => {
    const ls = [...new Set(labelsOf(display.get(card) ?? card).map(x => x.trim()).filter(Boolean))]
    return ls.length ? ls : [UNLABELED]
  }
  const cardRows = rows(carded, l => l.card.toLowerCase())
  const labelGroups = new Map<string, Row[]>()
  for (const r of cardRows) for (const lb of labelsFor(r.key)) labelGroups.set(lb, [...(labelGroups.get(lb) ?? []), r])

  let groups: UsageGroup[]
  if (by === 'where' || by === 'session' || by === 'kind') groups = []
  else if (by === 'label') groups = [...labelGroups].map(([k, rs]) => groupOf(k, rs))
  else {
    // A card is counted once per agent (or model) that spent on it, with that agent's (or model's) share.
    const perKey = new Map<string, Row[]>()
    const keyOf = (l: UsageLine) => (by === 'agent' ? l.agent || 'unknown' : l.model ?? 'unknown')
    for (const r of rows(carded, l => `${keyOf(l)}\u0000${l.card.toLowerCase()}`)) {
      const k = r.key.split('\u0000')[0]!
      perKey.set(k, [...(perKey.get(k) ?? []), r])
    }
    groups = [...perKey].map(([k, rs]) => groupOf(k, rs))
  }
  groups.sort((a, b) => b.totalUsd - a.totalUsd || a.key.localeCompare(b.key))

  // Outliers are always against the card's label, whatever the grouping shown.
  const agentOf = new Map<string, { agent: string; cost: number }>()
  for (const r of rows(carded, l => `${l.card.toLowerCase()}\u0000${l.agent}`)) {
    const [card, agent] = r.key.split('\u0000') as [string, string]
    if (r.costUsd > (agentOf.get(card)?.cost ?? -1)) agentOf.set(card, { agent, cost: r.costUsd })
  }
  const outliers: UsageOutlier[] = []
  for (const [label, rs] of labelGroups) {
    if (rs.length < OUTLIER_MIN_CARDS) continue
    const costs = rs.map(r => r.costUsd)
    const p90 = percentile(costs, 0.9)
    const median = percentile(costs, 0.5)
    for (const r of rs) {
      if (r.costUsd > p90 && r.costUsd > OUTLIER_MIN_USD) {
        outliers.push({ id: display.get(r.key) ?? r.key, agent: agentOf.get(r.key)?.agent ?? '', label, costUsd: round(r.costUsd), xMedian: median > 0 ? Math.round((r.costUsd / median) * 10) / 10 : null })
      }
    }
  }
  outliers.sort((a, b) => b.costUsd - a.costUsd || a.id.localeCompare(b.id))
  return { since: o.since ?? null, by, unattributed, groups, outliers, agents: by === 'where' ? agentPlaces(lines, o.host) : [], sessions: by === 'session' ? sessionUsages(lines, o.host) : [], kinds: by === 'kind' ? kindUsages(lines, labelsOf) : [] }
}

export interface ReportScope {
  /** The boards to read: one ref per bot; a shared board folder is read once. */
  refs: readonly BotDirRef[]
  /** Set when an agent asks (its session): boards restricted to other agents are left out. The owner leaves it unset. */
  asAgent?: string
  /** An agent that may read every board (decided by the owner); otherwise an agent reads only its own. */
  steward?: boolean
}

/** Who may be read: the owner, every board; a steward agent, every board; any other agent, its own board (if it may use it). */
export function scopeRefs(s: ReportScope, boardAgents: (ref: BotDirRef) => readonly string[]): BotDirRef[] {
  if (!s.asAgent || s.steward) return [...s.refs]
  const me = s.asAgent.replace(/^@/, '').toLowerCase()
  return s.refs.filter(r => r.name.toLowerCase() === me && mayUse(boardAgents(r), s.asAgent!))
}

export interface GatherOpts extends ReportScope {
  by?: UsageBy
  since?: string
  now?: Date
  /** Bring each agent's turn slices up to date first (default true). */
  refresh?: boolean
  turns?: RecordTurnsOpts
  /** One card instead of the grouped report. */
  id?: string
  /** The job records (all jobs): old ledger lines take their computer from them, and a clone on a worker with no card is listed from its record. */
  jobs?: () => Promise<Job[]>
}

/** The grouped report, or one card's usage when `id` is given. Reads each distinct board folder once. */
export async function gatherReport(o: GatherOpts, boardAgents: (ref: BotDirRef) => readonly string[]): Promise<UsageReport | { id: string; usage: CardUsage | null }> {
  const now = o.now ?? new Date()
  const refs: BotDirRef[] = []
  const seen = new Set<string>()
  for (const r of scopeRefs(o, boardAgents)) {
    const d = boardDir(r.dir)
    if (!seen.has(d)) { seen.add(d); refs.push(r) }
  }
  if (o.refresh !== false) {
    // Read once for all the agents: there can be thousands of records.
    const jobs = await o.jobs?.().catch(() => undefined)
    for (const r of scopeRefs(o, boardAgents)) await recordTurnUsage(r.dir, r.name, { now, ...(jobs ? { jobs } : {}), ...o.turns }).catch(() => 0)
  }
  if (o.id) {
    for (const r of refs) {
      const b = await loadBoard(r.dir, r.name)
      const u = await cardUsage(r.dir, canonicalId(o.id, b.prefix, b.prefixAliases ?? []), b)
      if (u) return { id: o.id, usage: u }
    }
    return { id: o.id, usage: null }
  }
  const lines: UsageLine[] = []
  const labels = new Map<string, string[]>()
  for (const r of refs) {
    const b = await loadBoard(r.dir, r.name)
    const canon = (id: string) => (id ? canonicalId(id, b.prefix, b.prefixAliases ?? []) : id)
    lines.push(...(await readUsageLines(r.dir)).map(l => ({ ...l, card: canon(l.card) })))
    for (const t of b.tasks) labels.set(canon(t.id).toLowerCase(), t.labels)
  }
  let shown = lines
  if (o.jobs && (o.by === 'where' || o.by === 'session' || o.by === 'kind')) {
    const filled = withJobRecords(lines, await o.jobs().catch(() => [] as Job[]))
    const me = o.asAgent && !o.steward ? o.asAgent.replace(/^@/, '').toLowerCase() : null
    // An agent that is not a steward sees only its own clones among the records added.
    shown = me ? filled.filter((l, i) => i < lines.length || l.agent.toLowerCase() === me) : filled
  }
  return buildReport(shown, c => labels.get(c.toLowerCase()) ?? [], { by: o.by, since: o.since, now: now.getTime() })
}
