// The web channel's inbound watcher: which lines of a thread file the bot has not been told yet.
//
// A thread file only grows, so the read position per thread is a BYTE OFFSET with the file's
// inode: `{ ino, off }`. A change costs only its new bytes, never the whole file. A line is
// consumed only when whole (ends in a newline): a half-written last line stays for the next read.
// A smaller file or a new inode means it was replaced: it is read again from the start, and a
// message already delivered (the bounded `recent` ids) is not delivered twice.
//
// What a reaction or a reply needs from above the new bytes (the message it points at) is found
// by reading the file backwards in chunks until that message is found (`contextFor`).
//
// The file system is a parameter (`Io`), so a test can count the bytes read. Self-contained on
// purpose, like the thread layout in src/chat/store.ts: it re-implements it, it imports none of it.

import { createHash } from 'node:crypto'
import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { applyEditsToRecords, deleteNote, editNote, isDelete, isEdit } from './edits.ts'
import { fromHost, hostNote, reactionDeliveries } from './reactions.ts'
import { readSource, sourceMeta } from '../../src/chat/message-source.ts'
import { parseSurface } from '../../src/chat/surface.ts'
import { parseSender, type Sender } from '../../src/access/sender.ts'
import { replyNoteFor } from '../../src/chat/reply.ts'

export interface Io {
  stat(path: string): { ino: number; size: number } | null
  /** Bytes [start, end) of the file (fewer when it is shorter). */
  read(path: string, start: number, end: number): Buffer
  /** File names in a folder; absent = no archives are looked for. */
  list?(dir: string): string[]
}

export const realIo: Io = {
  list: dir => readdirSync(dir),
  stat(path) {
    try {
      const st = statSync(path)
      return { ino: st.ino, size: st.size }
    } catch {
      return null
    }
  },
  read(path, start, end) {
    const fd = openSync(path, 'r')
    try {
      const buf = Buffer.alloc(Math.max(0, end - start))
      const n = readSync(fd, buf, 0, buf.length, start)
      return buf.subarray(0, n)
    } finally {
      closeSync(fd)
    }
  },
}

/**
 * The archive files of a thread file, oldest first (`main.jsonl` -> `main.archive/*.jsonl` in name
 * order). Finished months move there when the live file rolls; they never change. Re-implements
 * src/lib/core/segments.ts, like the rest of this file re-implements the thread layout.
 */
export function archivesOf(io: Io, live: string): string[] {
  if (!io.list) return []
  const dir = join(dirname(live), `${basename(live).replace(/\.jsonl$/, '')}.archive`)
  try { return io.list(dir).filter(n => n.endsWith('.jsonl') && !n.startsWith('.')).sort().map(n => join(dir, n)) } catch { return [] }
}

export interface Cursor {
  ino: number
  off: number
  /** Fingerprint of the last whole line read (its byte length and a short hash): finds the place again in a replaced file. */
  last?: string
  /**
   * The id of the newest message (an "in" or "out" line) read, and the time (`ts`) of the last line read.
   * They find the place in a thread with archives whose bytes were rewritten (no fingerprint matches).
   * Used only for a thread with archives; an older build's parser drops them (it keeps ino, off, last).
   */
  lastId?: string
  lastTs?: string
}

/** What a thread with archives needs to find its place when it has none saved (see startOf). */
export interface PlaceOpts {
  /** The ids of the thread's messages that have a receipt (they went into the agent's session). Read only when needed. */
  receipts?: (tid: string) => ReadonlySet<string>
  log?: (s: string) => void
}

/** Longest id / time kept in a cursor (a message id is short; anything longer is not one). */
const MARK_MAX = 128
const markStr = (v: unknown): string | undefined => (typeof v === 'string' && v && v.length <= MARK_MAX ? v : undefined)

/** The cursor's place marks of one stored record: its time, and its id when it is a message. */
function markOf(rec: unknown): { id?: string; ts?: string } {
  const o = rec as { direction?: unknown; id?: unknown; ts?: unknown } | null
  if (!o || typeof o !== 'object') return {}
  const id = o.direction === 'in' || o.direction === 'out' ? markStr(o.id) : undefined
  const ts = markStr(o.ts)
  return { ...(id ? { id } : {}), ...(ts ? { ts } : {}) }
}
const markFields = (m: { last?: string; id?: string; ts?: string }) => ({ ...(m.last ? { last: m.last } : {}), ...(m.id ? { lastId: m.id } : {}), ...(m.ts ? { lastTs: m.ts } : {}) })

/** The server's saved state. `processed` is the old per-thread line count, migrated on first read. */
export interface InboundState {
  processed: Record<string, number>
  cursors: Record<string, Cursor>
  /** Per thread, the keys of the newest items delivered. */
  recent: Record<string, string[]>
}

export const RECENT_MAX = 500
/** How far back one step of a backward read goes. */
export const BACK_CHUNK_BYTES = 64 * 1024

export function emptyState(): InboundState {
  return { processed: {}, cursors: {}, recent: {} }
}

export function parseState(raw: unknown): InboundState {
  const s = emptyState()
  if (!raw || typeof raw !== 'object') return s
  const r = raw as Record<string, unknown>
  if (r.processed && typeof r.processed === 'object') {
    for (const [k, v] of Object.entries(r.processed)) if (typeof v === 'number' && v >= 0) s.processed[k] = v
  }
  if (r.cursors && typeof r.cursors === 'object') {
    for (const [k, v] of Object.entries(r.cursors)) {
      const c = v as Partial<Cursor> | null
      if (c && typeof c.ino === 'number' && typeof c.off === 'number' && c.off >= 0) {
        const lastId = markStr(c.lastId)
        const lastTs = markStr(c.lastTs)
        s.cursors[k] = { ino: c.ino, off: c.off, ...(typeof c.last === 'string' && c.last ? { last: c.last } : {}), ...(lastId ? { lastId } : {}), ...(lastTs ? { lastTs } : {}) }
      }
    }
  }
  if (r.recent && typeof r.recent === 'object') {
    for (const [k, v] of Object.entries(r.recent)) if (Array.isArray(v)) s.recent[k] = v.filter(x => typeof x === 'string').slice(-RECENT_MAX)
  }
  return s
}

/** Remember a delivered item's key, keeping the newest RECENT_MAX. */
export function remember(state: InboundState, tid: string, key: string): void {
  if (!key) return
  const list = (state.recent[tid] ??= [])
  if (list.includes(key)) return
  list.push(key)
  if (list.length > RECENT_MAX) list.splice(0, list.length - RECENT_MAX)
}

/** What makes an item the same one again after a file was replaced (its place in the file is not). */
export function itemKey(meta: Record<string, string>): string {
  if (!meta.kind) return meta.id ?? ''
  return `${meta.kind}:${meta.reply_to ?? meta.reaction_to ?? ''}:${meta.ts ?? ''}`
}

/** A short fingerprint of one line's bytes (without its newline): byte length + a hash. */
export function fingerprint(line: Uint8Array): string {
  return `${line.length}:${createHash('sha1').update(line).digest('hex').slice(0, 12)}`
}

/** True when the file still has the saved last line ending at the cursor offset (nothing saved or an offset of 0 = nothing to check). */
export function endsWithLast(io: Io, path: string, cur: Cursor): boolean {
  if (!cur.last || cur.off <= 0) return true
  const m = /^(\d+):([0-9a-f]+)$/.exec(cur.last)
  if (!m) return true
  const len = Number(m[1])
  if (cur.off < len + 1) return false
  const b = io.read(path, cur.off - len - 1, cur.off)
  return b.length === len + 1 && b[len] === 10 && fingerprint(b.subarray(0, len)) === cur.last
}

/** How far back a replaced file is searched for the last line read. */
export const RESUME_SEARCH_BYTES = 4 * 1024 * 1024

/**
 * Where to resume in a replaced file: just after the line that was the last one read, if the new file
 * has it (first where it ended at the old offset, else searched for in the newest bytes). Null = not found.
 */
export function resumeAfter(io: Io, path: string, size: number, off: number, last: string): number | null {
  const m = /^(\d+):([0-9a-f]+)$/.exec(last)
  if (!m) return null
  const len = Number(m[1])
  if (off > len && off <= size) {
    const b = io.read(path, off - len - 1, off)
    if (b.length === len + 1 && b[len] === 10 && fingerprint(b.subarray(0, len)) === last) return off
  }
  const start = Math.max(0, size - RESUME_SEARCH_BYTES)
  const buf = io.read(path, start, size)
  let pos = 0
  if (start > 0) {
    const nl = buf.indexOf(10)
    if (nl < 0) return null
    pos = nl + 1
  }
  // The line may appear more than once: keep the first one at or after the old offset (else the first at all).
  // A wrong early pick can deliver a line twice (the keys catch that); a wrong late one skips lines for good.
  let found: number | null = null
  while (pos < buf.length) {
    const nl = buf.indexOf(10, pos)
    if (nl < 0) break
    if (nl - pos === len && fingerprint(buf.subarray(pos, nl)) === last) {
      const end = start + nl + 1
      if (found === null) found = end
      if (end >= off) return end
    }
    pos = nl + 1
  }
  return found
}

/** The count of non-blank whole lines in bytes [0, off) (the old per-thread line count). */
export function countLines(io: Io, path: string, off: number): number {
  if (off <= 0) return 0
  const buf = io.read(path, 0, off)
  let n = 0
  let pos = 0
  while (pos < buf.length) {
    const nl = buf.indexOf(10, pos)
    if (nl < 0) break
    if (buf.subarray(pos, nl).toString('utf8').trim().length > 0) n++
    pos = nl + 1
  }
  return n
}

/** The byte offset just past the `n`th non-blank whole line (the end of the last whole line when there are fewer), and how many were found. */
export function offsetAfterLines(io: Io, path: string, size: number, n: number): { off: number; count: number } {
  const buf = io.read(path, 0, size)
  let pos = 0
  let count = 0
  let off = 0
  while (pos < buf.length && count < n) {
    const nl = buf.indexOf(10, pos)
    if (nl < 0) break
    if (buf.subarray(pos, nl).toString('utf8').trim().length > 0) count++
    off = nl + 1
    pos = nl + 1
  }
  return { off, count }
}

/** The fingerprint of the line that ends at `off` (read backwards), or undefined when it is blank or `off` is not a line end. */
export function lastLineFingerprint(io: Io, path: string, off: number): string | undefined {
  const line = lastLineBytes(io, path, off)
  return line ? fingerprint(line) : undefined
}

/** The cursor marks of the line that ends at `off`: its fingerprint, its time, and its id when it is a message. */
export function lastLineInfo(io: Io, path: string, off: number): { last?: string; id?: string; ts?: string } {
  const line = lastLineBytes(io, path, off)
  if (!line) return {}
  let rec: unknown = null
  try { rec = JSON.parse(line.toString('utf8')) } catch {}
  return { last: fingerprint(line), ...markOf(rec) }
}

/** The bytes of the line that ends at `off` (read backwards), or undefined when it is blank or `off` is not a line end. */
function lastLineBytes(io: Io, path: string, off: number): Buffer | undefined {
  if (off <= 0) return undefined
  const tail = io.read(path, off - 1, off)
  if (tail.length !== 1 || tail[0] !== 10) return undefined
  let end = off - 1
  let acc: Buffer = Buffer.alloc(0)
  while (end > 0) {
    const start = Math.max(0, end - BACK_CHUNK_BYTES)
    const piece = io.read(path, start, end)
    const nl = piece.lastIndexOf(10)
    if (nl >= 0) {
      acc = Buffer.concat([piece.subarray(nl + 1), acc])
      return acc.toString('utf8').trim() ? acc : undefined
    }
    acc = Buffer.concat([piece, acc])
    end = start
  }
  return acc.toString('utf8').trim() ? acc : undefined
}

/** The key of one stored record for the delivered-before set: '' when it is never delivered (our own lines). */
export function recordKey(rec: unknown, start: number, text: string): string {
  const o = rec as { kind?: unknown; target?: unknown; ts?: unknown; emoji?: unknown; direction?: unknown; id?: unknown } | null
  if (!o || typeof o !== 'object') return ''
  if (o.kind === 'reaction' && typeof o.target === 'string') return `reaction:${o.target}:${String(o.ts ?? '')}:${String(o.emoji ?? '')}`
  if ((o.kind === 'edit' || o.kind === 'delete') && typeof o.target === 'string') return `${o.kind}:${o.target}:${String(o.ts ?? '')}`
  if (o.direction !== 'in') return ''
  const id = String(o.id ?? '')
  return id || `line:${start}:${createHash('sha1').update(text).digest('hex').slice(0, 12)}`
}

/**
 * The read position for a thread file. A thread with only an old line count is migrated here: the
 * file is read once to find where that line starts, the keys of the lines before it are added to the
 * delivered-before set, and the line count is kept (an older binary still reads it). Returns the
 * cursor (null when the file is gone) and whether the state changed. A thread with archives and no
 * saved place at all does not start at its oldest archive: see startOf (`o` is for that).
 */
export function cursorFor(io: Io, dir: string, f: string, state: InboundState, o: PlaceOpts = {}): { cursor: Cursor | null; changed: boolean } {
  const tid = f.replace(/\.jsonl$/, '')
  // No read of the file: a saved cursor, or a thread with neither a line count nor archives (its start).
  if (state.cursors[tid] || (typeof state.processed[tid] !== 'number' && !archivesOf(io, join(dir, f)).length)) return cursorForOnce(io, dir, f, state, o)
  // The one-time migration (or the search of a thread with archives) reads the file by its path: it must be the file it stat'ed (see sameFile).
  const saved = { processed: state.processed[tid], recent: state.recent[tid] ? [...state.recent[tid]!] : undefined }
  const r = sameFile(io, join(dir, f), () => cursorForOnce(io, dir, f, state, o))
  if (r) return r
  delete state.cursors[tid]
  if (typeof saved.processed === 'number') state.processed[tid] = saved.processed
  else delete state.processed[tid]
  if (saved.recent) state.recent[tid] = saved.recent
  else delete state.recent[tid]
  return { cursor: null, changed: false }
}

/**
 * Runs `fn`, which reads the thread file `path` by its path, and gives its answer only when the path
 * named the same file (inode) before and after, and nothing was gone meanwhile. A roll renames the live
 * file and starts a new one (src/chat/thread-roll.ts): a stat of the old file followed by a read
 * of the new one would take the new file's bytes for the old one's. Null = try again on the next pass.
 */
function sameFile<T>(io: Io, path: string, fn: () => T): T | null {
  const before = io.stat(path)?.ino ?? null
  let out: T
  try { out = fn() } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return null
    throw e
  }
  const after = io.stat(path)?.ino ?? null
  return before === after ? out : null
}

function cursorForOnce(io: Io, dir: string, f: string, state: InboundState, o: PlaceOpts): { cursor: Cursor | null; changed: boolean } {
  const tid = f.replace(/\.jsonl$/, '')
  const path = join(dir, f)
  const st = io.stat(path)
  const archives = archivesOf(io, path)
  // No archives: exactly as before rolling existed (no file = no cursor yet; no cursor = its start).
  if (!archives.length && !st) return { cursor: null, changed: false }
  const have = state.cursors[tid]
  if (have) return { cursor: have, changed: false }
  if (archives.length) return cursorAcross(io, tid, [...archives, ...(st ? [path] : [])], state, o)
  const n = state.processed[tid]
  const cur: Cursor = { ino: st!.ino, off: 0 }
  if (typeof n === 'number') {
    const buf = io.read(path, 0, st!.size)
    let pos = 0
    let count = 0
    let lastWhole = 0
    let off: number | null = null
    let lastLine: Buffer | null = null
    const keys: string[] = []
    const mark: { id?: string; ts?: string } = {}
    while (pos < buf.length) {
      const nl = buf.indexOf(10, pos)
      if (nl < 0) break
      const text = buf.subarray(pos, nl).toString('utf8')
      if (text.trim().length > 0) {
        if (count === n) { off = pos; break }
        count++
        lastLine = buf.subarray(pos, nl)
        try {
          const rec = JSON.parse(text)
          const k = recordKey(rec, pos, text)
          if (k) keys.push(k)
          Object.assign(mark, markOf(rec))
        } catch {}
      }
      lastWhole = nl + 1
      pos = nl + 1
    }
    cur.off = off ?? lastWhole
    // The old count may include a half-written last line: keep the number of whole lines actually found.
    if (count < n) state.processed[tid] = count
    // The last non-blank line before the offset (blank lines between it and the offset are fine).
    if (lastLine) cur.last = fingerprint(lastLine)
    if (mark.id) cur.lastId = mark.id
    if (mark.ts) cur.lastTs = mark.ts
    for (const k of keys.slice(-RECENT_MAX)) remember(state, tid, k)
  }
  state.cursors[tid] = cur
  return { cursor: cur, changed: true }
}

/**
 * The first cursor of a thread that has archives (`segs`: archives oldest first, then the live file
 * when it is there). No line count: no saved place at all (a new thread, or a state file that was lost),
 * so where the agent left off is worked out from the thread (startOf). An old line count (from before
 * cursors) counted the lines of the file the thread was then: it runs across the segments in order. The
 * cursor is in the segment where it lands; `processed` becomes the count of lines before it in THAT
 * segment (what commitCursor keeps from then on).
 */
function cursorAcross(io: Io, tid: string, segs: string[], state: InboundState, o: PlaceOpts): { cursor: Cursor | null; changed: boolean } {
  const n = state.processed[tid]
  const first = io.stat(segs[0]!)
  if (!first) return { cursor: null, changed: false }
  if (typeof n !== 'number') {
    const at = startOf(io, tid, segs, o)
    const st = io.stat(segs[at.k]!)
    if (!st) return { cursor: null, changed: false }
    state.cursors[tid] = { ino: st.ino, off: at.off, ...markFields(lastLineInfo(io, segs[at.k]!, at.off)) }
    state.processed[tid] = at.lines
    return { cursor: state.cursors[tid]!, changed: true }
  }
  let count = 0
  const keys: string[] = []
  let cur: Cursor = { ino: first.ino, off: 0 }
  let inSeg = 0
  const mark: { id?: string; ts?: string } = {}
  for (const seg of segs) {
    const st = io.stat(seg)
    if (!st) continue
    const buf = io.read(seg, 0, st.size)
    let pos = 0
    let lastLine: Buffer | null = null
    let lastWhole = 0
    let off: number | null = null
    inSeg = 0
    while (pos < buf.length) {
      const nl = buf.indexOf(10, pos)
      if (nl < 0) break
      const text = buf.subarray(pos, nl).toString('utf8')
      if (text.trim().length > 0) {
        if (count === n) { off = pos; break }
        count++
        inSeg++
        lastLine = buf.subarray(pos, nl)
        try {
          const rec = JSON.parse(text)
          const k = recordKey(rec, pos, text)
          if (k) keys.push(k)
          Object.assign(mark, markOf(rec))
        } catch {}
      }
      lastWhole = nl + 1
      pos = nl + 1
    }
    cur = { ino: st.ino, off: off ?? lastWhole, ...markFields({ ...mark, ...(lastLine ? { last: fingerprint(lastLine) } : {}) }) }
    if (off !== null) break
  }
  // Fewer lines than counted (a half-written last line was counted): keep the whole ones found.
  state.processed[tid] = inSeg
  for (const k of keys.slice(-RECENT_MAX)) remember(state, tid, k)
  state.cursors[tid] = cur
  return { cursor: cur, changed: true }
}

/**
 * Where a thread with archives starts when nothing says where the agent left off (no cursor, no line
 * count: a lost state file, or a cursor whose place is in no segment any more). Reading it all again
 * would hand the agent months of old requests, which it may carry out again. So, newest first:
 *   1. just after the newest message of the person's that has a receipt (it went into the agent's session);
 *   2. else just after the agent's own last message (an "out" line; the server's stuck notices are not its own);
 *   3. else the start of the oldest archive (nothing shows the agent ever saw the thread: all of it is new).
 * The log says which, and what was passed over. `lines` = non-blank lines before the place in its segment.
 */
function startOf(io: Io, tid: string, segs: string[], o: PlaceOpts): { k: number; off: number; lines: number } {
  const ids = o.receipts?.(tid) ?? new Set<string>()
  let out: { k: number; off: number; id: string } | null = null
  let got: { k: number; off: number; id: string; why: string } | null = null
  for (let k = segs.length - 1; k >= 0 && !got; k--) {
    const st = io.stat(segs[k]!)
    if (!st) continue
    scanBack(io, segs[k]!, st.size, (rec, end) => {
      const r = rec as { direction?: unknown; id?: unknown; undelivered?: unknown } | null
      if (!r || typeof r !== 'object' || typeof r.id !== 'string') return false
      if (r.direction === 'in' && ids.has(r.id)) { got = { k, off: end, id: r.id, why: 'the newest message with a receipt' }; return true }
      if (r.direction === 'out' && r.undelivered === undefined && !out) {
        out = { k, off: end, id: r.id }
        if (!ids.size) return true // no receipts to look for: this is the place
      }
      return false
    })
  }
  const place = got ?? (out ? { ...(out as { k: number; off: number; id: string }), why: "the agent's own last message" } : null)
  if (!place) return { k: 0, off: 0, lines: 0 }
  const lines = countLines(io, segs[place.k]!, place.off)
  o.log?.(`thread ${tid} has archives and no saved place: resuming after ${place.why} (${place.id}) in ${basename(segs[place.k]!)}; passed over (not delivered): ${lines} line(s) of that file and ${place.k} older file(s) of the thread`)
  return { k: place.k, off: place.off, lines }
}

/**
 * Reads `path` backwards from `end` (a line end) one line at a time, newest first, and calls `fn` with
 * each parsed non-blank line and the offset just past it, until `fn` says stop.
 */
function scanBack(io: Io, path: string, end: number, fn: (rec: unknown, lineEnd: number) => boolean): void {
  let carry: Buffer = Buffer.alloc(0) // the start of a line whose end is already scanned
  let to = wholeEnd(io, path, end)
  while (to > 0) {
    const start = Math.max(0, to - BACK_CHUNK_BYTES)
    const piece = Buffer.concat([io.read(path, start, to), carry])
    let base = start
    let lines = piece
    if (start > 0) {
      const nl = piece.indexOf(10)
      if (nl < 0) { carry = piece; to = start; continue }
      carry = piece.subarray(0, nl + 1)
      lines = piece.subarray(nl + 1)
      base = start + nl + 1
    } else carry = Buffer.alloc(0)
    to = start
    // The lines of `lines` (which ends with a newline), newest first.
    let e = lines.length
    while (e > 0) {
      const s = e >= 2 ? lines.lastIndexOf(10, e - 2) + 1 : 0
      const text = lines.subarray(s, e - 1).toString('utf8')
      if (text.trim()) {
        let rec: unknown = null
        try { rec = JSON.parse(text) } catch {}
        if (rec !== null && fn(rec, base + e)) return
      }
      e = s
    }
  }
}

/** Parsed lines of a chunk, oldest first. Unparseable lines are null. */
function parseChunkLines(buf: Buffer): unknown[] {
  return buf
    .toString('utf8')
    .split('\n')
    .filter(l => l.trim().length > 0)
    .map(l => {
      try {
        return JSON.parse(l)
      } catch {
        return null
      }
    })
}

/**
 * The lines above `before` that mention message `id` (the message itself, its reactions, its
 * edits), oldest first, found by reading the file backwards in chunks until the message is found,
 * and on into the thread's archives when the live file does not have it. Empty when there is no
 * such message. `path` is the segment `before` is in (the live file unless a roll left it in an
 * archive); `live` is the thread's live file, which names its archive folder.
 */
export function contextFor(io: Io, path: string, before: number, id: string, live: string = path): unknown[] {
  const found: unknown[] = []
  const segs = [...archivesOf(io, live), live]
  let at = segs.indexOf(path)
  if (at < 0) at = segs.length - 1
  for (let i = at; i >= 0; i--) {
    const file = segs[i]!
    const end = i === at ? before : (io.stat(file)?.size ?? 0)
    if (contextIn(io, file, end, id, found)) break
  }
  return found.reverse()
}

/** One segment of contextFor: pushes the mentions newest first into `found`; true once the message itself is found. */
function contextIn(io: Io, path: string, before: number, id: string, found: unknown[]): boolean {
  let end = before
  let carry: Buffer = Buffer.alloc(0) // the start of a line whose end is already scanned
  const mentions = (r: unknown): boolean => {
    const o = r as { id?: unknown; target?: unknown; direction?: unknown } | null
    return !!o && typeof o === 'object' && (o.target === id || (o.id === id && (o.direction === 'in' || o.direction === 'out')))
  }
  while (end > 0) {
    const start = Math.max(0, end - BACK_CHUNK_BYTES)
    const piece = Buffer.concat([io.read(path, start, end), carry])
    end = start
    let lines = piece
    if (start > 0) {
      const nl = piece.indexOf(10)
      if (nl < 0) {
        carry = piece
        continue
      }
      carry = piece.subarray(0, nl + 1)
      lines = piece.subarray(nl + 1)
    } else carry = Buffer.alloc(0)
    const recs = parseChunkLines(lines)
    for (let i = recs.length - 1; i >= 0; i--) {
      if (!mentions(recs[i])) continue
      found.push(recs[i])
      const o = recs[i] as { id?: unknown; direction?: unknown }
      if (o.id === id && (o.direction === 'in' || o.direction === 'out')) return true
    }
  }
  return false
}

/** Is `id` a message in the thread (the live file, then its archives)? Reads backwards in chunks until it is found. Null when there is no such thread. */
export function threadHasMessage(io: Io, path: string, id: string): boolean | null {
  for (let i = 0; i < 3; i++) { const r = sameFile(io, path, () => ({ v: threadHasMessageOnce(io, path, id) })); if (r) return r.v }
  return threadHasMessageOnce(io, path, id)
}
function threadHasMessageOnce(io: Io, path: string, id: string): boolean | null {
  const st = io.stat(path)
  if (!st && !archivesOf(io, path).length) return null
  const ctx = contextFor(io, path, st?.size ?? 0, id)
  return ctx.some(r => {
    const o = r as { id?: unknown; direction?: unknown }
    return o.id === id && (o.direction === 'in' || o.direction === 'out')
  })
}

/**
 * The stored line of message `id` in the thread (the live file, then its archives), then the lines about it (edits,
 * deletes, reactions), oldest first. Empty when it is not there.
 */
export function threadMessage(io: Io, path: string, id: string): unknown[] {
  const once = () => contextFor(io, path, io.stat(path)?.size ?? 0, id)
  let recs: unknown[] = []
  for (let i = 0; i < 3; i++) { const r = sameFile(io, path, () => ({ v: once() })); if (r) { recs = r.v; break } }
  const at = recs.findIndex(r => (r as { id?: unknown }).id === id)
  return at < 0 ? [] : recs.slice(at)
}

/** Does any line of the thread (the live file, then its archives) contain `needle` (a raw search, read backwards)? */
export function threadHasText(io: Io, path: string, needle: string): boolean {
  for (let i = 0; i < 3; i++) { const r = sameFile(io, path, () => ({ v: threadHasTextOnce(io, path, needle) })); if (r) return r.v }
  return threadHasTextOnce(io, path, needle)
}
function threadHasTextOnce(io: Io, path: string, needle: string): boolean {
  const marker = Buffer.from(needle)
  // The live file first; the archives are only listed when it does not have the text.
  const files = function* (): Generator<string> { yield path; yield* archivesOf(io, path).reverse() }
  for (const file of files()) {
    const st = io.stat(file)
    if (!st) continue
    let end = st.size
    let carry: Buffer = Buffer.alloc(0)
    while (end > 0) {
      const start = Math.max(0, end - BACK_CHUNK_BYTES)
      const piece = Buffer.concat([io.read(file, start, end), carry])
      if (piece.includes(marker)) return true
      carry = piece.subarray(0, Math.min(piece.length, marker.length - 1))
      end = start
    }
  }
  return false
}

export interface Inbound {
  /** Byte offset where this item's line starts and where it ends (just past its newline). */
  start: number
  end: number
  /** What makes it the same item again after a file was replaced (see recordKey); '' = none. */
  key: string
  content: string
  meta: Record<string, string>
}

/** The person fields of a sender, as envelope attributes (person_id, person, role). Only what parseSender kept: a person needs a valid id. */
export function personMeta(s: Sender | undefined): Record<string, string> {
  return { ...(s?.person_id ? { person_id: s.person_id } : {}), ...(s?.person ? { person: s.person } : {}), ...(s?.role ? { role: s.role } : {}), ...(s?.trust ? { trust: s.trust } : {}), ...(s?.agents?.length ? { agents: s.agents.join(',') } : {}) }
}

export interface NewInbound {
  ino: number
  /** Where reading stopped: just past the last whole line. */
  end: number
  items: Inbound[]
  /** The file was replaced (smaller, or a new inode). */
  rescanned: boolean
  /** The replaced file was found to hold the last line read, and reading resumed after it (not from the start). */
  resumed: boolean
  /** The non-blank line count before the place reading started from; null = the state's own count still holds. */
  baseLines: number | null
  /** Set when this read was the end of an archive the live file rolled into: call again for the new live file. */
  more?: boolean
  /** The cursor fields at a place in [from, end]: the line fingerprint (and the id / time marks), and how many non-blank lines were read since reading started. */
  advance(off: number): { last: string | undefined; lines: number; id?: string; ts?: string }
}

/** What to save after reading up to `off`: the cursor (with its line fingerprint) and the old-style line count. */
export function commitCursor(io: Io, dir: string, f: string, state: InboundState, prev: Cursor, got: NewInbound, off: number): boolean {
  const tid = f.replace(/\.jsonl$/, '')
  const a = got.advance(off)
  const before = state.processed[tid]
  state.cursors[tid] = { ino: got.ino, off, ...markFields(a) }
  let base = got.baseLines
  if (base === null) base = state.processed[tid] ?? (prev.off > 0 ? countLines(io, join(dir, f), prev.off) : 0)
  state.processed[tid] = base + a.lines
  // Whether the saved state differs: the cursor moved, or the line count was missing or changed.
  const now = state.cursors[tid]!
  return prev.ino !== got.ino || prev.off !== off || prev.last !== now.last || prev.lastId !== now.lastId || prev.lastTs !== now.lastTs || before !== state.processed[tid]
}

/** Put a thread's cursor at the end of its last whole line (lines already there are not delivered). */
export function resetCursor(io: Io, dir: string, f: string, state: InboundState): void {
  const tid = f.replace(/\.jsonl$/, '')
  const path = join(dir, f)
  // No live file (a roll that has not appended yet): the end of the newest archive. Without a cursor the
  // thread would be read from its oldest archive, which is what a reset must not do.
  const at = io.stat(path) ? path : archivesOf(io, path).at(-1)
  const st = at ? io.stat(at) : null
  if (!at || !st) return
  if (at !== path) {
    const off = wholeEnd(io, at, st.size)
    state.cursors[tid] = { ino: st.ino, off, ...markFields(lastLineInfo(io, at, off)) }
    state.processed[tid] = countLines(io, at, off)
    return
  }
  const off = wholeEnd(io, path, st.size)
  state.cursors[tid] = { ino: st.ino, off, ...markFields(lastLineInfo(io, path, off)) }
  state.processed[tid] = countLines(io, path, off)
}

/**
 * The deliverable items of a thread file from its cursor on, reading only the bytes after it.
 * An item whose key is in `recent` was delivered before (the file was replaced) and is left out.
 * `o` is used only by a thread with archives whose saved place is found nowhere (see startOf).
 */
export function newInbound(
  io: Io, dir: string, f: string, cur: Cursor, recent: readonly string[], log: (s: string) => void = () => {}, processed?: number, o: PlaceOpts = {},
): NewInbound | null {
  // Null when the live file rolled (or was replaced) while it was read: nothing is committed, and the next pass reads it again.
  return sameFile(io, join(dir, f), () => newInboundOnce(io, dir, f, cur, recent, log, processed, o))
}

function newInboundOnce(
  io: Io, dir: string, f: string, cur: Cursor, recent: readonly string[], log: (s: string) => void, processed: number | undefined, o: PlaceOpts,
): NewInbound | null {
  const tid = f.replace(/\.jsonl$/, '')
  const path = join(dir, f)
  const st = io.stat(path)
  const archives = archivesOf(io, path)
  // No archives: exactly as before rolling existed.
  if (!archives.length) return st ? newInboundIn(io, path, tid, path, cur, recent, log, processed) : null
  // The cursor is in the live file, and its last line read is still there. `processed` is never applied
  // to a live file that has archives: after a roll it may count the lines of another segment.
  if (st && st.ino === cur.ino && st.size >= cur.off && endsWithLast(io, path, cur)) return newInboundIn(io, path, tid, path, cur, recent, log)
  const segs = [...archives, ...(st ? [path] : [])]
  let at = locate(io, segs, cur, tid, log)
  if (!at) {
    log(`thread ${tid}: the saved place (byte ${cur.off}${cur.lastId ? `, after message ${cur.lastId}` : ''}) is in no file of the thread any more`)
    const s = startOf(io, tid, segs, { ...o, log: o.log ?? log })
    at = { k: s.k, off: s.off, exact: false }
  }
  // From the cursor's place in segment `at.k` on: the rest of it, then each later segment in order.
  // One segment per call; `more` says a later one is left (the caller calls again).
  for (let k = at.k; k < segs.length; k++) {
    const seg = segs[k]!
    const sst = io.stat(seg)
    if (!sst) return null
    const isLive = seg === path
    const from = k === at.k ? at.off : 0
    // A complete line is left only up to the last newline: a half-written tail is never delivered, so it must not hold the thread here.
    if (!isLive && from >= wholeEnd(io, seg, sst.size)) continue
    // The place's marks: the cursor's own where it was found as it was; else those of the line just before it.
    const marks = k !== at.k
      ? {}
      : at.exact
        ? markFields({ last: cur.last, id: cur.lastId, ts: cur.lastTs })
        : { ...markFields({ id: cur.lastId, ts: cur.lastTs }), ...markFields(lastLineInfo(io, seg, from)) }
    const c: Cursor = { ino: sst.ino, off: from, ...marks }
    const part = newInboundIn(io, seg, tid, path, c, recent, log)
    if (!part) return null
    // The line count: the state's own while still in the cursor's segment at its place, else counted from that segment's start.
    const baseLines = k === at.k ? (at.exact ? part.baseLines : countLines(io, seg, from)) : 0
    return { ...part, baseLines, rescanned: k === at.k && part.rescanned, ...(isLive ? {} : { more: true }) }
  }
  return null // every archive read; no live file yet (the next append makes it)
}

/**
 * Which segment of the thread (`segs`: archives oldest first, then the live file when it is there) the
 * cursor is in, and where, when it is not plainly in the live file. In this order:
 *   1. a segment with its inode AND its last line read ending at its offset (a roll renames, so the
 *      inode goes with the file; an inode alone is not proof: a freed one is reused by a new file);
 *   2. the live file, when its last line read ends at its offset there (the live file copied: a new inode);
 *   3. the archive whose bytes end with that line at the offset (archives copied or restored);
 *   4. the first segment in which that line is found at all (archives, then the live file);
 *   5. the segment with its last message (by id), just after it (the bytes were rewritten: the
 *      thread's history turned on, say, adds fields to each line);
 *   6. the first line at or after its last time (that message is gone too).
 * Oldest first where it can be more than one: a wrong early pick can deliver a line twice (the delivered
 * keys catch that); a wrong late one would skip lines for good. Null when it is in none of them.
 * `exact`: the state's line count still holds at the place.
 */
function locate(io: Io, segs: string[], cur: Cursor, tid: string, log: (s: string) => void): { k: number; off: number; exact: boolean } | null {
  const sts = segs.map(a => io.stat(a))
  const live = segs.length - 1 // the live file when it is there (else the newest archive: looked at twice, harmlessly)
  const fits = (k: number) => !!sts[k] && sts[k]!.size >= cur.off && endsWithLast(io, segs[k]!, cur)
  for (let k = 0; k < segs.length; k++) if (sts[k]?.ino === cur.ino && fits(k)) return { k, off: cur.off, exact: true }
  if (cur.last && cur.off > 0) {
    if (fits(live)) return { k: live, off: cur.off, exact: false }
    for (let k = 0; k < segs.length; k++) if (fits(k)) return { k, off: cur.off, exact: true }
    for (let k = 0; k < segs.length; k++) {
      if (!sts[k]) continue
      const off = resumeAfter(io, segs[k]!, sts[k]!.size, cur.off, cur.last)
      if (off !== null) return { k, off, exact: false }
    }
  }
  if (cur.lastId) {
    const id = cur.lastId
    for (let k = segs.length - 1; k >= 0; k--) {
      if (!sts[k]) continue
      let off: number | null = null
      scanBack(io, segs[k]!, sts[k]!.size, (rec, end) => {
        const r = rec as { direction?: unknown; id?: unknown } | null
        if (!r || typeof r !== 'object' || r.id !== id || (r.direction !== 'in' && r.direction !== 'out')) return false
        off = end
        return true
      })
      if (off !== null) {
        log(`thread ${tid}: the saved place was not found by its bytes (rewritten?); resuming after message ${id} in ${basename(segs[k]!)}`)
        return { k, off, exact: false }
      }
    }
  }
  const since = cur.lastTs ? Date.parse(cur.lastTs) : NaN
  if (Number.isFinite(since)) {
    for (let k = 0; k < segs.length; k++) {
      if (!sts[k]) continue
      const off = firstAtOrAfter(io, segs[k]!, sts[k]!.size, since)
      if (off !== null) {
        log(`thread ${tid}: the saved place was not found by its bytes${cur.lastId ? ` or its last message (${cur.lastId})` : ''}; resuming at the first line at or after ${cur.lastTs} in ${basename(segs[k]!)}`)
        return { k, off, exact: false }
      }
    }
  }
  return null
}

/** The offset where the first whole line with a time at or after `since` starts in `path`; null when there is none. */
function firstAtOrAfter(io: Io, path: string, size: number, since: number): number | null {
  const buf = io.read(path, 0, size)
  let pos = 0
  while (pos < buf.length) {
    const nl = buf.indexOf(10, pos)
    if (nl < 0) break
    const text = buf.subarray(pos, nl).toString('utf8')
    if (text.trim()) {
      try {
        const t = Date.parse(String((JSON.parse(text) as { ts?: unknown })?.ts ?? ''))
        if (Number.isFinite(t) && t >= since) return pos
      } catch {}
    }
    pos = nl + 1
  }
  return null
}

/** newInbound for one segment file `path` of the thread `tid` whose live file is `live`. */
function newInboundIn(
  io: Io, path: string, tid: string, live: string, cur: Cursor, recent: readonly string[], log: (s: string) => void, processed?: number,
): NewInbound | null {
  const f = basename(path)
  const st = io.stat(path)
  if (!st) return null
  // A same inode is not proof (a freed inode can be reused by a replacement file): the saved last line must still end at the offset.
  const rescanned = st.ino !== cur.ino || st.size < cur.off || !endsWithLast(io, path, cur)
  let from = cur.off
  let resumed = false
  let baseLines: number | null = null
  let fromLast = cur.last
  // The id / time marks at `from` (see Cursor): carried on until a line read sets them.
  let fromMark: { id?: string; ts?: string } = { id: cur.lastId, ts: cur.lastTs }
  if (rescanned) {
    // Replaced: resume after the last line read if the new file still has it, else read it all again (deduped by key).
    const at = cur.last ? resumeAfter(io, path, st.size, cur.off, cur.last) : null
    if (at !== null) {
      from = at
      resumed = true
      baseLines = countLines(io, path, at)
    } else if (typeof processed === 'number' && processed > 0) {
      // The last line read is gone (changed): resume after as many whole lines as were read before.
      const r = offsetAfterLines(io, path, st.size, processed)
      from = r.off
      baseLines = r.count
      const info = lastLineInfo(io, path, from)
      fromLast = info.last
      fromMark = { id: info.id, ts: info.ts }
    } else {
      from = 0
      baseLines = 0
      fromLast = undefined
      fromMark = {}
    }
  }
  const idle = (end: number): NewInbound => ({ ino: st.ino, end, items: [], rescanned, resumed, baseLines, advance: () => ({ last: fromLast, lines: 0, ...fromMark }) })
  if (st.size === from) return idle(from)
  let buf = io.read(path, from, st.size)
  const lastNl = buf.lastIndexOf(10)
  if (lastNl < 0) return idle(from) // a half-written line: wait for it
  buf = buf.subarray(0, lastNl + 1)
  const end = from + buf.length

  // The lines, with where each starts.
  const raw: { start: number; end: number; text: string }[] = []
  let pos = 0
  while (pos < buf.length) {
    const nl = buf.indexOf(10, pos)
    const text = buf.subarray(pos, nl).toString('utf8')
    if (text.trim().length > 0) raw.push({ start: from + pos, end: from + nl + 1, text })
    pos = nl + 1
  }
  const parsed = raw.map(l => {
    try {
      return JSON.parse(l.text) as unknown
    } catch (e) {
      log(`skipping unparseable line at byte ${l.start} in ${f}: ${e}`)
      return null
    }
  })

  // A human's reaction is delivered as a note at its line. It needs its target's text and what
  // came before: the lines about that message above the new bytes, found by reading backwards.
  const notes = new Map<number, { text: string; ts: string; target: string; sender: Record<string, unknown> }>()
  if (raw.some(l => l.text.includes('"reaction"'))) {
    const targets = new Set<string>()
    for (const r of parsed) {
      const o = r as { kind?: unknown; target?: unknown } | null
      if (o && o.kind === 'reaction' && typeof o.target === 'string') targets.add(o.target)
    }
    const above: unknown[] = []
    for (const t of targets) above.push(...contextFor(io, path, from, t, live))
    const records = [...above, ...parsed.map(r => r ?? {})]
    for (const d of reactionDeliveries(records, above.length)) notes.set(d.index - above.length, d)
  }

  const items: Inbound[] = []
  for (let k = 0; k < raw.length; k++) {
    const rec = parsed[k] as any
    if (rec === null) continue
    const { start, end: lend } = raw[k]!
    const key = recordKey(rec, start, raw[k]!.text)
    const push = (content: string, meta: Record<string, string>) => {
      if (key && recent.includes(key)) return
      items.push({ start, end: lend, key, content, meta })
    }
    const note = notes.get(k)
    if (note) {
      const rs = parseSender(note.sender)
      push(note.text, { id: `reaction-${note.target}-${start}`, ts: note.ts, thread: tid, kind: 'reaction', reaction_to: note.target, ...(rs?.device ? { device: rs.device } : {}), ...(rs?.via ? { via: rs.via } : {}), ...(rs?.auth ? { auth: rs.auth } : {}), ...(rs?.device_id ? { device_id: rs.device_id } : {}), ...personMeta(rs) })
      continue
    }
    if (isEdit(rec)) {
      const host = fromHost(rec)
      push(hostNote(host) + editNote(rec.target, rec.text), { id: `edit-${rec.target}-${start}`, ts: String(rec.ts ?? ''), thread: tid, kind: 'edit', reply_to: rec.target, ...(host ? { from_host: host } : {}) })
      continue
    }
    if (isDelete(rec)) {
      const host = fromHost(rec)
      push(hostNote(host) + deleteNote(rec.target), { id: `delete-${rec.target}-${start}`, ts: String(rec.ts ?? ''), thread: tid, kind: 'delete', reply_to: rec.target, ...(host ? { from_host: host } : {}) })
      continue
    }
    if (rec?.direction !== 'in') continue // "out" lines are our own replies; reaction/edit/delete lines have no direction
    const host = fromHost(rec)
    const surface = parseSurface(rec.surface)
    // Who sent it, as the server worked it out when the line was stored (access/sender.ts); cleaned again here.
    // Where an outside app said it was written: claimed by that app, cleaned again here, kept apart from the sender's attributes.
    const source = readSource(rec.source)
    const sender = parseSender({ device: rec.device, via: rec.via, auth: rec.auth, device_id: rec.device_id, person_id: rec.person_id, person: rec.person, role: rec.role, trust: rec.trust, agents: rec.agents })
    // A reply: the bot is told which message it answers, so it needs no lookup. The target is found
    // above this line (its edits too), reading backwards, not by reading the whole thread.
    let quote = ''
    if (rec.replyTo !== undefined && typeof rec.replyTo === 'string') {
      const inBatch = parsed.slice(0, k).filter(r => {
        const o = r as { id?: unknown; target?: unknown } | null
        return !!o && (o.id === rec.replyTo || o.target === rec.replyTo)
      })
      // The target is in this batch: nothing above it can be about it, so no reading above.
      const inBatchHasIt = inBatch.some(r => {
        const o = r as { id?: unknown; direction?: unknown }
        return o.id === rec.replyTo && (o.direction === 'in' || o.direction === 'out')
      })
      const above = inBatchHasIt ? [] : contextFor(io, path, from, rec.replyTo, live)
      quote = replyNoteFor(applyEditsToRecords([...above, ...inBatch]), rec)
    }
    push(hostNote(host) + quote + String(rec.text ?? ''), { id: String(rec.id ?? ''), ts: String(rec.ts ?? ''), thread: tid, ...(host ? { from_host: host } : {}), ...(surface ? { surface } : {}), ...(sender?.device ? { device: sender.device } : {}), ...(sender?.via ? { via: sender.via } : {}), ...(sender?.auth ? { auth: sender.auth } : {}), ...(sender?.device_id ? { device_id: sender.device_id } : {}), ...personMeta(sender), ...sourceMeta(source), ...(quote ? { reply_to: String(rec.replyTo) } : {}) })
  }
  const advance = (off: number): { last: string | undefined; lines: number; id?: string; ts?: string } => {
    let last = fromLast
    let lines = 0
    const mark = { ...fromMark }
    for (let k = 0; k < raw.length; k++) {
      const l = raw[k]!
      if (l.end > off) break
      lines++
      last = fingerprint(buf.subarray(l.start - from, l.end - from - 1))
      Object.assign(mark, markOf(parsed[k]))
    }
    return { last, lines, ...(mark.id ? { id: mark.id } : {}), ...(mark.ts ? { ts: mark.ts } : {}) }
  }
  return { ino: st.ino, end, items, rescanned, resumed, baseLines, advance }
}

/** The end of the last whole line of a file of `size` bytes (a half-written last line is left out). */
export function wholeEnd(io: Io, path: string, size: number): number {
  let end = size
  while (end > 0) {
    const start = Math.max(0, end - BACK_CHUNK_BYTES)
    const nl = io.read(path, start, end).lastIndexOf(10)
    if (nl >= 0) return start + nl + 1
    end = start
  }
  return 0
}
