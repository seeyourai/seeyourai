// Rolling a web chat thread into monthly archives (docs/design/history-at-scale.md 2.2).
//
// A thread's live file keeps its path. On the first append of a new month (UTC), the writer moves
// the live file behind it, whole, as one archive, and the line goes into a fresh live file:
//
//   threads/main.jsonl                     live: this month
//   threads/main.archive/2026-11.jsonl     the old live file, renamed (never copied), never changed again
//   threads/main.archive/2026-11.meta.json { messages, firstTs, lastTs, title, bytes, sha256 }
//
// The first roll of a big old file moves all of it into one archive: readers depend only on the
// ORDER of the segments (lib/core/segments.ts), never on the dates in the lines.
//
// Every writer of a thread file appends while holding the THREADS LOCK: an OS file lock (an
// exclusive SQLite transaction, lib/system/machine-lock.ts) on <chat dir>/.threads.lock, so it is
// shared by the dashboard, the web channel process and the command line, and the kernel drops it
// when its holder dies. The roll happens only while that lock is really held. Without it (another
// process held it too long, or it could not be opened) the line is appended as before and nothing
// rolls. On any other doubt (an unfinished last line, no time on the last lines, an archive name
// that would not sort last or is taken, an archive folder that cannot be listed, the file changed
// under us) it does not roll either: the line goes to the live file and a later append tries again.
// A later append of the same month does try: a live file written this month that STARTS in an
// earlier month still rolls (into an archive named for the month before; see rollDue). Rolling is
// only ever late, never wrong.
//
// Steps, and what a crash between them leaves:
//   1. mkdir <id>.archive/                  an empty folder: read as no archive; the next append rolls
//   2. rename live -> <id>.archive/<m>.jsonl the archive, no live file: readers take it as a thread
//                                            that just rolled; the next append creates the live file
//   3. fsync both folders                    so the rename is on disk before the new live file is
//   4. append the line to a new live file    (the caller's write)
//   5. write <m>.meta.json (temp + rename)   missing or damaged meta is ignored by every reader; a
//                                            later roll (or an append with no live file) writes it
//                                            Known cost, left as is: the meta (count, title, sha256) is
//                                            computed synchronously over the whole archive, so the writing
//                                            process stalls for it (about 100 ms for a 72 MB thread, growing
//                                            with size), once a month per thread, after the lock is let go.
//
// ROLL_THREADS is the switch. Off, nothing here ever renames anything; the lock is still taken.

import { createHash } from 'node:crypto'
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { tryMachineLock } from '../system/machine-lock.ts'
import { archiveDirOf, parseSegmentMeta, segmentMetaPath, type SegmentMeta } from '../core/segments.ts'
import { foldThread, isMessageLine, type FoldableMessage } from './chat-reactions.ts'
import { isDeleteLine, isEditLine } from './chat-edits.ts'
import { lockOwner, rollWaitsFor } from './thread-writers.ts'

/**
 * THE switch for rolling. false: thread files are never rolled (every reader already understands
 * archives, and every writer already takes the threads lock). SEEYOURAI_ROLL_THREADS=on|off
 * overrides it for one process.
 *
 * What must be true before it is turned on: EVERY running process that appends to a thread file is
 * lock-aware (takes the threads lock around its append). A channel process of an older release, still
 * running until its agent restarts, appends without the lock: its line can land in the old file just
 * after the roll renamed it, so it is in the archive, behind where the inbound watcher already read.
 * Shipping this file with the switch off for one release, and restarting every agent on it, makes
 * that true; turning it on in the release before that does not. A due roll also checks it each time
 * (lib/channels/thread-writers.ts): while a web channel server or dashboard that left no marker is
 * running (a build older than that file), it waits. An older channel server does worse than append
 * without the lock: one from before archives were read (before history-at-scale's readers) takes the
 * new live file for a replaced one and skips the messages already in it.
 */
export const ROLL_THREADS = false

/** Is rolling on for this process: ROLL_THREADS, or SEEYOURAI_ROLL_THREADS when it says on or off. */
export function rollingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.SEEYOURAI_ROLL_THREADS ?? '').trim()
  if (/^(on|1|true|yes)$/i.test(v)) return true
  if (/^(off|0|false|no)$/i.test(v)) return false
  return ROLL_THREADS
}

/** The threads lock's file, in a bot's chat folder (channels/<bot>/web), whichever folder holds its threads. */
export const THREADS_LOCK = '.threads.lock'
export const threadsLockPath = (chatDir: string): string => join(chatDir, THREADS_LOCK)

/**
 * How long a writer waits for the threads lock, from the moment it asked, before it appends without
 * it (and does not roll), when rolling is on. Every caller may already hold a lock of its own while
 * it waits: the repo lock (History.locked; other waiters give up on it after 60 s) or the reply
 * fallback's lock (it passes its own shorter wait, see reply-fallback.ts). 10 s fits under both.
 */
export const LOCK_WAIT_MS = 10_000
/** The same wait when rolling is off: the lock then protects nothing, so a busy lock costs a write this much at most. */
export const LOCK_WAIT_OFF_MS = 250

export interface LockOpts {
  /** The longest wait, counted from the call (not from reaching the front of this process's queue). Default: LOCK_WAIT_MS with rolling on, LOCK_WAIT_OFF_MS with it off. */
  waitMs?: number
  /** Is rolling on (picks the default wait): rollingEnabled() unless given. */
  rolling?: boolean
  /** Between tries (tests pass one that does not wait). */
  sleep?: (ms: number) => Promise<void>
  /** Elapsed-time clock for the wait, in ms (tests inject one). */
  clock?: () => number
  /** Take the lock: the real one by default (tests swap in one that fails). */
  tryLock?: (path: string) => (() => void) | null
  log?: (s: string) => void
}

const queues = new Map<string, Promise<unknown>>()
const realSleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

/**
 * Run `fn` holding the threads lock at `path`; `fn(true)` when it is held, `fn(false)` when it could
 * not be had within the wait (or not opened at all): `fn` then appends as writers always did, and
 * must not roll. In this process callers queue, so only the first in line polls the file lock.
 *
 * The wait is counted from THIS call: callers queued behind a lock that stays busy (its holder is
 * paused, or the file system always says busy) all give up together, after one wait, not one wait
 * each in turn.
 *
 * NEVER nest it (call it again, for the same lock, from inside `fn`): the inner call queues behind
 * the outer one and waits for it for good. A writer takes it once, around its own append.
 */
export function withThreadsLock<T>(path: string, fn: (held: boolean) => Promise<T> | T, o: LockOpts = {}): Promise<T> {
  const now = o.clock ?? (() => performance.now())
  const waitMs = o.waitMs ?? ((o.rolling ?? rollingEnabled()) ? LOCK_WAIT_MS : LOCK_WAIT_OFF_MS)
  const until = now() + waitMs
  const run = async (): Promise<T> => {
    const sleep = o.sleep ?? realSleep
    const take = o.tryLock ?? tryMachineLock
    let release: (() => void) | null = null
    for (;;) {
      try { release = take(path) } catch (e) {
        o.log?.(`threads lock ${path} could not be opened (${e instanceof Error ? e.message : String(e)}): appending without it, no roll`)
        break
      }
      if (release) break
      if (now() >= until) {
        o.log?.(`threads lock ${path} still held after ${waitMs} ms: appending without it, no roll`)
        break
      }
      await sleep(Math.min(5 + Math.random() * 15, Math.max(1, until - now())))
    }
    try { return await fn(release !== null) } finally { release?.() }
  }
  const mine = (queues.get(path) ?? Promise.resolve()).then(run, run)
  const done = mine.then(() => {}, () => {})
  queues.set(path, done)
  void done.then(() => { if (queues.get(path) === done) queues.delete(path) })
  return mine
}

// ------------------------------------------------------------------ the roll

/**
 * The points between the steps of a roll, each named for the step about to happen: `meta` is after
 * the append and before the meta file, `meta-rename` after the meta's temp file and before its
 * rename. A test's `step` hook ends its process at one to act out a crash there.
 */
export type RollStep = 'mkdir' | 'rename' | 'fsync' | 'append' | 'meta' | 'meta-rename'

export interface RollOpts {
  /** ROLL_THREADS (through rollingEnabled) unless given. */
  enabled?: boolean
  /** Reads bytes [start, end) of a file (tests count the reads). */
  read?: (path: string, start: number, end: number) => Buffer
  now?: () => Date
  /** Called just before each step. */
  step?: (s: RollStep) => void
  log?: (s: string) => void
  /**
   * Why a roll that is due must wait (a running process may write thread files without the threads
   * lock: lib/channels/thread-writers.ts), or null. Asked only when a roll is due. appendThreadChunk
   * gives the real check; none = no check (tests of the roll itself).
   */
  gate?: () => string | null
}

/** "2026-11" for a time, in UTC. */
export function utcMonth(ms: number): string {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** How much of the live file's end is read for the time of its last line. */
const TAIL_BYTES = 64 * 1024
/** How much of the live file's start is read for the time of its first line (more only when that line is longer). */
const HEAD_BYTES = 4 * 1024

function readRange(path: string, start: number, end: number): Buffer {
  const fd = openSync(path, 'r')
  try {
    const buf = Buffer.alloc(Math.max(0, end - start))
    let got = 0
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, start + got)
      if (n <= 0) break
      got += n
    }
    return buf.subarray(0, got)
  } finally { closeSync(fd) }
}

/** The `ts` of the newest line (of any kind) in the end of a file that has one; null when none of those lines has one. */
function lastTsIn(tail: Buffer, truncated: boolean): number | null {
  const lines = tail.toString('utf8').split('\n')
  if (truncated) lines.shift() // starts mid-line
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!.trim()
    if (!l) continue
    try {
      const ts = (JSON.parse(l) as { ts?: unknown }).ts
      const ms = typeof ts === 'string' ? Date.parse(ts) : NaN
      if (Number.isFinite(ms)) return ms
    } catch { /* a line we cannot read says nothing */ }
  }
  return null
}

/** The `ts` of the first whole line of a file of `size` bytes; null when it has none (or no whole first line within 1 MB). */
function firstTs(read: Reader, live: string, size: number): number | null {
  for (let want = HEAD_BYTES; ; want *= 4) {
    const head = read(live, 0, Math.min(size, want))
    const nl = head.indexOf(10)
    if (nl >= 0) {
      try {
        const ts = (JSON.parse(head.subarray(0, nl).toString('utf8')) as { ts?: unknown }).ts
        const ms = typeof ts === 'string' ? Date.parse(ts) : NaN
        return Number.isFinite(ms) ? ms : null
      } catch { return null }
    }
    if (want >= size || want >= 1024 * 1024) return null
  }
}

function lstatOrNull(path: string): unknown {
  try { return lstatSync(path) } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e // cannot tell: the caller's roll fails, and the line goes to the live file
  }
}

function fsyncDir(dir: string): void {
  const fd = openSync(dir, 'r')
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

type Reader = (path: string, start: number, end: number) => Buffer

/** "2031-01" for "2031-02" (the month before, in UTC). */
function monthBefore(ms: number): string {
  const d = new Date(ms)
  return utcMonth(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 1)
}

/**
 * Live files (path -> "<inode>:<month>") seen, in this process, to start in that month: nothing in
 * them is from an earlier month, so no roll is due for them before the next month. This is what
 * keeps an ordinary append at one stat: the file's start is read once per file, month and process.
 */
const startsThisMonth = new Map<string, string>()

/**
 * Why a roll is not due now (or null: roll into `month`). Reads one stat; the file's end only when
 * its mtime is from an earlier month, or when it is from this month and the file starts before it
 * (the month's first append did not roll: the reply fallback appended, the threads lock was not to be
 * had, or a restore gave the file a new mtime). That late roll is named for the month before this one,
 * and carries the lines of this month that came before it: readers go by the ORDER of the segments,
 * never by the dates in them, and the next month's roll still sorts after it.
 */
function rollDue(live: string, nowMs: number, read: Reader): { why: string } | { month: string; ino: number; size: number } {
  let st
  try { st = statSync(live) } catch { return { why: 'no live file' } }
  if (!st.isFile()) return { why: 'not a file' }
  if (st.size === 0) return { why: 'empty' }
  const nowMonth = utcMonth(nowMs)
  const memo = `${st.ino}:${nowMonth}`
  let month: string | null = null
  let tail: Buffer | null = null
  let from = 0
  // Written before this month: the time of its last line says which month it ends in.
  if (utcMonth(st.mtimeMs) < nowMonth) {
    from = Math.max(0, st.size - TAIL_BYTES)
    tail = read(live, from, st.size)
    if (tail.at(-1) !== 0x0a) return { why: 'the last line is unfinished' }
    const last = lastTsIn(tail, from > 0)
    if (last === null) return { why: 'no time on the last lines' }
    if (last > nowMs) return { why: 'the last line is from the future' }
    if (utcMonth(last) < nowMonth) month = utcMonth(last)
  }
  if (month === null) {
    // Written this month (its mtime, or its last line, says so). A roll is still due when the file
    // starts before this month: the month's first append did not roll it.
    const why = tail ? 'the last line is from this month' : 'written this month'
    if (startsThisMonth.get(live) === memo) return { why }
    const first = firstTs(read, live, st.size)
    // A first line with no time cannot say: no roll this month, and no read of it on every append either.
    if (first === null) { startsThisMonth.set(live, memo); return { why: 'no time on the first line' } }
    if (utcMonth(first) >= nowMonth) { startsThisMonth.set(live, memo); return { why } }
    if (!tail) {
      from = Math.max(0, st.size - TAIL_BYTES)
      tail = read(live, from, st.size)
    }
    if (tail.at(-1) !== 0x0a) return { why: 'the last line is unfinished' }
    const last = lastTsIn(tail, from > 0)
    if (last !== null && last > nowMs) return { why: 'the last line is from the future' }
    month = monthBefore(nowMs)
  }
  // The new archive must sort after every archive there is (a reader's order is the name order).
  // Only "no folder" means no archives: a folder that cannot be listed may hold this very name.
  let names: string[] = []
  try { names = readdirSync(archiveDirOf(live)).filter(n => n.endsWith('.jsonl') && !n.startsWith('.')) } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') return { why: `the archive folder could not be listed (${code ?? String(e)})` }
  }
  if (names.some(n => n >= `${month}.jsonl`)) {
    // Nothing can roll into this month any more: say so once, not on every append of the month.
    startsThisMonth.set(live, memo)
    return { why: `an archive at or after ${month} is there already` }
  }
  return { month, ino: st.ino, size: st.size }
}

export interface RollResult {
  /** The archive the live file became; absent when it did not roll. */
  archive?: string
  /** Why it did not roll (when it was on and could have). */
  why?: string
}

/**
 * Steps 1-3 of a roll (see the top of the file), to be called holding the threads lock, right before
 * the caller appends its line. Returns the archive it made, or why it made none. Never throws for
 * "not due"; a failing step throws and leaves one of the states a crash would (appendThreadChunk
 * then logs it and appends the line all the same).
 */
export function rollIfDue(live: string, o: RollOpts = {}): RollResult {
  if (!(o.enabled ?? rollingEnabled())) return {}
  const nowMs = (o.now ?? (() => new Date()))().getTime()
  const due = rollDue(live, nowMs, o.read ?? readRange)
  if ('why' in due) return { why: due.why }
  const wait = o.gate?.() ?? null
  if (wait) return { why: wait }
  const dir = archiveDirOf(live)
  const archive = join(dir, `${due.month}.jsonl`)
  o.step?.('mkdir')
  mkdirSync(dir, { recursive: true })
  // Under the lock nothing appends; a file that changed anyway has a writer without the lock: leave it be.
  const again = statSync(live)
  if (again.ino !== due.ino || again.size !== due.size) return { why: 'the live file changed while it was looked at' }
  o.step?.('rename')
  // rename() replaces a file of that name, and a month of history with it. There is no rename that
  // refuses (RENAME_NOREPLACE / RENAME_EXCL) from Node, and link-then-unlink, which does refuse,
  // leaves two names for one file if it dies between the two: every reader would show that month
  // twice, and the next append would write into the archive. So the name is checked here, as late as
  // can be, under the threads lock that every roll holds (importArchives, the one-time move into a
  // repo, also makes archives, under the repo lock only).
  if (lstatOrNull(archive)) return { why: `${basename(archive)} is there already` }
  renameSync(live, archive)
  o.step?.('fsync')
  fsyncDir(dir)
  fsyncDir(dirname(live))
  const after = statSync(archive)
  if (after.size !== due.size) o.log?.(`thread roll: ${archive} grew while it was renamed (a writer without the threads lock); its meta will not match it`)
  o.step?.('append')
  return { archive }
}

// ------------------------------------------------------------------ the meta file

/** A message's words as a thread title (one line, at most 48 characters), or null when it has none. The thread list uses the same rule. */
export function titleOfText(text: unknown): string | null {
  if (typeof text !== 'string' || !text.trim()) return null
  const t = text.trim().replace(/\s+/g, ' ')
  return t.length > 48 ? `${t.slice(0, 47)}…` : t
}

/** How many of the first messages a title is looked for in (as the thread list's summary does). */
const TITLE_LOOK = 32
const META_CHUNK = 1024 * 1024

/**
 * What an archive's meta file says of it, from one streamed read: the messages a reader shows (a
 * message line counts once by id; a person's message with a delete line does not count), the
 * first message with words (as edited) among the first few, the earliest and latest `ts` of any
 * line, and its size and sha256. Counted the way the thread list counts a file on its own.
 */
export function computeSegmentMeta(file: string): SegmentMeta {
  const size = statSync(file).size
  const hash = createHash('sha256')
  const seen = new Map<string, boolean>() // message key -> is the person's
  const deleted = new Set<string>()
  const firstRecs: unknown[] = [] // the first TITLE_LOOK messages' lines
  const firstIds = new Set<string>()
  const changes: unknown[] = [] // edits and deletes of those
  let lo = Infinity
  let hi = -Infinity
  let off = 0
  let carry = Buffer.alloc(0)
  let lineAt = 0
  const line = (bytes: Buffer, at: number) => {
    const text = bytes.toString('utf8').trim()
    if (!text) return
    let rec: unknown
    try { rec = JSON.parse(text) } catch { return }
    const ts = (rec as { ts?: unknown } | null)?.ts
    const ms = typeof ts === 'string' ? Date.parse(ts) : NaN
    if (Number.isFinite(ms)) { if (ms < lo) lo = ms; if (ms > hi) hi = ms }
    if (isDeleteLine(rec)) {
      deleted.add(rec.target)
      if (firstIds.has(rec.target)) changes.push(rec)
    } else if (isEditLine(rec)) {
      if (firstIds.has(rec.target)) changes.push(rec)
    } else if (isMessageLine(rec)) {
      const id = (rec as { id?: unknown }).id
      const key = typeof id === 'string' && id ? id : `#${at}`
      if (seen.has(key)) return
      seen.set(key, rec.direction === 'in')
      if (firstRecs.length < TITLE_LOOK * 2 && typeof id === 'string' && id) { firstRecs.push(rec); firstIds.add(id) }
    }
  }
  const fd = openSync(file, 'r')
  try {
    const buf = Buffer.alloc(META_CHUNK)
    while (off < size) {
      const n = readSync(fd, buf, 0, Math.min(META_CHUNK, size - off), off)
      if (n <= 0) break
      const chunk = buf.subarray(0, n)
      hash.update(chunk)
      off += n
      let data = carry.length ? Buffer.concat([carry, chunk]) : chunk
      let from = 0
      for (let nl = data.indexOf(10); nl !== -1; nl = data.indexOf(10, from)) {
        line(data.subarray(from, nl), lineAt)
        lineAt += nl + 1 - from
        from = nl + 1
      }
      carry = Buffer.from(data.subarray(from))
      data = Buffer.alloc(0)
    }
    if (carry.length) line(carry, lineAt)
  } finally { closeSync(fd) }
  let messages = 0
  for (const [key, isIn] of seen) if (!(isIn && deleted.has(key))) messages++
  // The title: the first message shown (not a deleted one of the person's) among the first few, as edited.
  let title: string | null = null
  const folded = foldThread<FoldableMessage & { id: string }>([...firstRecs, ...changes])
  let looked = 0
  for (const m of folded) {
    if (m.direction === 'in' && deleted.has(m.id)) continue
    if (looked++ >= TITLE_LOOK) break
    title = titleOfText(m.text)
    if (title !== null) break
  }
  const iso = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null)
  return { messages, firstTs: iso(lo), lastTs: iso(hi), title, bytes: off, sha256: hash.digest('hex') }
}

/**
 * Write the meta file of `archive` (temp file, fsync, rename), unless a valid one is there. Also
 * fills in the meta of any older archive of the same thread that has none (a crash between steps
 * 4 and 5 of an earlier roll), and removes the temp files such a crash left. Best effort: a meta
 * is only a shortcut, so a failure here is logged and nothing else.
 */
export function writeArchiveMetas(liveOrArchive: string, o: { log?: (s: string) => void; step?: (s: RollStep) => void } = {}): void {
  const dir = liveOrArchive.endsWith('.jsonl') && basename(dirname(liveOrArchive)).endsWith('.archive') ? dirname(liveOrArchive) : archiveDirOf(liveOrArchive)
  let names: string[]
  try { names = readdirSync(dir) } catch { return }
  for (const n of names) {
    // A temp file of ours (writeMeta below) that a crash left: never a segment, never a meta.
    if (n.startsWith('.') && n.endsWith('.tmp')) rmSync(join(dir, n), { force: true })
  }
  for (const n of names.filter(x => x.endsWith('.jsonl') && !x.startsWith('.')).sort()) {
    const seg = join(dir, n)
    try {
      const metaPath = segmentMetaPath(seg)
      let have: string | null = null
      try { have = readRange(metaPath, 0, statSync(metaPath).size).toString('utf8') } catch { /* none */ }
      if (have !== null && parseSegmentMeta(have, statSync(seg).size)) continue
      // Synchronous, one read of the whole archive: the writer stalls for it once a month (see step 5 at the top).
      writeMeta(metaPath, JSON.stringify(computeSegmentMeta(seg)), o.step)
    } catch (e) {
      o.log?.(`thread roll: could not write the meta of ${seg}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}

function writeMeta(path: string, text: string, step?: (s: RollStep) => void): void {
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`)
  try {
    const fd = openSync(tmp, 'w', 0o600)
    try {
      writeSync(fd, text)
      fsyncSync(fd)
    } finally { closeSync(fd) }
    step?.('meta-rename')
    renameSync(tmp, path)
  } catch (e) {
    try { rmSync(tmp, { force: true }) } catch { /* the error below is the one to report */ }
    throw e
  }
}

// ------------------------------------------------------------------ one append

export interface AppendLineOpts extends RollOpts, LockOpts {
  /** <chat dir>/.threads.lock (threadsLockPath). */
  lockPath: string
}

/**
 * Append `chunk` (whole lines) to the live thread file `live` with `write`, holding the threads lock;
 * on the first append of a new month (when rolling is on and the lock is held), roll first. The meta
 * file is written after the line (and after the lock is let go): it is only a shortcut for readers.
 * Returns what `write` returned, and the archive when it rolled.
 */
export async function appendThreadChunk<T>(live: string, write: () => T, o: AppendLineOpts): Promise<{ value: T; archive?: string }> {
  const rolling = o.enabled ?? rollingEnabled()
  const { value, archive, metaDue } = await withThreadsLock<{ value: T; archive?: string; metaDue: boolean }>(o.lockPath, held => {
    let r: RollResult = {}
    let metaDue = false
    if (held) {
      // A roll that fails part way leaves one of the states a crash would; the line still goes to the live file.
      try { r = rollIfDue(live, { ...o, gate: o.gate ?? (() => { const w = lockOwner(o.lockPath); return rollWaitsFor(w.home, w.bot, { log: o.log }) }) }) } catch (e) {
        o.log?.(`thread roll: ${live} not rolled: ${e instanceof Error ? e.message : String(e)}`)
      }
      // A live file that is not there while archives are: a roll's append never happened; see that the archives have their meta.
      if (!r.archive && r.why === 'no live file' && (o.enabled ?? rollingEnabled())) metaDue = true
    } else if (o.enabled ?? rollingEnabled()) o.log?.(`thread roll: ${live} not rolled: the threads lock was not held`)
    const value = write()
    return { value, archive: r.archive, metaDue }
  }, { ...o, rolling: o.rolling ?? rolling })
  if (archive || metaDue) o.step?.('meta')
  if (archive || metaDue) writeArchiveMetas(archive ?? live, { log: o.log, step: o.step })
  return { value, ...(archive ? { archive } : {}) }
}
