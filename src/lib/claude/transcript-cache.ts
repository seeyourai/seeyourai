// Incremental, streaming reads of Claude Code's append-only JSONL transcripts.
//
// A transcript only ever grows, and one can be close to a gigabyte. Reading whole files on
// every poll cost the dashboard gigabytes per call (one /api/telemetry took it from 100 MB to
// 2.5 GB). This cache keeps, per file, a small folded state and the byte offset it reached.
// The next read parses only the bytes appended since, one chunk at a time, so memory is one
// chunk plus one line however big the file is.
//
// A file that shrank, was replaced (new inode) or whose bytes just before the offset changed is
// read again from byte 0. An unterminated last line is left for the next read: it is a write in
// progress, and its newline lands with the rest of it. The cache is LRU-bounded by file count
// and by the folds' own weight estimate, so it cannot grow with history.

import { open, readdir, stat } from 'node:fs/promises'

/** What identifies a file's contents cheaply: a stat, no read. */
export interface FileId {
  size: number
  mtimeMs: number
  ino: number
}

/** The file access the cache needs, injectable for tests. */
export interface TranscriptFs {
  stat(path: string): Promise<FileId>
  open(path: string): Promise<TranscriptHandle>
  /** File names in a folder (for a reader that also looks at a history file's archive folder); absent = no folder listing. */
  list?(dir: string): Promise<string[]>
}
export interface TranscriptHandle {
  /** Read up to buf.length bytes from file position `at`; the count read. */
  read(buf: Uint8Array, at: number): Promise<number>
  close(): Promise<void>
}

export const nodeTranscriptFs: TranscriptFs = {
  list: dir => readdir(dir),
  stat: async path => {
    const s = await stat(path)
    return { size: s.size, mtimeMs: s.mtimeMs, ino: s.ino }
  },
  open: async path => {
    const fh = await open(path, 'r')
    return {
      read: async (buf, at) => (await fh.read(buf, 0, buf.length, at)).bytesRead,
      close: () => fh.close(),
    }
  },
}

/** How one consumer folds a file's lines into its own per-file state. `C` is per-call context
 *  (a time window, say) that the fold may need. */
export interface TranscriptFold<S, C = void> {
  /** Fresh state for a file read from byte 0. */
  init(ctx: C): S
  /** A cheap test on a line's raw bytes: false → the line is never decoded or parsed, which is
   *  most of the cost and most of the garbage. See hasAny and everyTimestampBefore. Omit to get
   *  every line. */
  keep?(bytes: Uint8Array, ctx: C): boolean
  /** For a fold that reads only short fields: string values longer than this many bytes are cut
   *  to it before decoding (see clipLongStrings). A multi-megabyte tool result then costs a few
   *  KB instead of a copy of itself. Omit to decode lines as they are. */
  clipStrings?: number
  /** One complete line, newline stripped. `at` is the byte offset where the line starts in the file. */
  line(state: S, line: string, ctx: C, at: number): void
  /** True → this state cannot answer `ctx` (e.g. it kept a narrower window); re-read from 0. */
  stale?(state: S, ctx: C): boolean
  /** Called after every read, fresh or cached, to drop what `ctx` no longer needs. */
  settle?(state: S, ctx: C): void
  /** Rough bytes the state holds, for the cache's weight bound. */
  weight?(state: S): number
}

export interface TranscriptCacheOpts {
  /** Most files kept. Least recently read goes first. */
  maxFiles?: number
  /** Most total fold weight kept (see TranscriptFold.weight), in rough bytes. */
  maxWeight?: number
  /** Read size. Peak memory is about this plus the longest line. */
  chunkBytes?: number
  /** A longer line is skipped, not buffered: this caps memory against a pathological line. */
  maxLineBytes?: number
  fs?: TranscriptFs
}

/** A line longer than this is skipped, by the transcript cache and by the history index alike. */
export const MAX_LINE_BYTES = 32 * 1024 * 1024
const SIG_BYTES = 64 // bytes just before the offset, re-checked before parsing an append
const NL = 10

interface Entry<S> {
  id: FileId
  offset: number // first byte after the last complete line parsed
  sig: Uint8Array // the SIG_BYTES before `offset`, to spot a rewrite that kept the inode
  state: S
  weight: number
}

export class TranscriptCache<S, C = void> {
  private readonly entries = new Map<string, Entry<S>>() // insertion order = LRU order
  private readonly locks = new Map<string, Promise<unknown>>()
  private totalWeight = 0
  private readonly maxFiles: number
  private readonly maxWeight: number
  private readonly chunkBytes: number
  private readonly maxLineBytes: number
  private readonly fs: TranscriptFs
  private spare: Buffer | null = null // one read buffer, reused: a walk opens thousands of files
  /** Lines dropped for exceeding maxLineBytes, since this cache was made. */
  skippedLines = 0

  constructor(private readonly fold: TranscriptFold<S, C>, opts: TranscriptCacheOpts = {}) {
    this.maxFiles = opts.maxFiles ?? 4096
    this.maxWeight = opts.maxWeight ?? 64 * 1024 * 1024
    this.chunkBytes = opts.chunkBytes ?? 1024 * 1024
    this.maxLineBytes = opts.maxLineBytes ?? MAX_LINE_BYTES
    this.fs = opts.fs ?? nodeTranscriptFs
  }

  /** Bring `path`'s state up to date and return it, or null when the file can't be read. Pass
   *  `id` when the caller already has a stat. Reads of one path are serialized, so concurrent
   *  callers never parse the same appended bytes twice. */
  read(path: string, ctx: C, id?: FileId): Promise<S | null> {
    const prev = this.locks.get(path) ?? Promise.resolve()
    const run = prev.then(() => this.readNow(path, ctx, id), () => this.readNow(path, ctx, id))
    this.locks.set(path, run)
    const clear = () => { if (this.locks.get(path) === run) this.locks.delete(path) }
    run.then(clear, clear)
    return run
  }

  /** Forget one file (it left the window, or was deleted). */
  drop(path: string): void {
    const e = this.entries.get(path)
    if (!e) return
    this.totalWeight -= e.weight
    this.entries.delete(path)
  }

  /** After a full walk of `under`, forget every file in it that the walk did not find. */
  retain(paths: Set<string>, under = ''): void {
    for (const p of [...this.entries.keys()]) if (p.startsWith(under) && !paths.has(p)) this.drop(p)
  }

  /**
   * Start `path` from a state somebody else folded up to byte `offset` (a complete-line position),
   * e.g. one loaded from the history index after a restart. Does nothing when the cache already
   * holds the file, or the file is shorter than `offset`. The next read checks the bytes just
   * before `offset` and parses only what follows it; a seed that does not fit the file is
   * discarded and the file is read from 0, as for any cache entry.
   */
  async seed(path: string, state: S, offset: number): Promise<boolean> {
    if (this.entries.has(path)) return false
    let fh: TranscriptHandle | null = null
    try {
      const id = await this.fs.stat(path)
      if (offset > id.size) return false
      const sigLen = Math.min(SIG_BYTES, offset)
      const sig = new Uint8Array(sigLen)
      if (sigLen > 0) {
        fh = await this.fs.open(path)
        if ((await readFully(fh, sig, offset - sigLen)) !== sigLen) return false
      }
      if (this.entries.has(path)) return false
      // size -1: never "unchanged", so the next read parses what follows the offset.
      this.store(path, { id: { size: -1, mtimeMs: -1, ino: id.ino }, offset, sig, state, weight: 0 })
      return true
    } catch { return false } finally { await fh?.close() }
  }

  /** The byte offset the cache has folded `path` up to (just after its last complete line), or null when it holds nothing for it. */
  offsetOf(path: string): number | null {
    return this.entries.get(path)?.offset ?? null
  }

  stats(): { files: number; weight: number } {
    return { files: this.entries.size, weight: this.totalWeight }
  }

  private async readNow(path: string, ctx: C, given?: FileId): Promise<S | null> {
    let id: FileId
    try {
      id = given ?? (await this.fs.stat(path))
    } catch {
      this.drop(path)
      return null
    }
    let e = this.entries.get(path)
    if (e && (e.id.ino !== id.ino || id.size < e.offset || this.fold.stale?.(e.state, ctx))) e = undefined
    const unchanged = e && e.id.size === id.size && e.id.mtimeMs === id.mtimeMs
    if (!unchanged) {
      try {
        e = await this.parse(path, id, e, ctx)
      } catch {
        this.drop(path)
        return null
      }
    }
    const entry = e!
    entry.id = id
    this.fold.settle?.(entry.state, ctx)
    this.store(path, entry)
    return entry.state
  }

  // Parse [offset, size) of the file into the entry's state, or a fresh state from byte 0 when
  // there is no entry or its signature no longer matches the file.
  private async parse(path: string, id: FileId, prior: Entry<S> | undefined, ctx: C): Promise<Entry<S>> {
    const fh = await this.fs.open(path)
    try {
      let e = prior
      if (e && e.sig.length > 0) {
        const now = new Uint8Array(e.sig.length)
        const n = await readFully(fh, now, e.offset - e.sig.length)
        if (n !== e.sig.length || !sameBytes(now, e.sig)) e = undefined
      }
      if (!e) e = { id, offset: 0, sig: new Uint8Array(0), state: this.fold.init(ctx), weight: 0 }

      // Reuse the spare buffer; a concurrent parse of another file gets its own. Small reads (an
      // append, a short file) need only a small one.
      const need = Math.min(this.chunkBytes, Math.max(1, id.size - e.offset))
      const reuse = this.spare && this.spare.length >= need ? this.spare : null
      if (reuse) this.spare = null
      const buf = reuse ?? Buffer.allocUnsafe(need === this.chunkBytes ? need : Math.max(need, 4096))
      const decoder = new TextDecoder()
      let carry: Buffer[] = [] // the start of a line that spans chunks
      let carried = 0
      let skipping = false // inside a line longer than maxLineBytes
      let pos = e.offset
      let lineStart = e.offset
      while (pos < id.size) {
        const want = Math.min(buf.length, id.size - pos)
        const n = await fh.read(want === buf.length ? buf : buf.subarray(0, want), pos)
        if (n <= 0) break // the file shrank under us; the next read resets it
        const chunk = buf.subarray(0, n)
        let from = 0
        for (let nl = chunk.indexOf(NL, from); nl !== -1; nl = chunk.indexOf(NL, from)) {
          if (!skipping) {
            const tail = chunk.subarray(from, nl)
            const bytes = carried ? Buffer.concat([...carry, tail]) : tail
            if (!this.fold.keep || this.fold.keep(bytes, ctx)) {
              const clip = this.fold.clipStrings
              let text = decoder.decode(clip && bytes.length > clip ? clipLongStrings(bytes, clip) : bytes)
              if (text.endsWith('\r')) text = text.slice(0, -1)
              if (text) this.fold.line(e.state, text, ctx, lineStart)
            }
          }
          carry = []
          carried = 0
          skipping = false
          from = nl + 1
          lineStart = pos + from
        }
        if (from < n && !skipping) {
          // Copy: `buf` is reused for the next chunk.
          carry.push(Buffer.from(chunk.subarray(from)))
          carried += n - from
          if (carried > this.maxLineBytes) {
            carry = []
            carried = 0
            skipping = true
            this.skippedLines++
          }
        }
        pos += n
      }
      if (buf.length === this.chunkBytes) this.spare = buf
      e.offset = lineStart
      const sigLen = Math.min(SIG_BYTES, lineStart)
      const sig = new Uint8Array(sigLen)
      e.sig = (await readFully(fh, sig, lineStart - sigLen)) === sigLen ? sig : new Uint8Array(0)
      return e
    } finally {
      await fh.close()
    }
  }

  private store(path: string, e: Entry<S>): void {
    const old = this.entries.get(path)
    if (old) {
      this.totalWeight -= old.weight
      this.entries.delete(path) // re-insert at the end: most recently used
    }
    e.weight = this.fold.weight?.(e.state) ?? 0
    this.totalWeight += e.weight
    this.entries.set(path, e)
    for (const [p] of this.entries) {
      if (this.entries.size <= this.maxFiles && this.totalWeight <= this.maxWeight) break
      if (p === path) continue // the caller is about to use it
      this.drop(p)
    }
  }
}

/** True when `bytes` contains any of `needles` (pre-encoded with Buffer.from). */
export function hasAny(bytes: Uint8Array, needles: Buffer[]): boolean {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length)
  return needles.some(n => b.indexOf(n) !== -1)
}

const TS_KEY = Buffer.from('"timestamp":"')

/** True when the line has a `"timestamp":"…"` and every one of them sorts before `since` (an
 *  ISO string, encoded). The line's own timestamp is one of them, so a line this returns true
 *  for is older than `since` whatever else it holds. No timestamp → false: parse it and see. */
export function everyTimestampBefore(bytes: Uint8Array, since: Uint8Array): boolean {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length)
  let found = false
  for (let at = b.indexOf(TS_KEY); at !== -1; at = b.indexOf(TS_KEY, at + TS_KEY.length)) {
    found = true
    const v = at + TS_KEY.length
    // Compare as JS compares strings: byte order for ASCII, and a shorter prefix sorts first.
    // The closing quote (0x22) sorts below every character of an ISO timestamp.
    let cmp = 0
    for (let i = 0; i < since.length && cmp === 0; i++) {
      const c = v + i < b.length ? b[v + i]! : 0
      cmp = c === 0x22 ? -1 : c - since[i]!
    }
    if (cmp >= 0) return false
  }
  return found
}

const QUOTE = 0x22
const BACKSLASH = 0x5c
const CLOSE = Buffer.from('"')

/** One JSON line with every string value longer than `max` bytes cut to at most `max`, still valid
 *  JSON: the cut never splits a UTF-8 character or an escape. Short strings, keys, numbers and
 *  structure are untouched. Returns the input when nothing needed cutting, or when it cannot find
 *  the end of a string (malformed: let JSON.parse reject it). */
export function clipLongStrings(bytes: Uint8Array, max: number): Uint8Array {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length)
  const parts: Uint8Array[] = []
  let last = 0
  // Outside a string every quote opens one, so jump from quote to quote.
  for (let open = b.indexOf(QUOTE); open !== -1; ) {
    let close = b.indexOf(QUOTE, open + 1)
    while (close !== -1 && escaped(b, close, open + 1)) close = b.indexOf(QUOTE, close + 1)
    if (close === -1) return bytes
    if (close - open - 1 > max && !isKey(b, close + 1)) {
      parts.push(b.subarray(last, safeCut(b, open + 1, open + 1 + max)), CLOSE)
      last = close + 1
    }
    open = b.indexOf(QUOTE, close + 1)
  }
  if (parts.length === 0) return bytes
  parts.push(b.subarray(last))
  return Buffer.concat(parts)
}

// A string followed by a colon is an object key, never cut.
function isKey(b: Buffer, at: number): boolean {
  while (at < b.length && (b[at] === 0x20 || b[at] === 0x09 || b[at] === 0x0a || b[at] === 0x0d)) at++
  return b[at] === 0x3a
}

// An odd run of backslashes right before `at` means the byte at `at` is escaped.
function escaped(b: Buffer, at: number, from: number): boolean {
  let n = 0
  while (at - 1 - n >= from && b[at - 1 - n] === BACKSLASH) n++
  return n % 2 === 1
}

// Move a cut at `k` back so that [start, k) ends on a whole character and a whole escape.
function safeCut(b: Buffer, start: number, k: number): number {
  while (k > start && (b[k]! & 0xc0) === 0x80) k-- // not inside a UTF-8 sequence
  if (escaped(b, k, start)) k-- // not between a backslash and what it escapes
  // not inside a \uXXXX
  for (let p = k - 1; p >= Math.max(start, k - 5); p--) {
    if (b[p] === BACKSLASH && b[p + 1] === 0x75 && !escaped(b, p, start)) {
      if (k < p + 6) k = p
      break
    }
  }
  return k
}

async function readFully(fh: TranscriptHandle, into: Uint8Array, at: number): Promise<number> {
  let got = 0
  while (got < into.length) {
    const n = await fh.read(into.subarray(got), at + got)
    if (n <= 0) break
    got += n
  }
  return got
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
