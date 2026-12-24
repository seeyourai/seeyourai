// The dream log (docs/design/dreaming-reads-the-day.md section 1): what the nightly dream last did and
// where its reading of the day stopped. Pure: the shape of state.json, reading it, and the next state.
// The file half is brain/dream-log-file.ts.

export const DREAM_STATE_VERSION = 1

/** Where a source was read up to. Time plus an id, never a byte offset: threads roll and logs are trimmed. */
export interface DreamCursor {
  /** ISO time of the last item read. */
  ts?: string
  /** The last item's id, to break a tie within one millisecond. */
  id?: string
  /** Mail: the last file name read (`<epoch ms>-<id>.json`, which sorts by time). */
  file?: string
}

export type DreamOutcome = 'ok' | 'failed' | 'deferred'

/** One item a stopped run had read past its source's cursor: the cursor's name, the item's time, its id. */
export type SeenItem = [cursor: string, ts: string, id: string]

/** A line from the owner's own words that would save itself, waiting for the check at the end of the read (brain/dream-check.ts). */
export interface PendingLine {
  kind: 'DECISION' | 'FACT' | 'PREFERENCE'
  text: string
  topic?: string
  /** The harness-built source of the note (brain/dream-extract.ts sourceOf). */
  source: string
  /** The items it cites, as they were read. `more`: how many it cites that are not kept here. */
  items: { ts: string; who: 'owner' | 'agent'; text: string }[]
  more?: number
  /** Checks that gave no usable answer so far. */
  tries?: number
}

export interface DreamState {
  version: 1
  lastDream: { startedAt: string; finishedAt?: string; outcome: DreamOutcome }
  /** When the read BEGAN, not when it ended: whatever arrives during the dream is newer than this, so tomorrow reads it. */
  readUpTo: string
  cursors: Record<string, DreamCursor>
  /** Written with the cursors in one go, so a stop loses nothing and reads nothing twice. Gone once a run ends caught up. */
  seen?: SeenItem[]
  pending?: PendingLine[]
  /** The last backfill run: when it last wrote here, and whether it left something for the next one. */
  backfill?: { at: string; unfinished?: true }
}

const isoOrNull = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  const ms = Date.parse(v)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

const OUTCOMES: readonly DreamOutcome[] = ['ok', 'failed', 'deferred']

function cleanCursor(v: unknown): DreamCursor | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const out: DreamCursor = {}
  if (r.ts !== undefined) { const t = isoOrNull(r.ts); if (!t) return null; out.ts = t }
  if (r.id !== undefined) { if (typeof r.id !== 'string') return null; out.id = r.id }
  if (r.file !== undefined) { if (typeof r.file !== 'string') return null; out.file = r.file }
  return out
}

const listOf = <T>(v: unknown, clean: (x: unknown) => T | null): T[] => (Array.isArray(v) ? v.flatMap(x => clean(x) ?? []) : [])

const cleanSeen = (v: unknown): SeenItem[] => (Array.isArray(v) ? v.filter((x): x is SeenItem => Array.isArray(x) && x.length === 3 && x.every(p => typeof p === 'string')) : [])

function cleanPending(v: unknown): PendingLine | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Partial<PendingLine>
  if ((r.kind !== 'DECISION' && r.kind !== 'FACT' && r.kind !== 'PREFERENCE') || typeof r.text !== 'string' || !r.text || typeof r.source !== 'string') return null
  const items = listOf(r.items, x => {
    const i = x as PendingLine['items'][number] | null
    return i && typeof i.ts === 'string' && typeof i.text === 'string' && (i.who === 'owner' || i.who === 'agent') ? { ts: i.ts, who: i.who, text: i.text } : null
  })
  if (!items.length) return null
  const count = (n: unknown) => (typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0)
  return {
    kind: r.kind, text: r.text, ...(typeof r.topic === 'string' ? { topic: r.topic } : {}), source: r.source, items,
    ...(count(r.more) ? { more: count(r.more) } : {}), ...(count(r.tries) ? { tries: count(r.tries) } : {}),
  }
}

function cleanBackfill(v: unknown): DreamState['backfill'] {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const at = isoOrNull(r.at)
  return at ? { at, ...(r.unfinished === true ? { unfinished: true } : {}) } : undefined
}

/**
 * Reads state.json's text. Anything damaged (not JSON, a wrong shape, an unknown version, a time that is not a
 * time) is "no record": null, so the dream runs as it does without a log. Never throws.
 */
export function parseDreamState(text: string | null | undefined): DreamState | null {
  if (!text) return null
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return null }
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (r.version !== DREAM_STATE_VERSION) return null
  const last = r.lastDream as Record<string, unknown> | undefined
  if (!last || typeof last !== 'object') return null
  const startedAt = isoOrNull(last.startedAt)
  const readUpTo = isoOrNull(r.readUpTo)
  if (!startedAt || !readUpTo) return null
  if (!OUTCOMES.includes(last.outcome as DreamOutcome)) return null
  let finishedAt: string | undefined
  if (last.finishedAt !== undefined) { const f = isoOrNull(last.finishedAt); if (!f) return null; finishedAt = f }
  const cursors: Record<string, DreamCursor> = {}
  if (r.cursors !== undefined) {
    if (!r.cursors || typeof r.cursors !== 'object' || Array.isArray(r.cursors)) return null
    for (const [k, v] of Object.entries(r.cursors)) {
      const c = cleanCursor(v)
      if (!c) return null
      cursors[k] = c
    }
  }
  return { version: 1, lastDream: { startedAt, ...(finishedAt ? { finishedAt } : {}), outcome: last.outcome as DreamOutcome }, readUpTo, cursors, ...extras(cleanSeen(r.seen), listOf(r.pending, cleanPending), cleanBackfill(r.backfill)) }
}

/** What is only there when it holds something. */
const extras = (seen: DreamState['seen'], pending: DreamState['pending'], backfill: DreamState['backfill']): Pick<DreamState, 'seen' | 'pending' | 'backfill'> =>
  ({ ...(seen?.length ? { seen } : {}), ...(pending?.length ? { pending } : {}), ...(backfill ? { backfill } : {}) })

/**
 * The state after a dream is handed over. `readUpTo` is the START of the read (`startedAt`), never its end.
 * Cursors carry over unless the caller moved some (a cursor moves only after its chunk's notes are saved: slice 4), and so do
 * the items already read and the lines that wait for the check, unless the caller gives new ones.
 */
export function nextDreamState(prev: DreamState | null, o: { startedAt: number; finishedAt?: number; outcome: DreamOutcome; cursors?: Record<string, DreamCursor>; seen?: SeenItem[]; pending?: PendingLine[]; backfill?: DreamState['backfill'] }): DreamState {
  const startedAt = new Date(o.startedAt).toISOString()
  return {
    version: 1,
    lastDream: { startedAt, ...(o.finishedAt !== undefined ? { finishedAt: new Date(o.finishedAt).toISOString() } : {}), outcome: o.outcome },
    readUpTo: startedAt,
    cursors: { ...(prev?.cursors ?? {}), ...(o.cursors ?? {}) },
    ...extras(o.seen ?? prev?.seen, o.pending ?? prev?.pending, o.backfill ?? prev?.backfill),
  }
}

/** One line of log.jsonl. */
export interface DreamLogLine {
  startedAt: string
  finishedAt?: string
  outcome: DreamOutcome
  /** Items counted per source, e.g. `{ web: 12, mail: 3 }`. */
  counts?: Record<string, number>
  /** `board 2026-12-10..2026-12-12`: a source no longer held anything as old as its cursor. */
  gaps?: string[]
  /** The morning one-liner (shown on the dashboard only). */
  line?: string
  /** A read run (`seeyourai dream <agent> --read`): what it did. */
  read?: { chunks: number; chars: number; kept: number; queued: number; accepted?: number; leftForReview?: number; quarantined: number; dropped?: number; /** Why, in plain words with their numbers. */ droppedWhy?: string; /** Lines that still wait for the check. */ waiting?: number; behind: number; costUsd?: number; ms?: number; note?: string; skill?: string }
}

/** A log line's text: one JSON object and a newline. */
export const dreamLogText = (l: DreamLogLine): string => `${JSON.stringify(l)}\n`
