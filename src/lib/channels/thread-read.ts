// Reading a web chat thread without reading all of it (SYA-455, docs/design/history-at-scale.md 2.1).
//
// A thread file is append-only JSONL: messages, and later in the file the reaction / edit / delete
// lines that change them. Reading "the newest 50" or "the page before this message" used to mean
// reading from the end until the page was in view, and a long scroll back paid that again for every
// page. Here each thread gets an OVERLAY, built on TranscriptCache (so it only ever takes in the
// bytes appended since its last look):
//   - id -> where that message's line starts (byte offset), and whether it is the person's;
//   - the reaction and delete lines by target id, and where each edit line is (its text stays on
//     disk and is read when a page needs it). No message text is kept in memory.
// A page is then: read backwards from a byte offset, fold in the changes of the messages found.
// Its cost is the bytes of the page, plus whatever was appended since the overlay last looked.
//
// The cursor is opaque to clients: { seg, off, id }, the place of the OLDEST message of the page
// just given. `seg` is 0 (the live file) until the thread is split into segments. A cursor whose
// line no longer starts with that id (the file was replaced or rewritten) is not trusted: the id
// is looked up again, and when that fails the page is found by reading from the end (searchPage).
// `before=<id>` keeps working and uses the overlay's offset when it has one.

import { TranscriptCache, nodeTranscriptFs, type TranscriptFold, type TranscriptFs, type TranscriptHandle } from '../claude/transcript-cache.ts'
import { foldThread, isMessageLine, isReactionLine, type FoldableMessage } from './chat-reactions.ts'
import { isDeleteLine, isEditLine } from './chat-edits.ts'

const NL = 10

/** A change to a message, kept in the overlay: a reaction or delete line itself (small), or where an edit line lies. */
type Change = { rec: unknown } | { off: number }

export interface Overlay {
  /** message id -> `off * 2 + 1` when the person's ("in"), `off * 2` otherwise. A line with no id is keyed `#<off>`. */
  offs: Map<string, number>
  /** target id -> its reaction / edit / delete lines, in file order. */
  changes: Map<string, Change[]>
  /** Ids that have a delete line (honoured only for the person's messages). */
  deleted: Set<string>
}

const offOf = (packed: number): number => Math.floor(packed / 2)
const isIn = (packed: number): boolean => packed % 2 === 1

const overlayFold: TranscriptFold<Overlay> = {
  init: () => ({ offs: new Map(), changes: new Map(), deleted: new Set() }),
  // Message text is never kept: it is cut to a few bytes before it is even decoded.
  clipStrings: 512,
  line(o, text, _ctx, at) {
    let rec: unknown
    try { rec = JSON.parse(text) } catch { return }
    const add = (target: string, c: Change) => {
      const list = o.changes.get(target)
      if (list) list.push(c)
      else o.changes.set(target, [c])
    }
    if (isReactionLine(rec)) add(rec.target, { rec })
    else if (isEditLine(rec)) add(rec.target, { off: at })
    else if (isDeleteLine(rec)) {
      add(rec.target, { rec })
      // By target id, even when that message is not known yet (a delete line may come first); the
      // readers only honour it for the person's messages.
      o.deleted.add(rec.target)
    } else if (isMessageLine(rec)) {
      const id = (rec as { id?: unknown }).id
      const key = typeof id === 'string' && id ? id : `#${at}`
      // A repeated id keeps its FIRST place (what an anchor and the oldest-message walk expect).
      if (!o.offs.has(key)) o.offs.set(key, at * 2 + (rec.direction === 'in' ? 1 : 0))
    }
  },
  // Rough: an entry of the id map, and a change line.
  weight: o => o.offs.size * 100 + [...o.changes.values()].reduce((n, l) => n + l.length * 160, 0),
}

/** How a page asks: `cursor` (from the page before) wins over `before` (a message id). */
export interface PageQuery {
  cursor?: string
  before?: string
  limit: number
}
export interface Page<M> {
  messages: M[]
  hasMore: boolean
  /** Opaque: pass it back as `cursor` to read the page before this one. Absent on an empty page. */
  cursor?: string
}

export interface ThreadReaderOpts {
  fs?: TranscriptFs
  /** Read size going backwards, and the overlay's streaming read. */
  chunkBytes?: number
  maxFiles?: number
  maxWeight?: number
}

interface CursorBody { seg: number; off: number; id: string }

export function encodeCursor(c: CursorBody): string {
  return Buffer.from(JSON.stringify(c)).toString('base64url')
}
export function decodeCursor(s: string | undefined): CursorBody | null {
  if (!s || s.length > 400) return null
  try {
    const c = JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as Partial<CursorBody>
    if (c && typeof c.seg === 'number' && typeof c.off === 'number' && typeof c.id === 'string' && Number.isInteger(c.off) && c.off >= 0) return c as CursorBody
  } catch { /* not ours */ }
  return null
}

/** One line read backwards, newest first. */
interface BackLine { off: number; bytes: Buffer }

async function readFully(h: TranscriptHandle, buf: Buffer, at: number): Promise<number> {
  let got = 0
  while (got < buf.length) {
    const n = await h.read(buf.subarray(got), at + got)
    if (n <= 0) break
    got += n
  }
  return got
}

export class ThreadReader {
  private readonly cache: TranscriptCache<Overlay>
  private readonly fs: TranscriptFs
  readonly chunkBytes: number

  constructor(opts: ThreadReaderOpts = {}) {
    this.fs = opts.fs ?? nodeTranscriptFs
    this.chunkBytes = opts.chunkBytes ?? 256 * 1024
    this.cache = new TranscriptCache(overlayFold, {
      fs: this.fs,
      maxFiles: opts.maxFiles ?? 512,
      maxWeight: opts.maxWeight ?? 32 * 1024 * 1024,
      chunkBytes: 1024 * 1024,
    })
  }

  /** The thread's overlay, brought up to date (only the appended bytes are read), or null when there is no such file. */
  overlay(file: string): Promise<Overlay | null> {
    return this.cache.read(file, undefined)
  }

  /** Complete lines are folded up to here; the rest of the file is a write in progress. */
  foldedTo(file: string): number {
    return this.cache.offsetOf(file) ?? 0
  }

  /** Is there a message with this id (a deleted one is not)? */
  async has(file: string, id: string): Promise<boolean> {
    const o = await this.overlay(file)
    if (!o) return false
    const p = o.offs.get(id) ?? (await this.tail(file))?.get(id)
    return p !== undefined && !(isIn(p) && o.deleted.has(id))
  }

  /**
   * The last line when it is complete JSON but has no newline yet (the overlay folds whole lines
   * only): id -> packed place, like the overlay's. Null when there is none, or it does not parse
   * (a write in progress stays hidden).
   */
  private async tail(file: string): Promise<Map<string, number> | null> {
    const t = await this.tailLine(file)
    return t ? new Map([[t.key, t.packed]]) : null
  }

  private async tailLine(file: string): Promise<{ key: string; packed: number; rec: FoldableMessage } | null> {
    const from = this.foldedTo(file)
    let h: TranscriptHandle | null = null
    try {
      const size = (await this.fs.stat(file)).size
      if (size <= from || size - from > 8 * 1024 * 1024) return null
      h = await this.openOrNull(file)
      if (!h) return null
      const buf = Buffer.allocUnsafe(size - from)
      if ((await readFully(h, buf, from)) !== buf.length) return null
      const rec = parse(buf)
      if (!isMessageLine(rec)) return null
      const id = (rec as { id?: unknown }).id
      return { key: typeof id === 'string' && id ? id : `#${from}`, packed: from * 2 + (rec.direction === 'in' ? 1 : 0), rec }
    } catch { return null } finally { await h?.close() }
  }

  /** The identity (inode) of the file now, or null when it is not there. */
  async identity(file: string): Promise<number | null> {
    try { return (await this.fs.stat(file)).ino } catch { return null }
  }

  /**
   * The first message of the agent's ("out", not a harness notice) after the line of message `id`,
   * read forward from there, at most `maxBytes`. For the receipt of a page's last message, whose
   * answer lies past the page. Null when there is none in reach.
   */
  async outAfter(file: string, id: string, maxBytes = 1024 * 1024): Promise<{ id?: string; direction: 'out'; ts: string; undelivered?: unknown } | null> {
    const o = await this.overlay(file)
    const p = o?.offs.get(id)
    if (p === undefined) return null
    const h = await this.openOrNull(file)
    if (!h) return null
    try {
      const size = (await this.fs.stat(file)).size
      let hit: { id?: string; direction: 'out'; ts: string; undelivered?: unknown } | null = null
      await this.forward(h, offOf(p), Math.min(size, offOf(p) + maxBytes), (off, bytes) => {
        if (hit || off === offOf(p)) return
        const r = parse(bytes)
        if (isMessageLine(r) && r.direction === 'out' && !(r as { undelivered?: unknown }).undelivered) hit = r as never
      })
      return hit
    } finally {
      await h.close()
    }
  }

  /**
   * One message by id, folded with its own reactions / edits / delete (what `readThread(…, 0)`
   * would show for it), reading only that line: overlay id -> offset -> one line. Null when there
   * is no such live message as far as the overlay can tell, or the line at its offset is not that
   * message any more (the file changed under it); a write path then falls back to the whole read
   * before it answers "not found". The overlay is brought up to date first, so an id appended
   * since its last look is found here.
   */
  async lookup<M extends FoldableMessage>(file: string, id: string): Promise<{ msg: M; off: number } | null> {
    const o = await this.overlay(file)
    if (!o) return null
    let p = o.offs.get(id)
    let rec: unknown
    let h: TranscriptHandle | null = null
    try {
      if (p === undefined) {
        const t = await this.tailLine(file)
        if (!t || t.key !== id) return null
        p = t.packed
        rec = t.rec
      }
      if (isIn(p) && o.deleted.has(id)) return null
      if (rec === undefined) {
        h = await this.openOrNull(file)
        if (!h) return null
        rec = await this.lineAt(h, offOf(p))
        if (!isMessageLine(rec) || (rec as { id?: unknown }).id !== id) return null
      }
      h ??= await this.openOrNull(file)
      if (!h) return null
      const records: unknown[] = [rec]
      for (const c of o.changes.get(id) ?? []) {
        if ('rec' in c) records.push(c.rec)
        else { const e = await this.lineAt(h, c.off); if (e !== undefined) records.push(e) }
      }
      const msg = foldThread<M>(records)[0]
      return msg ? { msg, off: offOf(p) } : null
    } finally {
      await h?.close()
    }
  }

  /**
   * Has the person said anything (a live "in" message) after the line of message `id`? Read
   * forward from that line. Null when `id` is not known to the overlay.
   */
  async inAfter(file: string, id: string): Promise<boolean | null> {
    const o = await this.overlay(file)
    const p = o?.offs.get(id)
    if (!o || p === undefined) return null
    const h = await this.openOrNull(file)
    if (!h) return null
    try {
      const size = (await this.fs.stat(file)).size
      let hit = false
      await this.forward(h, offOf(p), size, (off, bytes) => {
        if (hit || off === offOf(p)) return
        const r = parse(bytes)
        if (!isMessageLine(r) || r.direction !== 'in') return
        const rid = (r as { id?: unknown }).id
        if (typeof rid === 'string' && o.deleted.has(rid)) return
        hit = true
      }, true)
      return hit
    } finally {
      await h.close()
    }
  }

  /**
   * What a thread list shows of a thread without reading it: the first message with words (as
   * edited), the newest message's time, and how many messages are shown. Only the lines of those
   * two messages are read. Null when the first words are not within the first few messages (the
   * caller reads the whole thread then).
   */
  async summary<M extends FoldableMessage & { text: string }>(file: string, titleOf: (m: M) => string | null): Promise<{ title: string | null; lastTs: string | null; count: number } | null> {
    const o = await this.overlay(file)
    if (!o) return { title: null, lastTs: null, count: 0 }
    const h = await this.openOrNull(file)
    if (!h) return null
    try {
      let count = 0
      let lastP: number | undefined
      const live: number[] = []
      for (const [id, p] of o.offs) {
        if (isIn(p) && o.deleted.has(id)) continue
        count++
        lastP = p
        if (live.length < 32) live.push(p)
      }
      const t = await this.tailLine(file)
      if (t && !o.offs.has(t.key) && !(isIn(t.packed) && o.deleted.has(t.key))) { count++; lastP = undefined }
      let title: string | null = null
      if (count) {
        for (const p of live) {
          const m = await this.messageAt<M>(h, o, offOf(p))
          if (!m) return null
          title = titleOf(m)
          if (title !== null) break
        }
        if (title === null && count > live.length) return null
      }
      let lastTs: string | null = null
      if (count) {
        const rec = lastP === undefined ? t!.rec : await this.lineAt(h, offOf(lastP))
        if (!isMessageLine(rec)) return null
        lastTs = ((rec as { ts?: string }).ts ?? null)
      }
      return { title, lastTs, count }
    } finally {
      await h.close()
    }
  }

  /** The message whose line starts at `off`, folded with its changes; null when that is not a message line. */
  private async messageAt<M extends FoldableMessage>(h: TranscriptHandle, o: Overlay, off: number): Promise<M | null> {
    const rec = await this.lineAt(h, off)
    if (!isMessageLine(rec)) return null
    const id = (rec as { id?: unknown }).id
    const records: unknown[] = [rec]
    for (const c of (typeof id === 'string' ? o.changes.get(id) : undefined) ?? []) {
      if ('rec' in c) records.push(c.rec)
      else { const e = await this.lineAt(h, c.off); if (e !== undefined) records.push(e) }
    }
    return foldThread<M>(records)[0] ?? null
  }

  /**
   * One page, oldest first: up to `limit` messages ending just before the cursor (or the message
   * `before`), or the newest ones with neither. Each has its reactions, edits and deletes folded in.
   * An unknown `before` / cursor id gives an empty page, as it always did.
   */
  async page<M extends FoldableMessage>(file: string, q: PageQuery): Promise<Page<M>> {
    const o = await this.overlay(file)
    if (!o) return { messages: [], hasMore: false }
    const h = await this.openOrNull(file)
    if (!h) return { messages: [], hasMore: false }
    try {
      const size = (await this.fs.stat(file)).size
      let end = size
      let trailingPartial = true
      const cursor = decodeCursor(q.cursor)
      const anchor = cursor ? cursor.id : q.before
      if (anchor !== undefined) {
        let at: number | null = null
        // The cursor's own offset, when the line there still is that message.
        if (cursor && cursor.seg === 0 && (await this.idAt(h, cursor.off, size)) === cursor.id) at = cursor.off
        // Else the overlay's offset for the id (a stale cursor, or a plain before=<id>).
        if (at === null) {
          const p = o.offs.get(anchor) ?? (await this.tail(file))?.get(anchor)
          if (p === undefined) return { messages: [], hasMore: false }
          if ((await this.idAt(h, offOf(p), size)) === anchor) at = offOf(p)
        }
        // The overlay is wrong about the file (it was replaced under us): find the page from the end.
        if (at === null) return this.searchPage<M>(h, size, anchor, q.limit)
        end = at
        trailingPartial = false
      }
      return await this.pageFrom<M>(h, o, end, trailingPartial, q.limit)
    } finally {
      await h.close()
    }
  }

  /** The newest `limit` messages, folded: what `readThread` has always answered, without reading the whole file. */
  async newest<M extends FoldableMessage>(file: string, limit: number): Promise<M[]> {
    return (await this.page<M>(file, { limit })).messages
  }

  /**
   * The messages from `before` messages before the message `id` (the message itself included) to
   * the end of the thread, folded; null when there is no such message. A caller that keeps a
   * position (the talk journal, the switch check) reads only what came after it.
   */
  async since<M extends FoldableMessage>(file: string, id: string, before = 0): Promise<M[] | null> {
    const o = await this.overlay(file)
    const p = o?.offs.get(id) ?? (o ? (await this.tail(file))?.get(id) : undefined)
    if (!o || p === undefined) return null
    const h = await this.openOrNull(file)
    if (!h) return null
    try {
      const size = (await this.fs.stat(file)).size
      let start = offOf(p)
      if (before > 0) {
        let seen = 0
        for await (const l of this.linesBack(h, start, false)) {
          const rec = parse(l.bytes)
          if (!isMessageLine(rec)) continue
          start = l.off
          if (++seen >= before) break
        }
      }
      const records: unknown[] = []
      await this.forward(h, start, size, (_off, bytes) => { const r = parse(bytes); if (r !== undefined) records.push(r) }, true)
      return foldThread<M>(records)
    } finally {
      await h.close()
    }
  }

  /**
   * The raw message lines appended after byte `from` (a complete-line position), for a long poll
   * that watches for an answer. Reads only [from, end of file); returns where it got to.
   */
  async appended(file: string, from: number, ino?: number): Promise<{ records: unknown[]; next: number } | null> {
    let size: number
    try {
      const st = await this.fs.stat(file)
      size = st.size
      if (ino !== undefined && st.ino !== ino) return null // another file now (a rewrite): the bytes before `from` are not the ones we saw
    } catch { return null }
    if (size < from) return null // shorter than where we were: replaced
    if (size === from) return { records: [], next: from }
    const h = await this.openOrNull(file)
    if (!h) return null
    try {
      const records: unknown[] = []
      const next = await this.forward(h, from, size, (_off, bytes) => { const r = parse(bytes); if (r !== undefined) records.push(r) })
      return { records, next }
    } finally {
      await h.close()
    }
  }

  // -- internals -------------------------------------------------------------------------------

  private async openOrNull(file: string): Promise<TranscriptHandle | null> {
    try { return await this.fs.open(file) } catch { return null }
  }

  /** The id of the message line that starts at `off`, or null when there is none (or no line there). */
  private async idAt(h: TranscriptHandle, off: number, size: number): Promise<string | null> {
    if (off >= size) return null
    let want = 4096
    for (;;) {
      const len = Math.min(want, size - off)
      const buf = Buffer.allocUnsafe(len)
      const got = await readFully(h, buf, off)
      const nl = buf.subarray(0, got).indexOf(NL)
      if (nl !== -1 || off + got >= size || want >= 8 * 1024 * 1024) {
        const rec = parse(buf.subarray(0, nl === -1 ? got : nl))
        if (!isMessageLine(rec)) return null
        const id = (rec as { id?: unknown }).id
        return typeof id === 'string' && id ? id : `#${off}`
      }
      want *= 4
    }
  }

  /** Lines of [from, to) in file order, whole ones only; the position after the last whole line. */
  private async forward(h: TranscriptHandle, from: number, to: number, each: (off: number, bytes: Buffer) => void, withPartial = false): Promise<number> {
    let pos = from
    let carry: Buffer = Buffer.alloc(0)
    let carryAt = from
    while (pos < to) {
      const buf = Buffer.allocUnsafe(Math.min(this.chunkBytes, to - pos))
      const got = await readFully(h, buf, pos)
      if (got <= 0) break
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, got)]) : buf.subarray(0, got)
      let at = 0
      for (let nl = data.indexOf(NL); nl !== -1; nl = data.indexOf(NL, at)) {
        if (nl > at) each(carryAt + at, data.subarray(at, nl))
        at = nl + 1
      }
      carry = Buffer.from(data.subarray(at))
      carryAt += at
      pos += got
    }
    // A last line with no newline: only for a caller that does not keep the position, and only when it is whole JSON.
    if (withPartial && carry.length && parse(carry) !== undefined) each(carryAt, carry)
    return carryAt
  }

  /** Lines before `end`, newest first, read in chunks. `end` must be a line start (or the file's size, with `trailingPartial`: a last line that has no newline yet is skipped). */
  private async *linesBack(h: TranscriptHandle, end: number, trailingPartial: boolean): AsyncGenerator<BackLine> {
    let pos = end
    let carry: Buffer = Buffer.alloc(0)
    let drop = false // the unterminated last line: shown only when it parses
    let first = trailingPartial
    while (pos > 0) {
      const start = Math.max(0, pos - this.chunkBytes)
      const buf = Buffer.allocUnsafe(pos - start)
      if ((await readFully(h, buf, start)) !== buf.length) return
      pos = start
      const data = carry.length ? Buffer.concat([buf, carry]) : buf
      if (first) { drop = data[data.length - 1] !== NL; first = false }
      let hi = data.length
      for (let nl = hi > 0 ? data.lastIndexOf(NL, hi - 1) : -1; nl !== -1; nl = hi > 0 ? data.lastIndexOf(NL, hi - 1) : -1) {
        const seg = data.subarray(nl + 1, hi)
        if (seg.length) {
          if (drop) { drop = false; if (parse(seg) !== undefined) yield { off: start + nl + 1, bytes: seg } }
          else yield { off: start + nl + 1, bytes: seg }
        }
        hi = nl
      }
      if (start === 0) {
        if (hi > 0 && (!drop || parse(data.subarray(0, hi)) !== undefined)) yield { off: 0, bytes: data.subarray(0, hi) }
        return
      }
      carry = Buffer.from(data.subarray(0, hi))
    }
  }

  private async pageFrom<M extends FoldableMessage>(h: TranscriptHandle, o: Overlay, end: number, trailingPartial: boolean, limit: number): Promise<Page<M>> {
    const found: { rec: FoldableMessage; off: number }[] = [] // newest first
    for await (const l of this.linesBack(h, end, trailingPartial)) {
      const rec = parse(l.bytes)
      if (!isMessageLine(rec)) continue
      const id = (rec as { id?: unknown }).id
      if (rec.direction === 'in' && typeof id === 'string' && o.deleted.has(id)) continue
      found.push({ rec, off: l.off })
      if (found.length >= limit) break
    }
    if (!found.length) return { messages: [], hasMore: false }
    found.reverse()
    const records: unknown[] = found.map(f => f.rec)
    for (const f of found) {
      const id = (f.rec as { id?: unknown }).id
      for (const c of (typeof id === 'string' ? o.changes.get(id) : undefined) ?? []) {
        if ('rec' in c) records.push(c.rec)
        else {
          const e = await this.lineAt(h, c.off)
          if (e !== undefined) records.push(e)
        }
      }
    }
    const messages = foldThread<M>(records)
    const oldest = found[0]!
    const oldestId = (oldest.rec as { id?: unknown }).id
    return {
      messages,
      hasMore: this.firstLive(o) < oldest.off,
      cursor: encodeCursor({ seg: 0, off: oldest.off, id: typeof oldestId === 'string' && oldestId ? oldestId : `#${oldest.off}` }),
    }
  }

  /** Where the oldest message that is still shown starts. Walks only past deleted ones at the front. */
  private firstLive(o: Overlay): number {
    for (const [id, p] of o.offs) if (!(isIn(p) && o.deleted.has(id))) return offOf(p)
    return Infinity
  }

  private async lineAt(h: TranscriptHandle, off: number): Promise<unknown> {
    let want = 4096
    for (;;) {
      const buf = Buffer.allocUnsafe(want)
      const got = await readFully(h, buf, off)
      const nl = buf.subarray(0, got).indexOf(NL)
      if (nl !== -1 || got < want || want >= 8 * 1024 * 1024) return parse(buf.subarray(0, nl === -1 ? got : nl))
      want *= 4
    }
  }

  /**
   * The fallback when no offset can be trusted: read from the end, doubling, until the anchor is in
   * view (the way a page has always been found). Reactions after the anchor are in view too.
   */
  private async searchPage<M extends FoldableMessage>(h: TranscriptHandle, size: number, anchor: string, limit: number): Promise<Page<M>> {
    for (let bytes = 64 * 1024; ; bytes *= 2) {
      const start = Math.max(0, size - bytes)
      const buf = Buffer.allocUnsafe(size - start)
      if ((await readFully(h, buf, start)) !== buf.length) return { messages: [], hasMore: false }
      const lines = splitLines(buf)
      if (start > 0) lines.shift() // starts mid-line
      const records: unknown[] = []
      for (const l of lines) { const r = parse(l); if (r !== undefined) records.push(r) }
      const all = foldThread<M>(records)
      const end = all.findIndex(m => m.id === anchor)
      if (end < 0) {
        if (start > 0) continue
        return { messages: [], hasMore: false }
      }
      if (end < limit && start > 0) continue
      const messages = all.slice(Math.max(0, end - limit), end)
      return { messages, hasMore: end > limit || start > 0 }
    }
  }
}

function splitLines(buf: Buffer): Buffer[] {
  const out: Buffer[] = []
  let at = 0
  for (let nl = buf.indexOf(NL); nl !== -1; nl = buf.indexOf(NL, at)) {
    if (nl > at) out.push(buf.subarray(at, nl))
    at = nl + 1
  }
  if (at < buf.length) out.push(buf.subarray(at))
  return out
}

function parse(bytes: Buffer): unknown {
  try { return JSON.parse(bytes.toString('utf8')) } catch { return undefined }
}

/** The reader the daemon uses. Tests make their own with an injected fs. */
export const threadReader = new ThreadReader()
