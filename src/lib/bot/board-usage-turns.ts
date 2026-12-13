// An agent's own turns, attributed to cards (design: docs/design/usage-per-card.md, section 2, slice 3).
//
// Work intervals come from the board feed: a card is "open" for an agent from the line that moved it
// into In Progress until the line that moved it out (or removed it). A closed 5-minute bucket of the
// agent's transcript tokens is split evenly among the cards open at any time in that bucket; with none
// open it is "unattributed" (card ''), counted for the agent only. One ledger line per bucket and card,
// keyed `turns:<agent>:<sessionId>:<bucketStart>:<card>`, so a re-scan writes nothing it wrote before.
// Only buckets from the feed's first line on are written: before it nothing is known about the board.

import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { BUCKET_MS, createScanCache, type ScanCache, type Tokens } from '../claude/agent-scan.ts'
import { breakTotal, costParts } from '../claude/pricing.ts'
import { projectsRoot, transcriptDir } from '../claude/transcript.ts'
import { loadFeed } from './board.ts'
import type { FeedEvent } from './board-feed-event.ts'
import { appendUsageBatch, type UsageLine } from './board-usage.ts'

export interface Interval { card: string; start: number; end: number }
/** One transcript's per-bucket tokens, with the model that answered. */
export interface SessionTokens { sessionId: string; model: string | null; buckets: ReadonlyMap<number, Tokens> }

const IN_PROGRESS = 'in progress'
const isIn = (s: string | undefined): boolean => (s ?? '').trim().toLowerCase() === IN_PROGRESS

/** When each card was In Progress, from the feed's lines (any order). A card still open ends at `now`. */
export function workIntervals(events: readonly FeedEvent[], now: number): Interval[] {
  const sorted = events.map(e => ({ e, t: Date.parse(e.ts) })).filter(x => Number.isFinite(x.t)).sort((a, b) => a.t - b.t)
  if (!sorted.length) return []
  const first = sorted[0]!.t
  const open = new Map<string, { card: string; start: number }>()
  const out: Interval[] = []
  const close = (key: string, t: number) => {
    const o = open.get(key)
    if (!o) return
    open.delete(key)
    out.push({ card: o.card, start: o.start, end: Math.max(t, o.start) })
  }
  for (const { e, t } of sorted) {
    const key = e.id.toLowerCase()
    if (e.kind === 'added' && isIn(e.to)) { if (!open.has(key)) open.set(key, { card: e.id, start: t }) }
    else if (e.kind === 'status') {
      if (isIn(e.to)) { if (!open.has(key)) open.set(key, { card: e.id, start: t }) }
      else if (isIn(e.from)) {
        // A card first seen leaving In Progress was open before the feed began.
        if (!open.has(key)) open.set(key, { card: e.id, start: first })
        close(key, t)
      }
    } else if (e.kind === 'removed') close(key, t)
  }
  for (const key of [...open.keys()]) close(key, now)
  return out
}

/** The cards open at some time in [from, to), each once, in id order. */
export function openCards(intervals: readonly Interval[], from: number, to: number): string[] {
  const ids = new Set<string>()
  for (const i of intervals) if (i.start < to && i.end > from) ids.add(i.card)
  return [...ids].sort()
}

/** The ledger lines for an agent's closed buckets (those that ended by `now` and began at or after `since`). Pure. */
export function turnSlices(agent: string, intervals: readonly Interval[], sessions: readonly SessionTokens[], now: number, since: number): UsageLine[] {
  const out: UsageLine[] = []
  for (const s of sessions) {
    for (const [start, t] of s.buckets) {
      if (start < since || start + BUCKET_MS > now) continue
      const cards = openCards(intervals, start, start + BUCKET_MS)
      const targets = cards.length ? cards : ['']
      const priced = s.model ? costParts(s.model, { input_tokens: t.input, output_tokens: t.output, cache_read_input_tokens: t.cacheRead, cache_creation_input_tokens: t.cacheWrite }, undefined, new Date(start)) : null
      const cost = priced?.priced ? breakTotal(priced.parts) : null
      const n = targets.length
      for (const card of targets) {
        out.push({
          key: `turns:${agent}:${s.sessionId}:${start}:${card || 'unattributed'}`, card, agent, kind: 'turns', at: new Date(start + BUCKET_MS).toISOString(), model: s.model,
          tokens: { input: t.input / n, output: t.output / n, cacheRead: t.cacheRead / n, cacheWrite: t.cacheWrite / n }, costUsd: cost === null ? null : cost / n,
        })
      }
    }
  }
  return out
}

/** The agent's transcripts (its own folder's session files, not its sub-agents'), read through the scan cache. */
export async function readSessions(botDir: string, cache: ScanCache, root = projectsRoot()): Promise<SessionTokens[]> {
  const dir = transcriptDir(botDir, root, true)
  if (!dir) return []
  const out: SessionTokens[] = []
  for (const f of (await readdir(dir).catch(() => [] as string[])).filter(n => n.endsWith('.jsonl'))) {
    const file = join(dir, f)
    const st = await stat(file).catch(() => null)
    if (!st) continue
    const sc = await cache.scan(file, 'agent', { size: st.size, mtimeMs: st.mtimeMs })
    out.push({ sessionId: basename(f, '.jsonl'), model: sc.model, buckets: sc.buckets })
  }
  return out
}

let shared: ScanCache | null = null
/** One cache for the daemon's process, so a poll reads only what was appended. */
export const sharedScanCache = (): ScanCache => (shared ??= createScanCache())

export interface RecordTurnsOpts { now?: Date; root?: string; cache?: ScanCache; /** The feed's lines; read from the agent's own feed when absent. */ events?: FeedEvent[] }

/** Read the agent's feed and transcripts and write the turn slices of its closed buckets. Returns how many lines were written. */
export async function recordTurnUsage(botDir: string, agent: string, o: RecordTurnsOpts = {}): Promise<number> {
  const now = o.now ?? new Date()
  const events = o.events ?? await feedHistory(botDir, agent, now)
  if (!events.length) return 0
  const since = Math.min(...events.map(e => Date.parse(e.ts)).filter(Number.isFinite))
  const sessions = await readSessions(botDir, o.cache ?? sharedScanCache(), o.root)
  return appendUsageBatch(botDir, turnSlices(agent, workIntervals(events, now.getTime()), sessions, now.getTime(), Math.floor(since / BUCKET_MS) * BUCKET_MS))
}

/** The agent's whole kept feed (the file keeps the newest ~2000 lines), paged back from the newest. */
async function feedHistory(botDir: string, agent: string, now: Date): Promise<FeedEvent[]> {
  const all: FeedEvent[] = []
  let before: string | undefined
  for (let page = 0; page < 20; page++) {
    const got = await loadFeed(botDir, agent, now, { limit: 500, before })
    all.push(...got)
    if (got.length < 500) break
    before = got[got.length - 1]!.ts
  }
  return all
}
