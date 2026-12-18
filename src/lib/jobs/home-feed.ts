// Home's feed: what every agent learned and which cards it started and finished, as one stream, day by day. It only
// reads what the Memory tab and the board already keep (learning-review.ts, own-edits.ts, the dream log, the board
// feed); nothing new is stored. The mapping is pure (feedRows, dreamMisses) so the tests run it on plain data; the
// reading is readHomeFeed. The route is GET /api/brain-changes/feed (commands/brain-changes-routes.ts).

import { readFileSync } from 'node:fs'
import { oneLine } from '../core/one-line.ts'
import { isDone } from '../bot/board-model.ts'
import type { FeedEvent } from '../bot/board-feed-event.ts'
import { loadFeed } from '../bot/board.ts'
import { dreamLogPath } from '../bot/dream-log-file.ts'
import { DREAMING_NAME } from '../bot/built-in-dreaming.ts'
import { readChecks } from '../bot/schedule-check.ts'
import { listChanges, type ChangeRecord } from './brain-changes.ts'
import { readDigest } from './learning-digest.ts'
import { learnedRows, localDay, reviewRows, textOf, titleOf, titleParts, triggerOf, whyOf } from './learning-review.ts'
import type { LearnedRow, OwnEditRow, ReviewRow } from './learning-review-types.ts'
import { ownEditRows } from './own-edits.ts'
import { readGrowth } from './teach.ts'
import type { DreamMiss, HomeFeed, HomeFeedChange, HomeFeedKind, HomeFeedRow } from './home-feed-types.ts'

export type { DreamMiss, HomeFeed, HomeFeedRow } from './home-feed-types.ts'

/** Days the feed covers by default, and at most. */
export const FEED_DAYS = 7
export const FEED_MAX_DAYS = 14
/** Rows kept per agent, and in all. */
export const FEED_AGENT_ROWS = 300
export const FEED_ROWS = 1000
const TEXT = 220

/** One run of the nightly dream, from its log (log.jsonl). */
export interface DreamRun { at: number; outcome: 'ok' | 'failed' | 'deferred'; line?: string; /** The built-in check found nothing new, so no model ran: not a miss, and no row. */ skipped?: true }

/** What is read of one agent: the same rows its Memory tab shows, its dream runs and its board's status lines. */
export interface AgentInput {
  agent: string
  records: readonly ChangeRecord[]
  learned: readonly LearnedRow[]
  ownEdits: readonly OwnEditRow[]
  dreams: readonly DreamRun[]
  board: readonly FeedEvent[]
}

const KIND_OF: Record<string, HomeFeedKind> = { instructions: 'rule', note: 'note', skill: 'skill' }
const kindOf = (k: string): HomeFeedKind => KIND_OF[k] ?? 'note'
const line = (s: string): string => oneLine(s, TEXT)

/** The board's word for "started" (In Progress, Doing, …), as the Tasks timeline reads it (ui/board-timeline.ts). */
const STARTED = /\b(in progress|doing|started|active|working)\b/i

/** Started or finished, for a status line; null for any other move. */
export function taskChange(e: Pick<FeedEvent, 'kind' | 'to'>): 'started' | 'finished' | null {
  if (e.kind !== 'status') return null
  const to = e.to ?? ''
  if (isDone(to, [])) return 'finished'
  return STARTED.test(to) ? 'started' : null
}

/** One agent's rows, newest first: its change queue (waiting, declined), what it learned, what it edited itself, its dreams and its cards. */
export function feedRows(a: AgentInput): HomeFeedRow[] {
  const out: HomeFeedRow[] = []
  const push = (r: Omit<HomeFeedRow, 'agent' | 'key'> & { id: string }): void => {
    const { id, ...rest } = r
    out.push({ key: `${a.agent}/${r.change}/${id}`, agent: a.agent, ...rest })
  }
  for (const r of a.records) {
    if (r.state === 'quarantined') push({ id: r.id, at: r.createdAt, kind: kindOf(r.kind), change: 'held', title: titleOf(r), text: '', from: triggerOf(r), ...(r.outside ? { outside: r.outside } : {}) })
    else if (r.state === 'queued') push({ id: r.id, at: r.createdAt, kind: kindOf(r.kind), change: 'proposed', ...titleParts(r), text: line(textOf(r)), from: triggerOf(r), source: r.source, ...(whyOf(r) ? { why: line(whyOf(r)) } : {}), ...(r.waits ? { waits: line(r.waits) } : {}) })
    else if (r.state === 'declined') {
      // Declined by the owner's Request changes: their note goes on the declined row, not a row of its own.
      const said = r.asked?.find(a => a.at === r.decidedAt)
      push({ id: r.id, at: r.decidedAt ?? r.createdAt, kind: kindOf(r.kind), change: 'declined', ...titleParts(r), text: line(textOf(r)), ...(said ? { why: line(said.note) } : {}) })
    }
    for (const [i, a] of (r.asked ?? []).entries()) {
      if (r.state === 'declined' && a.at === r.decidedAt) continue
      push({ id: `${r.id}-${i}`, at: a.at, kind: kindOf(r.kind), change: 'asked', ...titleParts(r), text: line(textOf(r)), why: line(a.note) })
    }
  }
  for (const l of a.learned) {
    const change: HomeFeedChange = l.how === 'undone' ? 'undone' : l.how === 'promoted' ? 'kept' : l.auto ? 'auto' : 'learned'
    push({ id: l.id, at: l.at, kind: kindOf(l.kind), change, ...(l.title ? { title: l.title } : {}), ...(l.says ? { says: l.says } : {}), text: line(l.text), from: l.from, ...(l.source ? { source: l.source } : {}), ...(l.why ? { why: line(l.why) } : {}), ...(l.flagged ? { taken: true } : {}), ...(l.upgrade ? { upgrade: true as const } : {}), ...(!l.flagged && (l.how !== 'undone' || (l.undoes && l.source && l.source !== 'owner')) ? { changeId: l.id } : {}) })
  }
  for (const e of a.ownEdits) {
    push({ id: e.id, at: e.at, kind: e.kind, change: e.op, text: line(e.summary), name: e.kind === 'schedule' ? e.name.replace(/^schedules\//, '').replace(/\.md$/, '') : e.name, ...(e.undone ? { taken: true } : {}) })
  }
  for (const d of a.dreams) {
    if (d.skipped) continue
    const change: HomeFeedChange = d.outcome === 'failed' ? 'dream-failed' : d.outcome === 'deferred' ? 'dream-deferred' : 'dream'
    push({ id: String(d.at), at: d.at, kind: 'dream', change, text: d.line ? line(d.line) : '' })
  }
  for (const e of a.board) {
    const change = taskChange(e)
    const at = Date.parse(e.ts)
    if (!change || Number.isNaN(at)) continue
    push({ id: `${e.id}-${at}`, at, kind: 'task', change, text: line(e.title), card: e.id, ...(e.why ? { why: line(e.why) } : {}) })
  }
  return out.sort((x, y) => y.at - x.at).slice(0, FEED_AGENT_ROWS)
}

/** The local days from `now` back, newest first: today and the `days - 1` before it. */
export function feedDays(now: number, days: number): string[] {
  const out: string[] = []
  const d = new Date(now)
  for (let i = 0; i < days; i++) out.push(localDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() - i, 12).getTime()))
  return out
}

/** The nightly window ends at 05:00 (lib/bot/built-in-dreaming.ts): before then, today's dream may still come. */
const DREAM_DONE_HOUR = 5

/**
 * The days an agent that dreams had no good dream: from its first dream on, each day with none (missed), or whose only
 * runs failed or were put off. An agent that never dreamed says nothing (it may not dream at all). Today counts only
 * once the nightly window is over.
 */
export function dreamMisses(agent: string, runs: readonly DreamRun[], now: number, days: readonly string[]): DreamMiss[] {
  if (runs.length === 0) return []
  const first = localDay(Math.min(...runs.map(r => r.at)))
  const today = localDay(now)
  const byDay = new Map<string, DreamRun[]>()
  for (const r of runs) { const d = localDay(r.at); byDay.set(d, [...(byDay.get(d) ?? []), r]) }
  const out: DreamMiss[] = []
  for (const day of days) {
    if (day < first) continue
    if (day === today && new Date(now).getHours() < DREAM_DONE_HOUR) continue
    const on = byDay.get(day) ?? []
    if (on.some(r => r.outcome === 'ok')) continue
    out.push({ agent, day, outcome: on.length === 0 ? 'missed' : on.some(r => r.outcome === 'failed') ? 'failed' : 'deferred' })
  }
  return out
}

/** The dream log's runs (newest last). A torn or odd line is skipped. */
export function readDreamRuns(home: string, agent: string): DreamRun[] {
  let text = ''
  try { text = readFileSync(dreamLogPath(home, agent), 'utf8') } catch { return [] }
  const out: DreamRun[] = []
  for (const l of text.split('\n').slice(-200)) {
    if (!l.trim()) continue
    try {
      const d = JSON.parse(l) as { startedAt?: string; finishedAt?: string; outcome?: string; line?: string }
      const at = Date.parse(d.startedAt ?? d.finishedAt ?? '')
      if (Number.isNaN(at)) continue
      const outcome = d.outcome === 'failed' || d.outcome === 'deferred' ? d.outcome : 'ok'
      out.push({ at, outcome, ...(typeof d.line === 'string' && d.line.trim() ? { line: d.line } : {}) })
    } catch { /* a torn line */ }
  }
  return out
}

/** The nights the built-in dreaming check found nothing new (schedule-check.ts): the dream was not missed, it had nothing to do. */
export function dreamSkips(home: string, agent: string): DreamRun[] {
  try {
    return readChecks(home, agent).filter(c => c.schedule === DREAMING_NAME && c.state === 'nothing').map(c => ({ at: c.startedAt, outcome: 'ok' as const, skipped: true as const }))
  } catch { return [] }
}

/** An agent to read: its name and folder (lib/bot/bot-roster.ts BotRef). */
export interface FeedAgent { name: string; dir: string }

/**
 * Every agent's feed for the last `days` local days. Held text is shown only when `canReadHeld` (the signed-in owner).
 * Never throws for one agent: an agent whose files cannot be read gives no rows.
 */
export async function readHomeFeed(o: { home: string; agents: readonly FeedAgent[]; now: number; days?: number; canReadHeld: boolean }): Promise<HomeFeed> {
  const days = feedDays(o.now, Math.max(1, Math.min(FEED_MAX_DAYS, o.days ?? FEED_DAYS)))
  const oldest = days[days.length - 1]!
  const inWindow = (t: number): boolean => localDay(t) >= oldest
  const agents = [...o.agents].sort((a, b) => a.name.localeCompare(b.name))
  const per = await Promise.all(agents.map(async a => {
    try {
      const records = await listChanges(o.home, a.name, o.now)
      const growth = await readGrowth(o.home, a.name).catch(() => [])
      const dreams = [...readDreamRuns(o.home, a.name), ...dreamSkips(o.home, a.name)]
      const board = await loadFeed(a.dir, a.name, new Date(o.now), { limit: 200 }).catch(() => [] as FeedEvent[])
      const rows = feedRows({ agent: a.name, records, learned: learnedRows(records, growth), ownEdits: ownEditRows(o.home, a.name), dreams, board })
      const waiting = reviewRows(records, o.canReadHeld).map(r => ({ ...r, agent: a.name }))
      const digests = days.slice(0, 2).map(d => readDigest(o.home, a.name, d)).filter((d): d is NonNullable<typeof d> => !!d).map(d => ({ ...d, agent: a.name }))
      return { rows: rows.filter(r => inWindow(r.at)), waiting, digests, missed: dreamMisses(a.name, dreams, o.now, days) }
    } catch { return { rows: [], waiting: [] as (ReviewRow & { agent: string })[], digests: [], missed: [] } }
  }))
  return {
    agents: agents.map(a => a.name),
    canReadHeld: o.canReadHeld,
    waiting: per.flatMap(p => p.waiting).sort((x, y) => y.createdAt - x.createdAt),
    rows: per.flatMap(p => p.rows).sort((x, y) => y.at - x.at).slice(0, FEED_ROWS),
    digests: per.flatMap(p => p.digests),
    missed: per.flatMap(p => p.missed),
    days,
  }
}
