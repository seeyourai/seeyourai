// A rebuildable index of chat threads (SYA-455, docs/design/history-at-scale.md 2.3, slice 7).
//
// The thread FILES stay the truth. This is a small SQLite database, <home>/index/history.db, that
// remembers where each message line starts and which lines change a message (reactions, edits,
// deletes). It holds no message text. Its one job: after a restart, a thread's overlay (see
// thread-read.ts) is read from a few rows instead of streaming the whole file again.
//
// How it is used, and why it can never make an answer wrong:
//   - A reader that has nothing in memory for a thread asks the index for a SEED: the overlay as of
//     the byte `indexed_to`. The index only offers it when the file still looks like the one it
//     read (same inode, not shorter, the first and last 4 KB before `indexed_to` unchanged).
//   - The reader's cache then reads the file from `indexed_to` to the end itself, as it always did.
//     So what the index lacks (a fresh append) comes from the file, never from a guess, and a
//     missing or stale index only means a slower first read.
//   - The index catches up in the background, after a read. Nothing waits for it and no write
//     path asks it whether something exists.
//   - Any failure (no database, a deleted database, a broken one) answers "no seed", and the
//     database is opened again, empty, on the next use.

import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { clipLongStrings, MAX_LINE_BYTES, nodeTranscriptFs, type TranscriptFs, type TranscriptHandle } from '../claude/transcript-cache.ts'
import { isDeleteLine, isEditLine } from './chat-edits.ts'
import { isMessageLine, isReactionLine } from './chat-reactions.ts'

export const INDEX_SCHEMA_VERSION = '2'
const SIG = 4096
const NL = 10
/** Same cut as the thread overlay: a line's long strings are clipped before it is parsed. */
const CLIP = 512
const CHUNK = 1024 * 1024

/** The shape of the thread overlay (thread-read.ts): the index builds it, the reader owns it. */
export interface IndexedOverlay {
  offs: Map<string, number>
  changes: Map<string, ({ rec: unknown } | { off: number })[]>
  deleted: Set<string>
}

/** SQLite said the file is not a database or is damaged (not: busy, locked, read-only, out of space). */
function isBrokenDatabase(e: unknown): boolean {
  const x = e as { code?: unknown; message?: unknown } | null
  const code = typeof x?.code === 'string' ? x.code : ''
  if (code === 'SQLITE_NOTADB' || code === 'SQLITE_CORRUPT') return true
  return /file is not a database|database disk image is malformed/i.test(typeof x?.message === 'string' ? x.message : '')
}

/** A database error that means the open handle is no good (damaged, not a database, I/O failure, closed): not a file that could not be read. */
function isBrokenHandle(e: unknown): boolean {
  if (isBrokenDatabase(e)) return true
  const x = e as { code?: unknown; message?: unknown } | null
  const code = typeof x?.code === 'string' ? x.code : ''
  if (code.startsWith('SQLITE_IOERR')) return true
  return /closed database|disk I\/O error/i.test(typeof x?.message === 'string' ? x.message : '')
}

export const indexPathOf = (home: string): string => join(home, 'index', 'history.db')

/**
 * Who a thread file belongs to, from its path: `channels/<agent>/<channel>/threads/<conv>.jsonl`,
 * or with HISTORY_TO_REPO=on `<bot folder>/history/web/<conv>.jsonl` (agent = the bot folder's name,
 * channel = web); either one, or an archive of it (`<conv>.archive/<month>.jsonl`).
 */
export function describeSource(file: string): { agent: string; channel: string; conv: string; immutable: boolean } {
  const m = /[\\/]channels[\\/]([^\\/]+)[\\/]([^\\/]+)[\\/]/.exec(file)
  const r = m ? null : /[\\/]([^\\/]+)[\\/]history[\\/](web)[\\/]/.exec(file)
  const parent = basename(dirname(file))
  const archive = parent.endsWith('.archive')
  return {
    agent: m?.[1] ?? r?.[1] ?? '',
    channel: m?.[2] ?? r?.[2] ?? '',
    conv: archive ? parent.slice(0, -'.archive'.length) : basename(file).replace(/\.jsonl$/, ''),
    immutable: archive,
  }
}

async function readFully(h: TranscriptHandle, buf: Buffer, at: number): Promise<number> {
  let got = 0
  while (got < buf.length) {
    const n = await h.read(buf.subarray(got), at + got)
    if (n <= 0) break
    got += n
  }
  return got
}

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex')

/** Hashes of the first and the last (up to) 4 KB of the first `to` bytes; null when the file cannot be read that far. */
async function fingerprint(fs: TranscriptFs, file: string, to: number): Promise<{ head: string; mark: string } | null> {
  let h: TranscriptHandle | null = null
  try {
    h = await fs.open(file)
    const head = Buffer.allocUnsafe(Math.min(SIG, to))
    if ((await readFully(h, head, 0)) !== head.length) return null
    const from = Math.max(0, to - SIG)
    const mark = Buffer.allocUnsafe(to - from)
    if ((await readFully(h, mark, from)) !== mark.length) return null
    return { head: sha(head), mark: sha(mark) }
  } catch { return null } finally { await h?.close().catch(() => {}) }
}

/** What one thread line is to the index. */
type Parsed =
  | { kind: 'message'; id: string; ts: string | null; direction: string | null }
  | { kind: 'reaction' | 'delete'; target: string; rec: unknown }
  | { kind: 'edit'; target: string }

/** The same reading of a line as the thread overlay's fold; null for a line that is none of these. */
export function parseLine(bytes: Uint8Array, off: number): Parsed | null {
  let text = new TextDecoder().decode(bytes.length > CLIP ? clipLongStrings(bytes, CLIP) : bytes)
  if (text.endsWith('\r')) text = text.slice(0, -1)
  if (!text) return null
  let rec: unknown
  try { rec = JSON.parse(text) } catch { return null }
  if (isReactionLine(rec)) return { kind: 'reaction', target: rec.target, rec }
  if (isEditLine(rec)) return { kind: 'edit', target: rec.target }
  if (isDeleteLine(rec)) return { kind: 'delete', target: rec.target, rec }
  if (isMessageLine(rec)) {
    const r = rec as { id?: unknown; ts?: unknown; direction?: unknown }
    return {
      kind: 'message',
      id: typeof r.id === 'string' && r.id ? r.id : `#${off}`,
      ts: typeof r.ts === 'string' ? r.ts : null,
      direction: typeof r.direction === 'string' ? r.direction : null,
    }
  }
  return null
}

/**
 * Whole lines of [from, to) in file order, `chunk` bytes at a time. Returns the offset after the
 * last whole line (an unterminated last line is a write in progress and is left). `onChunk` runs
 * after each chunk with that offset.
 */
async function scan(
  fs: TranscriptFs, file: string, from: number, to: number,
  each: (off: number, bytes: Buffer) => void,
  onChunk?: (next: number) => Promise<void> | void,
  chunk = CHUNK,
  maxLine = MAX_LINE_BYTES,
): Promise<number> {
  const h = await fs.open(file)
  try {
    let pos = from
    let carry: Buffer = Buffer.alloc(0)
    let carryAt = from // the start of the line being read: what is returned is where reading resumes
    let skipping = false // inside a line over the limit
    while (pos < to) {
      const buf = Buffer.allocUnsafe(Math.min(chunk, to - pos))
      const got = await readFully(h, buf, pos)
      if (got <= 0) break
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, got)]) : buf.subarray(0, got)
      const dataAt = pos - carry.length // the file offset of data[0]
      let at = 0
      for (let nl = data.indexOf(NL); nl !== -1; nl = data.indexOf(NL, at)) {
        // A line over the limit is skipped, as the transcript cache skips it (never buffered whole).
        if (skipping) skipping = false
        else if (nl > at && nl - at <= maxLine) each(dataAt + at, data.subarray(at, nl))
        at = nl + 1
        carryAt = dataAt + at
      }
      const rest = data.subarray(at)
      if (skipping) carry = Buffer.alloc(0)
      else if (rest.length > maxLine) { carry = Buffer.alloc(0); skipping = true }
      else carry = Buffer.from(rest)
      pos += got
      await onChunk?.(carryAt)
    }
    return carryAt
  } finally { await h.close().catch(() => {}) }
}

interface SourceRow { ino: number; indexed_to: number; head_sha: string; mark_sha: string }

export interface IndexOpts {
  fs?: TranscriptFs
  /** A source is looked at for new bytes at most this often (ms). Default 1000. */
  throttleMs?: number
  /** Bytes per read and per transaction while indexing. */
  chunkBytes?: number
  /** A line longer than this is skipped (the transcript cache's limit, by default). */
  maxLineBytes?: number
  /**
   * How long (ms) a locked database is waited for. bun:sqlite is synchronous, so a wait blocks the
   * caller's event loop: the default is none (a short wait still sleeps for ~100 ms or more in practice) and a busy database means "no seed" or "later".
   * The CLI (`index rebuild`), which has nothing else to serve, passes a longer one.
   */
  busyMs?: number
}

export class HistoryIndex {
  private db: Database | null = null
  private retryAt = 0
  /** True while rebuild() runs: no background catch-up may start (it would read rows the rebuild is about to clear). */
  private rebuilding = false
  private readonly running = new Map<string, Promise<void>>()
  /** Files whose last catch-up did not finish (rebuild reports them). */
  private readonly failed = new Set<string>()
  private readonly lastLook = new Map<string, number>()
  private readonly fs: TranscriptFs
  private readonly throttleMs: number
  private readonly chunk: number
  private readonly busyMs: number
  private readonly maxLine: number

  constructor(readonly home: string, opts: IndexOpts = {}) {
    this.fs = opts.fs ?? nodeTranscriptFs
    this.throttleMs = opts.throttleMs ?? 1000
    this.chunk = opts.chunkBytes ?? CHUNK
    this.busyMs = opts.busyMs ?? 0
    this.maxLine = opts.maxLineBytes ?? MAX_LINE_BYTES
  }

  get path(): string { return indexPathOf(this.home) }

  /** The open database, or null when it cannot be opened (it is tried again in a while). A database deleted under us is opened again, empty. */
  private open(again = false): Database | null {
    if (this.db && !existsSync(this.path)) this.closeDb()
    if (this.db) return this.db
    if (Date.now() < this.retryAt) return null
    try {
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 })
      const db = new Database(this.path, { create: true })
      try {
        db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(this.busyMs))}`)
        db.exec('PRAGMA journal_mode = WAL')
        const has = db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'").get()
        const version = has ? (db.query("SELECT value FROM meta WHERE key='schema_version'").get() as { value: string } | null)?.value : undefined
        if (version !== INDEX_SCHEMA_VERSION) {
          // Another schema (or none): the index is only ever a copy, so start it again.
          db.exec('DROP TABLE IF EXISTS meta; DROP TABLE IF EXISTS sources; DROP TABLE IF EXISTS messages; DROP TABLE IF EXISTS changes; DROP TABLE IF EXISTS threads')
        }
        db.exec(`
          CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
          CREATE TABLE IF NOT EXISTS sources(path TEXT PRIMARY KEY, kind TEXT, agent TEXT, channel TEXT, conv TEXT,
            ino INTEGER, indexed_to INTEGER, head_sha TEXT, mark_sha TEXT, immutable INTEGER);
          CREATE TABLE IF NOT EXISTS messages(agent TEXT, channel TEXT, conv TEXT, id TEXT, ts TEXT, direction TEXT,
            path TEXT, off INTEGER, len INTEGER, PRIMARY KEY (path, id));
          CREATE INDEX IF NOT EXISTS messages_conv_ts ON messages(agent, channel, conv, ts);
          CREATE TABLE IF NOT EXISTS changes(path TEXT, off INTEGER, target TEXT, kind TEXT, rec TEXT, PRIMARY KEY (path, off));
          CREATE TABLE IF NOT EXISTS threads(agent TEXT, channel TEXT, conv TEXT, title TEXT, first_ts TEXT, last_ts TEXT, count INTEGER,
            PRIMARY KEY (agent, channel, conv));
        `)
        // Written only when the database is new or was reset: a normal open (a chat request, via
        // seed) writes nothing, so it never waits for another process's write lock.
        if (version !== INDEX_SCHEMA_VERSION) {
          db.query("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', ?)").run(INDEX_SCHEMA_VERSION)
          db.query("INSERT OR IGNORE INTO meta(key, value) VALUES ('built_at', ?)").run(new Date().toISOString())
        }
      } catch (e) { db.close(); throw e }
      this.db = db
      return db
    } catch (e) {
      if (!again && isBrokenDatabase(e)) {
        // Not a database, or a damaged one: it is only a copy, so remove it and start it again empty.
        for (const suffix of ['', '-wal', '-shm']) { try { rmSync(this.path + suffix, { force: true }) } catch { /* retried below */ } }
        return this.open(true)
      }
      this.retryAt = Date.now() + 30_000
      return null
    }
  }

  private closeDb(): void {
    try { this.db?.close() } catch { /* already gone */ }
    this.db = null
  }

  close(): void { this.closeDb() }

  private row(db: Database, file: string): SourceRow | null {
    return (db.query('SELECT ino, indexed_to, head_sha, mark_sha FROM sources WHERE path = ?').get(file) as SourceRow | null) ?? null
  }

  private async looksSame(file: string, row: SourceRow, st: { ino: number; size: number }): Promise<boolean> {
    if (row.ino !== st.ino || row.indexed_to > st.size) return false
    if (row.indexed_to === 0) return true
    const fp = await fingerprint(this.fs, file, row.indexed_to)
    return !!fp && fp.head === row.head_sha && fp.mark === row.mark_sha
  }

  private drop(db: Database, file: string): void {
    db.transaction(() => {
      db.query('DELETE FROM messages WHERE path = ?').run(file)
      db.query('DELETE FROM changes WHERE path = ?').run(file)
      db.query('DELETE FROM sources WHERE path = ?').run(file)
    })()
  }

  /**
   * The thread's overlay as of the bytes indexed, and the offset it covers, when the index
   * holds one that still fits the file. Null otherwise (no database, not indexed, replaced, shrunk).
   */
  async seed(file: string): Promise<{ overlay: IndexedOverlay; offset: number } | null> {
    try {
      const db = this.open()
      if (!db) return null
      const row = this.row(db, file)
      if (!row || row.indexed_to === 0) return null
      let st
      try { st = await this.fs.stat(file) } catch { return null }
      if (!(await this.looksSame(file, row, st))) return null
      // One read transaction, and the row looked at again inside it: the awaits above let a rebuild
      // or another writer change the database, and the rows must be the ones `indexed_to` describes.
      return db.transaction((): { overlay: IndexedOverlay; offset: number } | null => {
        const now = this.row(db, file)
        if (!now || now.indexed_to !== row.indexed_to || now.ino !== row.ino || now.head_sha !== row.head_sha || now.mark_sha !== row.mark_sha) return null
        const overlay: IndexedOverlay = { offs: new Map(), changes: new Map(), deleted: new Set() }
        for (const m of db.query('SELECT id, off, direction FROM messages WHERE path = ? ORDER BY off').all(file) as { id: string; off: number; direction: string | null }[]) {
          overlay.offs.set(m.id, m.off * 2 + (m.direction === 'in' ? 1 : 0))
        }
        for (const c of db.query('SELECT target, kind, off, rec FROM changes WHERE path = ? ORDER BY off').all(file) as { target: string; kind: string; off: number; rec: string | null }[]) {
          let ch: { rec: unknown } | { off: number }
          if (c.kind === 'edit') ch = { off: c.off }
          else { try { ch = { rec: JSON.parse(c.rec ?? 'null') } } catch { return null } }
          const list = overlay.changes.get(c.target)
          if (list) list.push(ch)
          else overlay.changes.set(c.target, [ch])
          if (c.kind === 'delete') overlay.deleted.add(c.target)
        }
        return { overlay, offset: row.indexed_to }
      })()
    } catch {
      this.closeDb()
      return null
    }
  }

  /** After a read of `file`: bring the index up to the file in the background. Never throws, never waited on. */
  schedule(file: string): void {
    const now = Date.now()
    if (this.rebuilding || this.running.has(file) || now - (this.lastLook.get(file) ?? -Infinity) < this.throttleMs) return
    this.lastLook.set(file, now)
    if (this.lastLook.size > 4096) this.lastLook.clear()
    void this.catchUp(file).catch(() => {})
  }

  /** Resolves when the work scheduled so far is done (tests, rebuild). */
  async idle(): Promise<void> {
    while (this.running.size) await Promise.allSettled([...this.running.values()])
  }

  /** Index the bytes of `file` the index has not seen; the whole file when the index's copy no longer fits it. */
  catchUp(file: string): Promise<void> {
    const prev = this.running.get(file)
    if (prev) return prev
    const run = this.catchUpNow(file).catch((e) => { this.failed.add(file); if (isBrokenHandle(e)) this.closeDb() }).finally(() => { if (this.running.get(file) === run) this.running.delete(file) })
    this.running.set(file, run)
    return run
  }

  private async catchUpNow(file: string): Promise<void> {
    this.failed.delete(file)
    const db = this.open()
    if (!db) { this.failed.add(file); return }
    let st
    try { st = await this.fs.stat(file) } catch { this.drop(db, file); this.failed.add(file); return }
    let row = this.row(db, file)
    if (row && !(await this.looksSame(file, row, st))) { this.drop(db, file); row = null }
    const from = row?.indexed_to ?? 0
    if (from >= st.size && row) return
    const info = describeSource(file)
    const msgs: { id: string; ts: string | null; direction: string | null; off: number; len: number }[] = []
    const chs: { off: number; target: string; kind: string; rec: string | null }[] = []
    let at = from
    let aborted = false
    const flush = async (next: number): Promise<void> => {
      if (aborted || next === at) return
      const fp = await fingerprint(this.fs, file, next)
      if (!fp) { aborted = true; return }
      const expected = at
      try {
        db.transaction(() => {
          const cur = this.row(db, file)
          if ((cur?.indexed_to ?? 0) !== expected) throw new Error('another writer')
          if (!cur) db.query('INSERT INTO sources(path, kind, agent, channel, conv, ino, indexed_to, head_sha, mark_sha, immutable) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)')
            .run(file, 'thread', info.agent, info.channel, info.conv, st.ino, fp.head, fp.mark, info.immutable ? 1 : 0)
          const im = db.query('INSERT OR IGNORE INTO messages(agent, channel, conv, id, ts, direction, path, off, len) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          for (const m of msgs) im.run(info.agent, info.channel, info.conv, m.id, m.ts, m.direction, file, m.off, m.len)
          const ic = db.query('INSERT OR REPLACE INTO changes(path, off, target, kind, rec) VALUES (?, ?, ?, ?, ?)')
          for (const c of chs) ic.run(file, c.off, c.target, c.kind, c.rec)
          db.query('UPDATE sources SET ino = ?, indexed_to = ?, head_sha = ?, mark_sha = ? WHERE path = ?').run(st.ino, next, fp.head, fp.mark, file)
        })()
      } catch { aborted = true; return }
      msgs.length = 0
      chs.length = 0
      at = next
    }
    await scan(this.fs, file, from, st.size, (off, bytes) => {
      const p = parseLine(bytes, off)
      if (!p) return
      if (p.kind === 'message') msgs.push({ id: p.id, ts: p.ts, direction: p.direction, off, len: bytes.length })
      else chs.push({ off, target: p.target, kind: p.kind, rec: p.kind === 'edit' ? null : JSON.stringify(p.rec) })
    }, flush, this.chunk, this.maxLine)
    if (aborted) this.failed.add(file)
    else this.updateThread(db, info)
  }

  /** The thread's row: messages shown (a person's deleted one is not), first and last time. Title stays empty: it depends on edits. */
  private updateThread(db: Database, info: { agent: string; channel: string; conv: string }): void {
    try {
      const r = db.query(`
        SELECT count(*) AS n, min(m.ts) AS first_ts, max(m.ts) AS last_ts FROM messages m
        WHERE m.agent = ?1 AND m.channel = ?2 AND m.conv = ?3
          AND NOT (m.direction = 'in' AND EXISTS (
            SELECT 1 FROM changes c JOIN sources s ON s.path = c.path
            WHERE c.kind = 'delete' AND c.target = m.id AND s.agent = m.agent AND s.channel = m.channel AND s.conv = m.conv))
      `).get(info.agent, info.channel, info.conv) as { n: number; first_ts: string | null; last_ts: string | null }
      db.query('INSERT OR REPLACE INTO threads(agent, channel, conv, title, first_ts, last_ts, count) VALUES (?, ?, ?, NULL, ?, ?, ?)')
        .run(info.agent, info.channel, info.conv, r.first_ts, r.last_ts, r.n)
    } catch { /* a summary row only */ }
  }

  /**
   * Empty the database and index `files` (archives first: they never change) from scratch. Returns
   * what was indexed and which files failed (one that could not be read or written in full). The tables are cleared inside one transaction on the same file, never
   * unlinked: a daemon that has the database open keeps reading the live file, and sees either the
   * old rows, no rows, or the rebuilt ones.
   */
  async rebuild(files: string[], progress?: (file: string, done: number, total: number) => void): Promise<{ sources: number; indexed: number; failed: string[]; messages: number }> {
    this.retryAt = 0
    this.rebuilding = true
    try {
      // A catch-up already running read its starting row before the tables are cleared below; if it
      // were reused it would find the file "up to date" and index nothing. Let it finish first.
      await this.idle()
      const db = this.open()
      if (!db) throw new Error(`the index database cannot be opened (${this.path})`)
      db.transaction(() => {
        for (const t of ['changes', 'messages', 'sources', 'threads']) db.exec(`DELETE FROM ${t}`)
        db.query("INSERT OR REPLACE INTO meta(key, value) VALUES ('built_at', ?)").run(new Date().toISOString())
      })()
      const ordered = [...files.filter(f => describeSource(f).immutable), ...files.filter(f => !describeSource(f).immutable)]
      let i = 0
      const failed: string[] = []
      for (const f of ordered) {
        await this.catchUp(f)
        if (this.failed.has(f)) failed.push(f)
        progress?.(f, ++i, ordered.length)
      }
      // The handle may have been closed and reopened by a failed catch-up: ask the current one.
      let messages = 0
      try {
        const cur = this.open()
        if (!cur) throw new Error('the index database cannot be opened')
        messages = (cur.query('SELECT count(*) AS n FROM messages').get() as { n: number } | undefined)?.n ?? 0
      } catch (e) {
        throw new Error(`the index was rebuilt but its messages could not be counted: ${e instanceof Error ? e.message : String(e)}`)
      }
      return { sources: ordered.length, indexed: ordered.length - failed.length, failed, messages }
    } finally { this.rebuilding = false }
  }

  /**
   * Compare the index with the files. For each source: does it still fit its file, do the message
   * and change counts match a fresh read of the bytes indexed, and do a sample of `id -> offset`
   * entries point at that message's line. `stale` (replaced, shrunk or gone) and `behind` (the file
   * has grown) are not errors: the next read indexes them again.
   */
  async check(files: string[] = [], sample = 20): Promise<CheckReport> {
    const report: CheckReport = { sources: 0, problems: [], stale: [], behind: [], notIndexed: [] }
    const db = this.open()
    if (!db) { report.problems.push(`the index database cannot be opened (${this.path})`); return report }
    const rows = db.query('SELECT path FROM sources ORDER BY path').all() as { path: string }[]
    const indexed = new Set(rows.map(r => r.path))
    for (const f of files) if (!indexed.has(f)) report.notIndexed.push(f)
    for (const { path } of rows) {
      report.sources++
      const row = this.row(db, path)!
      let st
      try { st = await this.fs.stat(path) } catch { report.stale.push(`${path}: the file is gone`); continue }
      if (!(await this.looksSame(path, row, st))) { report.stale.push(`${path}: the file was replaced or changed under the index`); continue }
      if (row.indexed_to < st.size) report.behind.push(path)
      const ids = new Set<string>()
      let changes = 0
      await scan(this.fs, path, 0, row.indexed_to, (off, bytes) => {
        const p = parseLine(bytes, off)
        if (!p) return
        if (p.kind === 'message') ids.add(p.id)
        else changes++
      })
      const m = (db.query('SELECT count(*) AS n FROM messages WHERE path = ?').get(path) as { n: number }).n
      const c = (db.query('SELECT count(*) AS n FROM changes WHERE path = ?').get(path) as { n: number }).n
      if (m !== ids.size) report.problems.push(`${path}: ${m} messages indexed, ${ids.size} in the file`)
      if (c !== changes) report.problems.push(`${path}: ${c} change lines indexed, ${changes} in the file`)
      const all = db.query('SELECT id, off FROM messages WHERE path = ? ORDER BY off').all(path) as { id: string; off: number }[]
      const step = Math.max(1, Math.floor(all.length / sample))
      let h: TranscriptHandle | null = null
      try {
        h = await this.fs.open(path)
        for (let i = 0; i < all.length; i += step) {
          const e = all[i]!
          const buf = Buffer.allocUnsafe(Math.min(64 * 1024, row.indexed_to - e.off))
          const got = await readFully(h, buf, e.off)
          const nl = buf.subarray(0, got).indexOf(NL)
          const p = parseLine(buf.subarray(0, nl === -1 ? got : nl), e.off)
          if (!p || p.kind !== 'message' || p.id !== e.id) report.problems.push(`${path}: message ${e.id} is not at offset ${e.off}`)
        }
      } catch (e) {
        report.problems.push(`${path}: could not read to check offsets (${e instanceof Error ? e.message : String(e)})`)
      } finally { await h?.close().catch(() => {}) }
    }
    return report
  }
}

export interface CheckReport {
  sources: number
  /** Differences between the index and the files. */
  problems: string[]
  stale: string[]
  behind: string[]
  /** Given files that the index has no source for. */
  notIndexed: string[]
}
