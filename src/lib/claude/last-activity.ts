// A bot's newest message on ANY channel, for the Home list and the Activity page: web chat,
// Telegram, Buzz, mail or a schedule. Web chat comes from its thread (chat/store.ts lastChat); the
// others from channel-activity.ts (the Chat timeline source), so there is one reader of the
// transcripts, not two.
//
// Cheap: the channel read is a small tail of the newest transcripts, and it runs behind a cache
// (like model-cache.ts) that a request only `touch`es: at most once a minute it schedules a
// refresh AFTER the response, and only re-reads when the newest transcript's size or mtime moved.

import { stripMarkdown } from '../core/plain-words.ts'
import { ACTIVITY_MAX_FILES, readChannelActivity, type ChannelItem } from './channel-activity.ts'

export type ActivitySource = 'web' | 'telegram' | 'buzz' | 'mail' | 'schedule'

/** The newest message of a bot on any channel: one line, and when. Sent by GET /api/bots. */
export interface LastActivity {
  source: ActivitySource
  direction: 'in' | 'out'
  /** One line, at most LAST_ACTIVITY_CHARS. */
  text: string
  /** ISO. */
  ts: string
  /** in: who wrote it (a Telegram user, a mail sender, a schedule's name). Mail out: who it went to. */
  who?: string
}

/** The words are cut to this (one line in a list). */
export const LAST_ACTIVITY_CHARS = 160
/** Bytes of transcript read per refresh: the newest message is near the end. */
export const LAST_ACTIVITY_BYTES = 512 * 1024
/** Newest transcripts looked at: a /clear starts a new one. */
export const LAST_ACTIVITY_FILES = Math.min(3, ACTIVITY_MAX_FILES)

const SOURCES: readonly ActivitySource[] = ['web', 'telegram', 'buzz', 'mail', 'schedule']

const oneLine = (s: string): string => {
  const w = s.replace(/\s+/g, ' ').trim()
  return w.length > LAST_ACTIVITY_CHARS ? `${w.slice(0, LAST_ACTIVITY_CHARS - 1)}…` : w
}

const ms = (iso: string | undefined): number => {
  const t = Date.parse(iso ?? '')
  return Number.isFinite(t) ? t : 0
}

/** A channel item as a last-activity line. A mail shows its subject, else its body. */
export function fromChannelItem(i: ChannelItem): LastActivity {
  const who = i.direction === 'in' ? i.from : i.source === 'mail' ? i.to : undefined
  const said = i.source === 'mail' && i.subject ? i.subject : i.text
  const text = oneLine(i.direction === 'out' ? stripMarkdown(said) : said)
  return { source: i.source, direction: i.direction, text: text || '…', ts: i.ts, ...(who ? { who } : {}) }
}

/**
 * The newest of a bot's web chat line and its newest line on another channel. A tie goes to the
 * web chat (the page the row opens). Null when it has neither.
 */
export function newestActivity(web: { direction: 'in' | 'out'; text: string; ts: string } | null | undefined, other: LastActivity | null | undefined): LastActivity | null {
  const w: LastActivity | null = web ? { source: 'web', direction: web.direction, text: web.text, ts: web.ts } : null
  if (w && other) return ms(other.ts) > ms(w.ts) ? other : w
  return w ?? other ?? null
}

/** What a peer sent as `lastActivity`, kept only if it is the shape we show (else undefined). */
export function parseLastActivity(v: unknown): LastActivity | undefined {
  const o = v as Record<string, unknown> | null
  if (!o || typeof o !== 'object') return undefined
  if (!SOURCES.includes(o.source as ActivitySource) || (o.direction !== 'in' && o.direction !== 'out')) return undefined
  if (typeof o.text !== 'string' || typeof o.ts !== 'string' || !ms(o.ts)) return undefined
  const who = typeof o.who === 'string' && o.who ? oneLine(o.who).slice(0, 60) : ''
  return { source: o.source as ActivitySource, direction: o.direction, text: oneLine(o.text) || '…', ts: new Date(ms(o.ts)).toISOString(), ...(who ? { who } : {}) }
}

/** What a refresh needs about one bot. */
export interface ActivityCtx {
  dir: string
  /** Where its transcripts live, when not the default. */
  root?: string
}

export interface LastActivityCacheDeps {
  now: () => number
  /** The newest transcript of a bot folder, or null. */
  locate: (dir: string, root?: string) => string | null
  stat: (file: string) => { mtimeMs: number; size: number } | null
  /** The bounded tail read: the newest non-web item. */
  read: (ctx: ActivityCtx) => ChannelItem | null
  /** Runs the refresh after the caller has returned. */
  defer: (run: () => void) => void
  ttlMs?: number
}

interface Entry { item: LastActivity | null; stamp: string | null; checkedAt: number; known: boolean }

export function createLastActivityCache(d: LastActivityCacheDeps) {
  const ttl = d.ttlMs ?? 60_000
  const entries = new Map<string, Entry>()

  function refresh(ctx: ActivityCtx, e: Entry): void {
    try {
      const file = d.locate(ctx.dir, ctx.root)
      const st = file ? d.stat(file) : null
      const stamp = st ? `${st.mtimeMs}:${st.size}` : null
      if (stamp !== e.stamp || !e.known) {
        const item = file && st ? d.read(ctx) : null
        e.item = item ? fromChannelItem(item) : null
        e.stamp = stamp
        e.known = true
      }
    } catch {
      // keep what was known: a failed refresh must not blank the row
    }
  }

  return {
    /** What the last refresh found; null = nothing yet or none. Never reads a file. */
    peek: (key: string): LastActivity | null => entries.get(key)?.item ?? null,
    /** Note that `key` is being shown: refresh it, later, if it is a minute stale. */
    touch(key: string, ctx: ActivityCtx): void {
      const now = d.now()
      let e = entries.get(key)
      if (e && now - e.checkedAt < ttl) return
      if (!e) { e = { item: null, stamp: null, checkedAt: now, known: false }; entries.set(key, e) }
      e.checkedAt = now
      const entry = e
      d.defer(() => refresh(ctx, entry))
    },
  }
}

/** The newest non-web item in a small tail of the newest transcripts of the bot in `dir`. */
export function readNewestChannelItem(ctx: ActivityCtx): ChannelItem | null {
  const { items } = readChannelActivity(ctx.dir, {
    limit: 1, budget: LAST_ACTIVITY_BYTES, maxFiles: LAST_ACTIVITY_FILES, ...(ctx.root ? { root: ctx.root } : {}),
  })
  return items[items.length - 1] ?? null
}
