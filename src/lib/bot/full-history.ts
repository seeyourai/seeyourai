// An agent's full history: one timeline across its web chat threads, Telegram, mail,
// schedules and its Claude Code work sessions, read-only. This file is the pure half: what a line
// of the timeline is, the cursor that pages it, how one page is merged from many sources, and how
// one line of a source becomes timeline lines. The reading (files, folders, byte budgets) is
// full-history-read.ts; the route is commands/history-routes.ts.
//
// PAGING. A page is the newest `limit` lines older than the cursor, shown oldest first. Every
// source is asked for its own newest lines older than the cursor and says whether it read all
// the way to its start (`complete`). One that stopped early (its share of the byte budget ran
// out, or it had enough) says how far back it got (`reachedMs`): it holds every line newer than
// that. The page then keeps only lines newer than the highest such mark, so no line a slow source
// has not reached yet is skipped by the next page's cursor. A cursor is the oldest line shown
// (time and key), encoded, opaque to the page.

import { parseChannelActivity, type ChannelItem } from '../claude/channel-activity.ts'

export type HistorySource = 'web' | 'telegram' | 'buzz' | 'mail' | 'schedule' | 'session'

export interface HistoryItem {
  /** Unique across the whole timeline; the second sort key after `ts`. */
  key: string
  /** ISO, normalised (toISOString), so text order is time order. */
  ts: string
  source: HistorySource
  /** in: to the agent (a person, a peer, a schedule). out: from it. */
  direction: 'in' | 'out'
  /** A work-session line that is only the tools the agent called (names only, never inputs or outputs). */
  kind?: 'tools'
  text: string
  from?: string
  to?: string
  subject?: string
  /** web: the chat thread. */
  thread?: string
  /** session: the transcript's session id (its file name). */
  session?: string
  /** session: the transcripts folder it was read from, when that is not the agent's own (carried over from another computer or an older path). */
  folder?: string
  tools?: string[]
  /** Telegram: the operator's own direct chat (lib/claude/channel-activity.ts resolveTelegramPeople). */
  operator?: true
  /** Telegram, while reading only: the chat, to name the person. Dropped before a page is answered. */
  chat?: string
}

/** Longest text one line of the timeline keeps. */
export const HISTORY_TEXT_MAX = 2000
export const HISTORY_PAGE_DEFAULT = 50
export const HISTORY_PAGE_MAX = 200
/** Longest search text taken. */
export const HISTORY_QUERY_MAX = 200

export function capText(text: string, max = HISTORY_TEXT_MAX): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}\n[… ${text.length - max} more characters not shown]`
}

// ------------------------------------------------------------------ cursor

export interface HistoryCursor {
  ts: string
  key: string
}

/** Lines older than the cursor (by time, then key) belong to the pages after it. */
export function olderThan(item: { ts: string; key: string }, c: HistoryCursor | null | undefined): boolean {
  if (!c) return true
  return item.ts < c.ts || (item.ts === c.ts && item.key < c.key)
}

/** Newest first: time, then key. */
const newestFirst = (a: HistoryItem, b: HistoryItem): number =>
  a.ts > b.ts ? -1 : a.ts < b.ts ? 1 : a.key > b.key ? -1 : a.key < b.key ? 1 : 0

const ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/

export function encodeCursor(c: HistoryCursor): string {
  return Buffer.from(JSON.stringify([c.ts, c.key]), 'utf8').toString('base64url')
}

/** The cursor a page was given, or null when it is not one of ours. */
export function decodeCursor(raw: string | null | undefined): HistoryCursor | null {
  if (!raw || raw.length > 4096) return null
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown
    if (!Array.isArray(v) || v.length !== 2) return null
    const [ts, key] = v
    if (typeof ts !== 'string' || typeof key !== 'string' || !ISO_RE.test(ts) || key.length > 2048) return null
    return { ts, key }
  } catch {
    return null
  }
}

/** Past every key that can be at a time: a cursor at a time itself, so the next page starts with that time's lines. */
const KEY_TOP = '\uffff'

// ------------------------------------------------------------------ search

/** The search text as matched: trimmed, lower case, at most HISTORY_QUERY_MAX. Empty = no search. */
export function normalizeQuery(q: string | null | undefined): string {
  return String(q ?? '').trim().toLowerCase().slice(0, HISTORY_QUERY_MAX)
}

/** Does a line contain the (normalised) search text, in what it says or who it is between? */
export function matchesQuery(item: HistoryItem, q: string): boolean {
  if (!q) return true
  for (const s of [item.text, item.from, item.to, item.subject, item.thread]) {
    if (s && s.toLowerCase().includes(q)) return true
  }
  return false
}

// ------------------------------------------------------------------ merge

/** What one source gave for a page. */
export interface SourcePage {
  /** Its newest lines older than the cursor (more is fine: the merge filters and cuts). */
  items: HistoryItem[]
  /** It read back to its very start: it has no older line than these. */
  complete: boolean
  /** Not complete: how far back it read. Every line it has that is newer than this (and older than the cursor) is in `items`. */
  reachedMs?: number
}

export interface HistoryPage {
  /** Oldest first. */
  items: HistoryItem[]
  /** Where the next (older) page starts; null when there is nothing older. */
  cursor: HistoryCursor | null
  more: boolean
  /** A source stopped on its byte budget before it had read anything new: the next page may come back short or empty. */
  partial: boolean
}

/**
 * One page from what every source gave: the newest `limit` lines older than `before`, oldest first.
 * Lines met twice (a session resumed into a new transcript repeats its past) are kept once.
 */
export function mergeHistoryPage(pages: readonly SourcePage[], o: { before?: HistoryCursor | null; limit: number }): HistoryPage {
  const limit = Math.max(1, Math.floor(o.limit))
  let floor = -Infinity
  let anyIncomplete = false
  for (const p of pages) {
    if (p.complete) continue
    anyIncomplete = true
    const r = typeof p.reachedMs === 'number' && Number.isFinite(p.reachedMs) ? p.reachedMs : Infinity
    if (r > floor) floor = r
  }
  const seen = new Set<string>()
  const all: HistoryItem[] = []
  for (const p of pages) {
    for (const it of p.items) {
      if (seen.has(it.key) || !olderThan(it, o.before)) continue
      const ms = Date.parse(it.ts)
      if (!Number.isFinite(ms) || ms <= floor) continue
      seen.add(it.key)
      all.push(it)
    }
  }
  all.sort(newestFirst)
  const taken = all.slice(0, limit)
  const more = anyIncomplete || all.length > limit
  let cursor: HistoryCursor | null = null
  let partial = false
  if (more) {
    if (taken.length === limit) {
      const last = taken[taken.length - 1]!
      cursor = { ts: last.ts, key: last.key }
    } else if (Number.isFinite(floor)) {
      // Short page: a source stopped at `floor`. The next page starts there, that time's own lines included.
      const at: HistoryCursor = { ts: new Date(floor).toISOString(), key: KEY_TOP }
      if (olderThan(at, o.before)) cursor = at
      else {
        // The source read nothing older than the cursor this time: never move the cursor forward in time.
        cursor = o.before ?? null
        partial = true
      }
    } else {
      // A source that could not say how far it got: it read nothing this time.
      cursor = o.before ?? null
      partial = true
    }
  }
  return { items: taken.reverse(), cursor, more, partial }
}

// ------------------------------------------------------------------ one line of a source

type Rec = Record<string, any>

const isoOf = (v: unknown): string | null => {
  if (typeof v !== 'string' || !v) return null
  const ms = Date.parse(v)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

/**
 * A web chat thread's line (commands/chat.ts ChatMessage), or null when it is not a message (a
 * reaction, edit or delete line, or the harness's own "not delivered" notice).
 */
export function webLineItem(rec: unknown, thread: string): HistoryItem | null {
  if (!rec || typeof rec !== 'object') return null
  const r = rec as Rec
  if (r.kind !== undefined && r.kind !== 'message') return null
  if (r.undelivered) return null
  if (r.direction !== 'in' && r.direction !== 'out') return null
  if (typeof r.id !== 'string' || !r.id) return null
  const ts = isoOf(r.ts)
  if (!ts) return null
  return {
    key: `web ${thread} ${r.id}`,
    ts,
    source: 'web',
    direction: r.direction,
    text: capText(typeof r.text === 'string' ? r.text : String(r.text ?? '')),
    thread,
  }
}

/** The channel tools whose calls are already shown as a channel's line (lib/claude/channel-activity.ts). */
const CHANNEL_TOOL = /^mcp__.*telegram.*__reply$|^mcp__.+__send_mail$/

/** A prompt's text: a string, or its text blocks; a tool's result is no prompt. */
function promptText(c: unknown): string {
  if (typeof c === 'string') return c
  if (!Array.isArray(c) || c.some(b => b?.type === 'tool_result')) return ''
  return c.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text as string).join('\n')
}

/** Prompts that are not words to the agent: what came on a channel (shown as that channel's line, or by the web thread), and Claude Code's own notes. */
const NOT_A_TURN = /^(?:<channel source=|\[scheduled-tick |<local-command-|<command-message>|<system-reminder>|Caveat: )/
const PASTED_OPEN = /^<pasted_content id="[^"<>]*">\s*(?=<channel source=)/

/** Cheap test on a transcript line's raw bytes: can it give a timeline line at all? Most of a transcript is tool results. */
export function transcriptLineWanted(line: Uint8Array): boolean {
  const b = Buffer.isBuffer(line) ? line : Buffer.from(line.buffer, line.byteOffset, line.byteLength)
  if (b.includes('"type":"assistant"')) return true
  if (b.includes('<channel source=') || b.includes('[scheduled-tick ')) return true
  return b.includes('"type":"user"') && !b.includes('"tool_result"')
}

/**
 * The timeline lines in one transcript line: a channel's message in or out (Telegram, mail, a
 * schedule; by channel-activity.ts's own parser, keys and all), the person's or a tool-less prompt's
 * words, the agent's words, and the NAMES of the tools it called. Tool inputs and results are never
 * read. A side chain (a sub-agent's own turns) is left out.
 */
export function transcriptLineItems(line: string, o: { session: string; folder?: string }): HistoryItem[] {
  let r: Rec
  try {
    r = JSON.parse(line)
  } catch {
    return []
  }
  if (!r || typeof r !== 'object' || r.isSidechain) return []
  const out: HistoryItem[] = []
  for (const c of parseChannelActivity(line) as ChannelItem[]) {
    const { key, paths: _p, media: _m, files, ...rest } = c
    out.push({
      ...rest,
      key: `ch ${key}`,
      text: capText(files?.length ? `${rest.text}${rest.text ? '\n' : ''}[${files.join(', ')}]` : rest.text),
    })
  }
  const ts = isoOf(r.timestamp)
  if (!ts) return out
  const tag = { session: o.session, ...(o.folder ? { folder: o.folder } : {}) }
  const id = typeof r.uuid === 'string' && r.uuid ? r.uuid : `${o.session} ${ts}`
  if (r.type === 'user' && !r.isMeta) {
    const text = promptText(r.message?.content).trim()
    // A long typed prompt is recorded in Claude Code's paste wrapper: a channel message typed into the
    // session (inject delivery, with the notes NOTE_PICKER=show adds) is still a channel message.
    if (text && !NOT_A_TURN.test(text.replace(PASTED_OPEN, ''))) {
      out.push({ key: `s ${id}`, ts, source: 'session', direction: 'in', text: capText(text), ...tag })
    }
  } else if (r.type === 'assistant' && Array.isArray(r.message?.content)) {
    const blocks = r.message.content as Rec[]
    const text = blocks.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text as string).join('\n').trim()
    if (text) out.push({ key: `s ${id}`, ts, source: 'session', direction: 'out', text: capText(text), ...tag })
    const tools = blocks
      .filter(b => b?.type === 'tool_use' && typeof b.name === 'string' && !CHANNEL_TOOL.test(b.name))
      .map(b => (b.name as string).slice(0, 120))
    if (tools.length) out.push({ key: `t ${id}`, ts, source: 'session', direction: 'out', kind: 'tools', text: tools.join(', '), tools, ...tag })
  }
  return out
}
