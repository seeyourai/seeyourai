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
// just given. `seg` counts back from the live file: 0 is the live file, 1 the newest archive
// (<id>.archive/*.jsonl in name order, lib/core/segments.ts), 2 the one before it. A thread is its
// archives then its live file; a page that reaches the start of a segment goes on into the one
// before, and the live file's reactions / edits / deletes apply to messages in archives. A cursor whose
// line no longer starts with that id (the file was replaced or rewritten) is not trusted: the id
// is looked up again, and when that fails the page is found by reading from the end (searchPage).
// `before=<id>` keeps working and uses the overlay's offset when it has one.

import { TranscriptCache, nodeTranscriptFs, type TranscriptFold, type TranscriptFs, type TranscriptHandle } from '../claude/transcript-cache.ts'
import { foldThread, isMessageLine, isReactionLine, type FoldableMessage } from './chat-reactions.ts'
import { isDeleteLine, isEditLine } from './chat-edits.ts'
import type { HistoryIndex } from './history-index.ts'
import { listSegments, parseSegmentMeta, segmentMetaPath, type SegmentMeta } from '../core/segments.ts'

/** How many times a read is done again when the thread rolled while it was read (ThreadReader.withView). */
const VIEW_TRIES = 3

/** A folder whose mtime is younger than this is listed again rather than cached (racy mtime ticks). */
const RACY_MS = 2000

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

/** One call's view of a thread: its segment files (archives in name order, then the live file when it exists), with overlays loaded as they are needed. */
class View {
  readonly ovs: (Overlay | undefined)[]
  private readonly hs = new Map<number, TranscriptHandle | null>()
  private readonly sizes = new Map<number, number>()

  constructor(private readonly rd: ThreadReader, readonly files: string[]) {
    this.ovs = files.map(() => undefined)
  }

  get last(): number { return this.files.length - 1 }

  /** Segment `i`'s overlay (an archive's is built once and kept: it never changes). */
  async ov(i: number): Promise<Overlay> {
    let o = this.ovs[i]
    if (!o) o = this.ovs[i] = (await this.rd.load(this.files[i]!)) ?? overlayFold.init()
    return o
  }

  /** Segments `i` to the newest: a change to a message lies in its own segment or a later one. */
  async from(i: number): Promise<void> {
    for (let j = this.last; j >= i; j--) await this.ov(j)
  }

  /** Has a delete line (in segment `i` or later, all loaded) for this id? */
  deleted(id: string, i: number): boolean {
    for (let k = i; k <= this.last; k++) if (this.ovs[k]?.deleted.has(id)) return true
    return false
  }

  async handle(i: number): Promise<TranscriptHandle | null> {
    if (this.hs.has(i)) return this.hs.get(i)!
    let h: TranscriptHandle | null = null
    try { h = await this.rd.fs.open(this.files[i]!) } catch { /* gone */ }
    this.hs.set(i, h)
    return h
  }

  async size(i: number): Promise<number> {
    let n = this.sizes.get(i)
    if (n === undefined) {
      try { n = (await this.rd.fs.stat(this.files[i]!)).size } catch { n = 0 }
      this.sizes.set(i, n)
    }
    return n
  }

  async close(): Promise<void> {
    for (const h of this.hs.values()) await h?.close()
    this.hs.clear()
  }
}

export class ThreadReader {
  /** @internal shared with a View */
  readonly cache: TranscriptCache<Overlay>
  /** @internal */
  readonly fs: TranscriptFs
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

  /** The thread's LIVE file's overlay, brought up to date (only the appended bytes are read), or null when there is no such file. */
  overlay(file: string): Promise<Overlay | null> {
    return this.load(file)
  }

  private index: HistoryIndex | null = null

  /** Use (or stop using, with null) a history index: a thread this reader holds nothing for starts from the index's overlay, not from a read of the whole file. */
  useIndex(index: HistoryIndex | null): void { this.index = index }

  /**
   * A thread file's overlay, brought up to date from the file. With an index, a file the cache
   * does not hold yet is seeded from the index first; the cache then reads only the bytes after
   * what the index covered, so the answer comes from the file either way. The index catches up
   * in the background afterwards.
   * @internal shared with a View
   */
  async load(file: string): Promise<Overlay | null> {
    const ix = this.index
    if (ix && this.cache.offsetOf(file) === null) {
      try {
        const s = await ix.seed(file)
        if (s) await this.cache.seed(file, s.overlay, s.offset)
      } catch { /* no seed: the file is read */ }
    }
    const o = await this.cache.read(file, undefined)
    if (ix && o) ix.schedule(file)
    return o
  }

  /** Complete lines of the live file are folded up to here; the rest is a write in progress. */
  foldedTo(file: string): number {
    return this.cache.offsetOf(file) ?? 0
  }

  private readonly listings = new Map<string, { mtimeMs: number; names: string[] }>()

  /** The names in an archive folder: no listing in the reader's file system = no archives. Listed again only when the folder's mtime moved (a stat is cheaper than a listing). */
  private async listCached(dir: string): Promise<string[]> {
    const list = this.fs.list
    if (!list) return []
    let mtimeMs: number | null = null
    try { mtimeMs = (await this.fs.stat(dir)).mtimeMs } catch { /* a folder that cannot be statted is listed every time */ }
    const hit = mtimeMs === null ? undefined : this.listings.get(dir)
    if (hit && hit.mtimeMs === mtimeMs) return hit.names
    const names = await list(dir)
    // A folder changed within the last couple of seconds may change again inside the same mtime tick
    // (1-2 s on some filesystems), so a listing taken now is not kept: it could hide a new archive.
    if (mtimeMs !== null && Date.now() - mtimeMs >= RACY_MS) {
      if (this.listings.size >= 256) this.listings.clear()
      this.listings.set(dir, { mtimeMs, names })
    }
    return names
  }

  /** The segment files of a thread that exist now: archives in name order, then the live file when it is there. Empty when there is nothing. */
  private async existing(file: string): Promise<string[]> {
    const out: string[] = []
    for (const f of await listSegments(file, dir => this.listCached(dir))) {
      try { await this.fs.stat(f); out.push(f) } catch { /* the live file may not exist yet */ }
    }
    return out
  }

  /** A view of the thread's segments as they are now, or null when nothing of it exists. Readers go through withView. */
  private async view(file: string): Promise<View | null> {
    const files = await this.existing(file)
    return files.length ? new View(this, files) : null
  }

  /** What a view is built on: the live file's inode, and the archives' names. */
  private async shape(file: string): Promise<string> {
    const ino = await this.identity(file)
    const names = (await listSegments(file, dir => this.listCached(dir))).slice(0, -1)
    return JSON.stringify([ino, names])
  }

  /**
   * Runs `fn` on a view of the thread (null when nothing of it exists: `none`), and gives its answer
   * only when the thread had the same shape (live inode, archive names) before the view was built and
   * after `fn` was done. The files are listed, then opened and read by path: a roll in between (the
   * live file renamed into an archive the listing did not have, a new live file in its place) would
   * give a page cut off at the new file, with nothing older, or "no such message" for one that is
   * there. Then it is all done again (at most VIEW_TRIES times; the last answer stands).
   */
  private async withView<T>(file: string, none: T, fn: (v: View) => Promise<T>): Promise<T> {
    let out = none
    let before = await this.shape(file)
    for (let i = 0; i < VIEW_TRIES; i++) {
      const v = await this.view(file)
      if (!v) out = none
      else {
        try { out = await fn(v) } finally { await v.close() }
      }
      const after = await this.shape(file)
      if (after === before) return out
      before = after
    }
    return out
  }

  /**
   * Every line of the thread, archives then the live file, parsed (unparseable lines left out), in
   * file order: for a reader that wants all of it (readThread with no limit). Read through a view,
   * so a roll while it reads is read again, never half.
   */
  async records(file: string): Promise<unknown[]> {
    return this.withView(file, [] as unknown[], async v => {
      const out: unknown[] = []
      for (let i = 0; i <= v.last; i++) {
        const h = await v.handle(i)
        if (!h) continue
        await this.forward(h, 0, await v.size(i), (_o, b) => { const r = parse(b); if (r !== undefined) out.push(r) }, i === v.last)
      }
      return out
    })
  }

  /**
   * The newest segment that has message `id`, with its packed place (newest first, so a recent id
   * costs the live overlay only). A repeated id across segments resolves to the newest copy. The
   * live file's last line, when it has no newline yet, counts too. Every segment from the hit to
   * the newest is loaded afterwards.
   */
  private async findId(v: View, file: string, id: string): Promise<{ i: number; p: number } | null> {
    for (let i = v.last; i >= 0; i--) {
      const p = (await v.ov(i)).offs.get(id)
      if (p !== undefined) return { i, p }
    }
    if (v.files[v.last] === file) {
      const t = (await this.tail(file))?.get(id)
      if (t !== undefined) return { i: v.last, p: t }
    }
    return null
  }

  /** Is there a message with this id (a deleted one is not)? */
  async has(file: string, id: string): Promise<boolean> {
    return this.withView(file, false, async v => {
      const hit = await this.findId(v, file, id)
      return hit !== null && !(isIn(hit.p) && v.deleted(id, hit.i))
    })
  }

  /**
   * The last line when it is complete JSON but has no newline yet (the overlay folds whole lines
   * only): id -> packed place, like the overlay's. Null when there is none, or it does not parse
   * (a write in progress stays hidden). The live file only: archives are whole.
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

  /** The identity (inode) of the live file now, or null when it is not there. */
  async identity(file: string): Promise<number | null> {
    try { return (await this.fs.stat(file)).ino } catch { return null }
  }

  /**
   * The first message of the agent's ("out", not a harness notice) after the line of message `id`,
   * read forward from there (into the next segments too), at most `maxBytes`. For the receipt of a
   * page's last message, whose answer lies past the page. Null when there is none in reach.
   */
  async outAfter(file: string, id: string, maxBytes = 1024 * 1024): Promise<{ id?: string; direction: 'out'; ts: string; undelivered?: unknown } | null> {
    return this.withView(file, null, async v => {
      const at = await this.findIdIn(v, id)
      if (!at) return null
      let hit: { id?: string; direction: 'out'; ts: string; undelivered?: unknown } | null = null
      let budget = maxBytes
      for (let i = at.i; i <= v.last && !hit && budget > 0; i++) {
        const h = await v.handle(i)
        if (!h) continue
        const from = i === at.i ? offOf(at.p) : 0
        const to = Math.min(await v.size(i), from + budget)
        await this.forward(h, from, to, (off, bytes) => {
          if (hit || (i === at.i && off === from)) return
          const r = parse(bytes)
          if (isMessageLine(r) && r.direction === 'out' && !(r as { undelivered?: unknown }).undelivered) hit = r as never
        })
        budget -= to - from
      }
      return hit
    })
  }

  /** findId without the unterminated-last-line fallback (the overlay's own knowledge). */
  private async findIdIn(v: View, id: string): Promise<{ i: number; p: number } | null> {
    for (let i = v.last; i >= 0; i--) {
      const p = (await v.ov(i)).offs.get(id)
      if (p !== undefined) return { i, p }
    }
    return null
  }

  /** The changes (reaction / edit / delete) to message `id` that lie in segments `i` and later, as records, in order. */
  private async changes(v: View, id: string, i: number, into: unknown[]): Promise<void> {
    for (let k = i; k <= v.last; k++) {
      for (const c of (await v.ov(k)).changes.get(id) ?? []) {
        if ('rec' in c) into.push(c.rec)
        else {
          const h = await v.handle(k)
          const e = h ? await this.lineAt(h, c.off) : undefined
          if (e !== undefined) into.push(e)
        }
      }
    }
  }

  /**
   * One message by id, folded with its own reactions / edits / delete (what `readThread(…, 0)`
   * would show for it), reading only that line: overlay id -> offset -> one line. The changes may
   * lie in a later segment than the message (the live file changes an archived message). Null when
   * there is no such live message as far as the overlay can tell, or the line at its offset is not
   * that message any more (the file changed under it); a write path then falls back to the whole
   * read before it answers "not found". The overlay is brought up to date first, so an id appended
   * since its last look is found here.
   */
  async lookup<M extends FoldableMessage>(file: string, id: string): Promise<{ msg: M; off: number } | null> {
    return this.withView(file, null, async v => {
      const hit = await this.findId(v, file, id)
      if (!hit) return null
      const { i, p } = hit
      if (isIn(p) && v.deleted(id, i)) return null
      let rec: unknown
      const fromTail = i === v.last && v.files[i] === file && !(await v.ov(i)).offs.has(id)
      if (fromTail) rec = (await this.tailLine(file))?.rec
      else {
        const h = await v.handle(i)
        if (!h) return null
        rec = await this.lineAt(h, offOf(p))
      }
      if (!isMessageLine(rec) || (rec as { id?: unknown }).id !== id) return null
      const records: unknown[] = [rec]
      await this.changes(v, id, i, records)
      const msg = foldThread<M>(records)[0]
      return msg ? { msg, off: offOf(p) } : null
    })
  }

  /**
   * Has the person said anything (a live "in" message) after the line of message `id`? Read
   * forward from that line, through the later segments. Null when `id` is not known to the overlay.
   */
  async inAfter(file: string, id: string): Promise<boolean | null> {
    return this.withView(file, null, async v => {
      const at = await this.findIdIn(v, id)
      if (!at) return null
      let hit = false
      await this.forwardAcross(v, at.i, offOf(at.p), (i, off, bytes) => {
        if (hit || (i === at.i && off === offOf(at.p))) return
        const r = parse(bytes)
        if (!isMessageLine(r) || r.direction !== 'in') return
        const rid = (r as { id?: unknown }).id
        if (typeof rid === 'string' && v.deleted(rid, i)) return
        hit = true
      }, true)
      return hit
    })
  }

  /**
   * What a thread list shows of a thread without reading it: the first message with words (as
   * edited), the newest message's time, and how many messages are shown. Only the lines of those
   * two messages are read. Null when the first words are not within the first few messages (the
   * caller reads the whole thread then).
   *
   * With archives, the OLDEST one (the big legacy file) is not read at all when its meta file is
   * valid and no later segment has a change line for a message outside the later segments: its
   * count and title come from the meta.
   */
  async summary<M extends FoldableMessage & { text: string }>(file: string, titleOf: (m: M) => string | null): Promise<{ title: string | null; lastTs: string | null; count: number } | null> {
    return this.withView(file, { title: null, lastTs: null, count: 0 }, async v => {
      let meta0: SegmentMeta | null = null
      if (v.last > 0 && v.files[0] !== file) {
        const m = await this.readMeta(v.files[0]!)
        if (m && (m.title !== null || m.messages === 0)) {
          await v.from(1)
          if (!(await this.foreignTo0(v))) meta0 = m
        }
      }
      const first = meta0 ? 1 : 0
      await v.from(first)
      let count = meta0?.messages ?? 0
      let lastAt: { i: number; p: number } | undefined
      const live: { i: number; p: number }[] = []
      for (let i = first; i <= v.last; i++) {
        for (const [id, p] of v.ovs[i]!.offs) {
          if (isIn(p) && v.deleted(id, i)) continue
          count++
          lastAt = { i, p }
          if (live.length < 32) live.push({ i, p })
        }
      }
      const liveFile = v.files[v.last] === file
      const t = liveFile ? await this.tailLine(file) : null
      let tailCounted = false
      if (t && !v.ovs[v.last]!.offs.has(t.key) && !(isIn(t.packed) && v.deleted(t.key, v.last))) { count++; tailCounted = true; lastAt = undefined }
      let title: string | null = null
      if (count) {
        if (meta0 && meta0.messages > 0) title = meta0.title
        else {
          for (const at of live) {
            const m = await this.messageAt<M>(v, at.i, offOf(at.p))
            if (!m) return null
            title = titleOf(m)
            if (title !== null) break
          }
          if (title === null && count > live.length) return null
        }
      }
      let lastTs: string | null = null
      if (count) {
        if (tailCounted) lastTs = ((t!.rec as { ts?: string }).ts ?? null)
        else if (lastAt) {
          const h = await v.handle(lastAt.i)
          const rec = h ? await this.lineAt(h, offOf(lastAt.p)) : undefined
          if (!isMessageLine(rec)) return null
          lastTs = ((rec as { ts?: string }).ts ?? null)
        } else if (meta0) lastTs = meta0.lastTs
      }
      return { title, lastTs, count }
    })
  }

  /** An archive's meta file through the reader's own file system; null when there is none or it does not fit the archive. */
  private async readMeta(archive: string): Promise<SegmentMeta | null> {
    let h: TranscriptHandle | null = null
    try {
      const size = (await this.fs.stat(segmentMetaPath(archive))).size
      if (size > 64 * 1024) return null
      h = await this.fs.open(segmentMetaPath(archive))
      const buf = Buffer.allocUnsafe(size)
      if ((await readFully(h, buf, 0)) !== size) return null
      return parseSegmentMeta(buf.toString('utf8'), (await this.fs.stat(archive)).size)
    } catch { return null } finally { await h?.close() }
  }

  /** Does a change line in segments 1.. aim at a message that is not in segments 1.. (it may be in segment 0)? Needs them loaded. */
  private async foreignTo0(v: View): Promise<boolean> {
    for (let k = 1; k <= v.last; k++) {
      for (const target of v.ovs[k]!.changes.keys()) {
        let own = false
        for (let j = 1; j <= k && !own; j++) own = v.ovs[j]!.offs.has(target)
        if (!own) return true
      }
    }
    return false
  }

  /** The message whose line starts at `off` in segment `i`, folded with its changes; null when that is not a message line. */
  private async messageAt<M extends FoldableMessage>(v: View, i: number, off: number): Promise<M | null> {
    const h = await v.handle(i)
    const rec = h ? await this.lineAt(h, off) : undefined
    if (!isMessageLine(rec)) return null
    const id = (rec as { id?: unknown }).id
    const records: unknown[] = [rec]
    if (typeof id === 'string') await this.changes(v, id, i, records)
    return foldThread<M>(records)[0] ?? null
  }

  /**
   * One page, oldest first: up to `limit` messages ending just before the cursor (or the message
   * `before`), or the newest ones with neither. Each has its reactions, edits and deletes folded in.
   * A page that reaches the start of a segment goes on into the one before it. An unknown `before`
   * / cursor id gives an empty page, as it always did.
   */
  async page<M extends FoldableMessage>(file: string, q: PageQuery): Promise<Page<M>> {
    return this.withView(file, { messages: [], hasMore: false }, async v => {
      let seg = v.last
      let end = await v.size(seg)
      let trailingPartial = v.files[seg] === file
      const cursor = decodeCursor(q.cursor)
      const anchor = cursor ? cursor.id : q.before
      if (anchor !== undefined) {
        let at: { i: number; off: number } | null = null
        // The cursor's own place, when the line there still is that message.
        if (cursor) {
          const i = v.last - cursor.seg
          if (cursor.seg >= 0 && Number.isInteger(cursor.seg) && i >= 0) {
            const h = await v.handle(i)
            if (h && (await this.idAt(h, cursor.off, await v.size(i))) === cursor.id) at = { i, off: cursor.off }
          }
        }
        // Else the overlay's offset for the id (a stale cursor, or a plain before=<id>).
        if (at === null) {
          const hit = await this.findId(v, file, anchor)
          if (!hit) return { messages: [], hasMore: false }
          const h = await v.handle(hit.i)
          if (h && (await this.idAt(h, offOf(hit.p), await v.size(hit.i))) === anchor) at = { i: hit.i, off: offOf(hit.p) }
        }
        // The overlay is wrong about the file (it was replaced under us): find the page from the end.
        if (at === null) return this.searchPage<M>(v, anchor, q.limit)
        seg = at.i
        end = at.off
        trailingPartial = false
      }
      return await this.pageFrom<M>(v, seg, end, trailingPartial, q.limit)
    })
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
    return this.withView(file, null, async v => {
      const at = await this.findId(v, file, id)
      if (!at) return null
      let seg = at.i
      let start = offOf(at.p)
      if (before > 0) {
        let seen = 0
        for await (const l of this.linesBackAcross(v, seg, start, false)) {
          const rec = parse(l.bytes)
          if (!isMessageLine(rec)) continue
          seg = l.seg
          start = l.off
          if (++seen >= before) break
        }
      }
      const records: unknown[] = []
      await this.forwardAcross(v, seg, start, (_i, _off, bytes) => { const r = parse(bytes); if (r !== undefined) records.push(r) }, true)
      return foldThread<M>(records)
    })
  }

  /**
   * The raw message lines appended to the LIVE file after byte `from` (a complete-line position),
   * for a long poll that watches for an answer. Reads only [from, end of file); returns where it got to.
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

  /** Lines from (segment `from`, byte `off`) to the end of the thread, in order, through every later segment. An unterminated last line only in the newest segment. */
  private async forwardAcross(v: View, from: number, off: number, each: (seg: number, off: number, bytes: Buffer) => void, withPartial = false): Promise<void> {
    for (let i = from; i <= v.last; i++) {
      const h = await v.handle(i)
      if (!h) continue
      await this.forward(h, i === from ? off : 0, await v.size(i), (o, b) => each(i, o, b), withPartial && i === v.last)
    }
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

  /** linesBack from (segment `seg`, byte `end`), going on into the segment before when one is used up. Each line says which segment it is in. */
  private async *linesBackAcross(v: View, seg: number, end: number, trailingPartial: boolean): AsyncGenerator<BackLine & { seg: number }> {
    for (let i = seg; i >= 0; i--) {
      const h = await v.handle(i)
      if (!h) continue
      const to = i === seg ? end : await v.size(i)
      for await (const l of this.linesBack(h, to, i === seg ? trailingPartial : false)) yield { ...l, seg: i }
    }
  }

  private async pageFrom<M extends FoldableMessage>(v: View, seg: number, end: number, trailingPartial: boolean, limit: number): Promise<Page<M>> {
    const found: { rec: FoldableMessage; off: number; seg: number }[] = [] // newest first
    await v.from(seg)
    let loadedFrom = seg
    for await (const l of this.linesBackAcross(v, seg, end, trailingPartial)) {
      if (l.seg < loadedFrom) { await v.from(l.seg); loadedFrom = l.seg }
      const rec = parse(l.bytes)
      if (!isMessageLine(rec)) continue
      const id = (rec as { id?: unknown }).id
      if (rec.direction === 'in' && typeof id === 'string' && v.deleted(id, l.seg)) continue
      found.push({ rec, off: l.off, seg: l.seg })
      if (found.length >= limit) break
    }
    if (!found.length) return { messages: [], hasMore: false }
    found.reverse()
    const records: unknown[] = found.map(f => f.rec)
    for (const f of found) {
      const id = (f.rec as { id?: unknown }).id
      if (typeof id === 'string') await this.changes(v, id, f.seg, records)
    }
    const messages = foldThread<M>(records)
    const oldest = found[0]!
    const oldestId = (oldest.rec as { id?: unknown }).id
    // Older messages exist when the oldest shown is not the first live one of its segment, or an earlier segment has one.
    let hasMore = this.firstLive(v, oldest.seg) < oldest.off
    // An earlier archive is not folded for this: its meta says it has messages, or (no meta) it is not empty.
    for (let j = oldest.seg - 1; j >= 0 && !hasMore; j--) {
      const meta = j < v.last ? await this.readMeta(v.files[j]!) : null
      hasMore = meta ? meta.messages > 0 : (await v.size(j)) > 0
    }
    return {
      messages,
      hasMore,
      cursor: encodeCursor({ seg: v.last - oldest.seg, off: oldest.off, id: typeof oldestId === 'string' && oldestId ? oldestId : `#${oldest.off}` }),
    }
  }

  /** Where the oldest message of segment `i` that is still shown starts. Walks only past deleted ones at the front. */
  private firstLive(v: View, i: number): number {
    for (const [id, p] of v.ovs[i]!.offs) if (!(isIn(p) && v.deleted(id, i))) return offOf(p)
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
   * The fallback when no offset can be trusted: read from the end (through the segments), doubling,
   * until the anchor is in view (the way a page has always been found). Reactions after the anchor
   * are in view too.
   */
  private async searchPage<M extends FoldableMessage>(v: View, anchor: string, limit: number): Promise<Page<M>> {
    for (let bytes = 64 * 1024; ; bytes *= 2) {
      const { lines, complete } = await this.tailLines(v, bytes)
      if (!lines) return { messages: [], hasMore: false }
      const records: unknown[] = []
      for (const l of lines) { const r = parse(l); if (r !== undefined) records.push(r) }
      const all = foldThread<M>(records)
      const end = all.findIndex(m => m.id === anchor)
      if (end < 0) {
        if (!complete) continue
        return { messages: [], hasMore: false }
      }
      if (end < limit && !complete) continue
      const messages = all.slice(Math.max(0, end - limit), end)
      return { messages, hasMore: end > limit || !complete }
    }
  }

  /** The last `bytes` of the thread as whole lines (file order), across segments; `complete` when that is all of it. Null lines when a read fails. */
  private async tailLines(v: View, bytes: number): Promise<{ lines: Buffer[] | null; complete: boolean }> {
    const lines: Buffer[] = []
    let budget = bytes
    let complete = true
    for (let i = v.last; i >= 0; i--) {
      const size = await v.size(i)
      const start = Math.max(0, size - budget)
      const buf = Buffer.allocUnsafe(size - start)
      const h = await v.handle(i)
      if (!h || (await readFully(h, buf, start)) !== buf.length) return { lines: null, complete: false }
      const part = splitLines(buf)
      if (start > 0) part.shift() // starts mid-line
      lines.unshift(...part)
      budget -= size - start
      if (start > 0 || (budget <= 0 && i > 0)) { complete = false; break }
    }
    return { lines, complete }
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
