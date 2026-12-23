// Searching an agent's threads: one, or all of them newest first, in steps that hold little in memory.

import { open } from 'node:fs/promises'
import { statSync } from 'node:fs'
import { isMessageLine } from './reactions.ts'
import { isDeleteLine, isEditLine } from './edits.ts'
import { matchIndex, normalizeQuery, SEARCH_LIMIT, snippetOf, type SearchHit, type SearchResult } from './search.ts'
import { listSegmentsSync } from '../lib/core/segments.ts'
import { type ChatMessage, listThreads, threadPath } from './store.ts'

/** Bytes of a thread file one search step holds in memory. */
export const SEARCH_CHUNK_BYTES = 256 * 1024
/** A single line much longer than this (by more than one piece) is skipped by a search, so one line never holds more than about this in memory. */
export const SEARCH_LINE_MAX_BYTES = 2 * 1024 * 1024

/** A search's own rule, instead of "the query is in it as written": what to show of a message (`text` is its words as last edited), or null when it does not match. */
export type SearchLook = (m: ChatMessage, text: string, thread: string) => Pick<SearchHit, 'snippet' | 'who'> | null

/** `buf` cut at its newlines: the pieces between them (the first and last may be partial lines). */
function splitLines(buf: Buffer): Buffer[] {
  const out: Buffer[] = []
  let from = 0
  for (let at = buf.indexOf(10); at !== -1; at = buf.indexOf(10, from)) {
    out.push(buf.subarray(from, at))
    from = at + 1
  }
  out.push(buf.subarray(from))
  return out
}

/**
 * Messages of a thread that contain `q` (plain text, any case), newest first, at most `limit`
 * (SEARCH_LIMIT at most); `more` says there were others. The file is read from its end in
 * SEARCH_CHUNK_BYTES pieces, so a huge thread costs one piece (plus one line) of memory, and the
 * scan stops as soon as the page of hits is full. Reaction lines are not messages and a file marker
 * matches by the file's name only (chat/search.ts). An empty query, or a missing
 * thread, has no hits.
 */
export async function searchThread(
  home: string, bot: string, threadId: string,
  opts: { q?: string; limit?: number; after?: string; skip?: (ts: string) => boolean; look?: SearchLook; signal?: AbortSignal } = {},
): Promise<SearchResult> {
  const q = normalizeQuery(opts.q)
  const limit = Math.min(SEARCH_LIMIT, Math.max(1, Math.floor(opts.limit ?? SEARCH_LIMIT) || SEARCH_LIMIT))
  const hits: SearchResult['hits'] = []
  const look: SearchLook = opts.look ?? ((_m, text) => (matchIndex(text, q) < 0 ? null : { snippet: snippetOf(text, q) }))
  if (!q) return { hits, more: false }
  // Whole lines, newest first. True once one more hit than the page holds is found.
  const deleted = new Set<string>()
  const edited = new Map<string, string>()
  // `after`: a hit already given (the page before); everything newer than it, and it, is passed over.
  let passing = opts.after ?? ''
  const scan = (lines: Buffer[]): boolean => {
    for (let i = lines.length - 1; i >= 0; i--) {
      const raw = lines[i]!
      if (!raw.length) continue
      let rec: unknown
      try { rec = JSON.parse(raw.toString('utf8')) } catch { continue }
      if (isDeleteLine(rec)) { deleted.add(rec.target); continue }
      if (isEditLine(rec)) { if (!edited.has(rec.target)) edited.set(rec.target, rec.text); continue }
      if (!isMessageLine(rec)) continue
      const m = rec as unknown as ChatMessage
      if (typeof m.id !== 'string' || !m.id) continue
      // Before the delete check: the last hit may have been deleted since, and is still where to go on from.
      if (passing) { if (m.id === passing) passing = ''; continue }
      if (deleted.has(m.id)) continue
      const text = m.direction === 'in' && edited.has(m.id) ? edited.get(m.id)! : m.text
      if (opts.skip?.(String(m.ts ?? ''))) continue
      const shown = look(m, String(text ?? ''), threadId)
      if (!shown) continue
      if (hits.length >= limit) return true
      hits.push({ id: m.id, direction: m.direction, ts: String(m.ts ?? ''), ...shown })
    }
    return false
  }
  // The live file first, then each archive back to the oldest: the edits and deletes met on the way
  // (the live file's change archived messages) are known by the time their targets are scanned.
  const files = listSegmentsSync(threadPath(home, bot, threadId))
  for (let s = files.length - 1; s >= 0 && !opts.signal?.aborted; s--) {
    if (await searchFile(files[s]!, scan, opts.signal)) return { hits, more: true }
  }
  return { hits, more: false }
}

/** One hit of a search across a bot's threads: a one-thread hit and the thread it is in. */
export interface AllThreadsHit extends SearchHit {
  thread: string
  title: string
}
export interface AllThreadsResult {
  hits: AllThreadsHit[]
  /** There is more to search: send `cursor` back to search older. */
  more: boolean
  cursor: string | null
  /** Every thread that had a message since this time was searched whole (null: not one thread was finished, or all were). */
  searchedBack: string | null
  threads: number
}
/** What one all-threads search reads before it stops and offers "search older". */
export const ALL_SEARCH_BYTES = 32 * 1024 * 1024
export const ALL_SEARCH_MS = 2500

type AllCursor = { k: string; t: string; a?: string }
const encodeCursor = (c: AllCursor): string => Buffer.from(JSON.stringify(c)).toString('base64url')
export function decodeSearchCursor(raw: unknown): AllCursor | null {
  if (typeof raw !== 'string' || !raw || raw.length > 400) return null
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<AllCursor>
    if (typeof c.k !== 'string' || typeof c.t !== 'string' || !c.t) return null
    if (c.a !== undefined && typeof c.a !== 'string') return null
    return { k: c.k, t: c.t, ...(c.a ? { a: c.a } : {}) }
  } catch { return null }
}

/** Threads in search order: the most recently active first, ties by id, so a cursor names a place in it. */
const searchOrder = (a: { lastTs: string | null; id: string }, b: { lastTs: string | null; id: string }): number => {
  const [x, y] = [a.lastTs ?? '', b.lastTs ?? '']
  return x !== y ? (x < y ? 1 : -1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * Messages that contain `q` in any of a bot's threads (listThreads: the hidden ones and every thread
 * `allow` refuses are never read, so they give no hit, title or count). Threads are searched whole,
 * the most recently active first, newest hit first inside each, until the page of hits is full or
 * the byte or time budget is spent; then `cursor` says where to go on (one cut by a full page is
 * resumed after its last hit). A thread that gets a new message between two pages moves to the front,
 * so the pages after it do not come to it: a new search does. One thread is always searched, however
 * large. Hits come back newest first.
 */
export async function searchAllThreads(
  home: string, bot: string,
  opts: { q?: string; limit?: number; cursor?: string; allow?: (threadId: string) => boolean; budgetBytes?: number; budgetMs?: number; now?: () => number } = {},
): Promise<AllThreadsResult> {
  const q = normalizeQuery(opts.q)
  const limit = Math.min(SEARCH_LIMIT, Math.max(1, Math.floor(opts.limit ?? SEARCH_LIMIT) || SEARCH_LIMIT))
  const now = opts.now ?? Date.now
  const out: AllThreadsResult = { hits: [], more: false, cursor: null, searchedBack: null, threads: 0 }
  if (!q) return out
  const budgetBytes = opts.budgetBytes ?? ALL_SEARCH_BYTES
  const deadline = now() + (opts.budgetMs ?? ALL_SEARCH_MS)
  const cur = opts.cursor ? decodeSearchCursor(opts.cursor) : null
  if (opts.cursor && !cur) throw new SearchCursorError()
  const all = (await listThreads(home, bot))
    .filter(t => !opts.allow || opts.allow(t.id))
    .sort(searchOrder)
  // From the cursor: its own thread when it was cut by a full page (after its last hit), then every thread that comes after it.
  const todo = cur ? all.filter(t => (t.id === cur.t && !!cur.a) || searchOrder(t, { lastTs: cur.k, id: cur.t }) > 0) : all
  let read = 0
  for (let i = 0; i < todo.length; i++) {
    const t = todo[i]!
    const size = threadBytes(home, bot, t.id)
    if (out.threads > 0 && (read + size > budgetBytes || now() > deadline)) {
      out.more = true; out.cursor = encodeCursor({ k: todo[i - 1]!.lastTs ?? '', t: todo[i - 1]!.id }); break
    }
    const room = limit - out.hits.length
    const r = await searchThread(home, bot, t.id, { q, limit: room, ...(cur && i === 0 && cur.t === t.id && cur.a ? { after: cur.a } : {}) })
    read += size; out.threads++
    for (const h of r.hits) out.hits.push({ ...h, thread: t.id, title: t.title })
    if (r.more) { out.more = true; out.cursor = encodeCursor({ k: t.lastTs ?? '', t: t.id, a: r.hits.at(-1)!.id }); break }
    out.searchedBack = t.lastTs
    if (out.hits.length >= limit && i + 1 < todo.length) {
      out.more = true; out.cursor = encodeCursor({ k: t.lastTs ?? '', t: t.id }); break
    }
  }
  if (!out.more) out.searchedBack = null
  out.hits.sort((a, b) => b.ts.localeCompare(a.ts))
  return out
}

export class SearchCursorError extends Error {
  constructor() { super('bad cursor') }
}

/** Bytes of a thread on disk, its archives too. */
export function threadBytes(home: string, bot: string, threadId: string): number {
  let n = 0
  for (const f of listSegmentsSync(threadPath(home, bot, threadId))) { try { n += statSync(f).size } catch { /* gone */ } }
  return n
}

/** Reads one segment file from its end in pieces, handing `scan` whole lines (newest piece first); true when `scan` says it is done. A missing file has nothing. */
async function searchFile(file: string, scan: (lines: Buffer[]) => boolean, signal?: AbortSignal): Promise<boolean> {
  let fh
  try {
    fh = await open(file, 'r')
  } catch {
    return false
  }
  try {
    let end = (await fh.stat()).size
    // The start of a line whose end is already scanned (its beginning is in an earlier piece), or
    // `skipping`: that line is too long to hold, so its remaining pieces are dropped.
    let carry: Buffer = Buffer.alloc(0)
    let skipping = false
    while (end > 0 && !signal?.aborted) {
      const start = Math.max(0, end - SEARCH_CHUNK_BYTES)
      const piece = Buffer.alloc(end - start)
      await fh.read(piece, 0, piece.length, start)
      end = start
      const segs = splitLines(skipping ? piece : Buffer.concat([piece, carry]))
      // Skipping: what follows this piece's last newline is the tail of the dropped line.
      if (skipping && segs.length > 1) { segs.pop(); skipping = false }
      else if (skipping) continue
      const head = segs.shift()! // a line that may start in an earlier piece
      if (start === 0) segs.unshift(head)
      if (scan(segs)) return true
      if (start === 0) break
      if (head.length > SEARCH_LINE_MAX_BYTES) { carry = Buffer.alloc(0); skipping = true } else carry = head
    }
    return false
  } finally {
    await fh.close()
  }
}
