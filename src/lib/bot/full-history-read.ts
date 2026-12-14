// Reading an agent's full history (SYA-609) for one page: which files hold it, and each file read
// from a point in time BACKWARDS, a chunk at a time, under one byte budget per request.
//
// Sources: every web chat thread (commands/chat.ts's JSONL files), every Claude Code transcript of
// the agent (its own folder under the projects root, and folders carried over from another
// computer or an older path, see transcriptFolders), and for an agent not on Claude Code its
// Telegram log (lib/channels/telegram-log.ts). Mail and schedules come from the transcripts, as
// the Chat timeline reads them (lib/claude/channel-activity.ts).
//
// MEMORY: a transcript can be close to a gigabyte and the daemon has 0.5 GB. Nothing here reads a
// whole file: a page starts with a binary search for its cursor's time (a few 64 KB reads), then
// reads backwards in CHUNK_BYTES pieces until it has the page or the budget is spent, so memory is
// one chunk plus one line (a line over MAX_LINE_BYTES is skipped, never buffered). Only lines that
// can give a timeline line are decoded (full-history.ts transcriptLineWanted).

import { open, readdir, stat, type FileHandle } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { cwdKeys, escapeCwd } from '../claude/transcript.ts'
import { isEditLine, isDeleteLine } from '../channels/chat-edits.ts'
import { listSegmentsSync, readSegmentMeta } from '../core/segments.ts'
import {
  capText, matchesQuery, olderThan, mergeHistoryPage, transcriptLineItems, transcriptLineWanted, webLineItem,
  type HistoryCursor, type HistoryItem, type HistoryPage, type SourcePage,
} from './full-history.ts'

export const CHUNK_BYTES = 256 * 1024
export const MAX_LINE_BYTES = 4 * 1024 * 1024
/** All the bytes one page may read, across every source. */
export const PAGE_BUDGET_BYTES = 32 * 1024 * 1024
const SEEK_WINDOW = 64 * 1024
/** A file's mtime is when it was last written; a line's own time can be a little later than a clock that was behind. */
const MTIME_SLACK_MS = 5 * 60_000

export interface Budget { left: number }

/** One file (or list) the timeline is read from. */
export interface HistorySourceSpec {
  /** For tests and the answer's notes. */
  id: string
  /** The times its lines lie between, read cheaply (a file's first and last line) and remembered. */
  bounds(): Promise<{ lowerMs: number; upperMs: number }>
  read(before: HistoryCursor | null, want: number, q: string, budget: Budget): Promise<SourcePage>
}

// ------------------------------------------------------------------ the backward reader

const TIME_RE = /"(?:timestamp|ts)":"(\d{4}-\d\d-\d\dT[0-9:.]+(?:Z|[+-]\d\d:\d\d))"/

/** The time of the first line that has one, in [from, to). Null when the window has none. */
async function firstTimeIn(fh: FileHandle, from: number, to: number): Promise<number | null> {
  const len = Math.max(0, Math.min(SEEK_WINDOW, to - from))
  if (len === 0) return null
  const buf = Buffer.allocUnsafe(len)
  const { bytesRead } = await fh.read(buf, 0, len, from)
  const nl = buf.indexOf(0x0a)
  const text = buf.subarray(nl < 0 ? 0 : nl + 1, bytesRead).toString('latin1')
  const m = TIME_RE.exec(text)
  if (!m) return null
  const ms = Date.parse(m[1]!)
  return Number.isFinite(ms) ? ms : null
}

/**
 * Where to read backwards from to find the lines before `ms`: a byte offset at a line's end, after
 * which (going by the file's mostly rising times) every line is at or after `ms`. A window with no
 * time in it is taken as "before", which only means reading more, never missing a line.
 */
export async function seekEnd(fh: FileHandle, size: number, ms: number, budget: Budget): Promise<number> {
  let lo = 0
  let hi = size
  while (hi - lo > CHUNK_BYTES && budget.left > 0) {
    const mid = Math.floor((lo + hi) / 2)
    budget.left -= SEEK_WINDOW
    const t = await firstTimeIn(fh, mid, hi)
    if (t === null || t < ms) lo = mid
    else hi = mid
  }
  if (hi >= size) return size
  // To the end of the line `hi` is in, so no line is cut.
  const buf = Buffer.allocUnsafe(SEEK_WINDOW)
  for (let at = hi; at < size && budget.left > 0;) {
    const { bytesRead } = await fh.read(buf, 0, Math.min(SEEK_WINDOW, size - at), at)
    budget.left -= bytesRead
    if (bytesRead <= 0) break
    const nl = buf.subarray(0, bytesRead).indexOf(0x0a)
    if (nl >= 0) return at + nl + 1
    at += bytesRead
  }
  return size
}

/**
 * The lines of [0, end) from the last to the first, each as bytes, until `onLine` says stop, the
 * start is reached (`atStart`) or the budget is spent.
 */
export async function readLinesBackward(
  fh: FileHandle, end: number, budget: Budget, onLine: (line: Buffer) => boolean | void,
): Promise<{ atStart: boolean }> {
  let pos = end
  let carry: Buffer | null = null // the start of the line that runs on into the chunk read before
  let skipping = false // the line being read is too long: drop it whole
  while (pos > 0) {
    if (budget.left <= 0) return { atStart: false }
    const n = Math.min(CHUNK_BYTES, pos)
    const start = pos - n
    const buf = Buffer.allocUnsafe(n)
    const { bytesRead } = await fh.read(buf, 0, n, start)
    if (bytesRead < n) return { atStart: false } // the file changed under us: stop here
    budget.left -= n
    pos = start
    let data = buf
    let right = data.length // the end of the next line to hand out (exclusive)
    const firstNl = data.indexOf(0x0a)
    if (skipping) {
      if (firstNl < 0) continue // still inside the long line
      right = data.lastIndexOf(0x0a) // the piece after it belongs to the long line
      skipping = false
      carry = null
    } else if (carry) {
      if (firstNl < 0 && data.length + carry.length > MAX_LINE_BYTES) { carry = null; skipping = true; continue }
      data = Buffer.concat([data, carry])
      right = data.length
      carry = null
    }
    // Hand out every whole line in data[.., right), last first.
    let at = right
    for (let nl = at > 0 ? data.lastIndexOf(0x0a, at - 1) : -1; nl >= 0; nl = at > 0 ? data.lastIndexOf(0x0a, at - 1) : -1) {
      const line = data.subarray(nl + 1, at)
      if (line.length && onLine(line) === true) return { atStart: false }
      at = nl
    }
    // What is left before the first newline: the file's first line, or the end of a line that starts earlier.
    const head = data.subarray(0, at)
    if (pos === 0) {
      if (head.length && onLine(head) === true) return { atStart: false }
      return { atStart: true }
    }
    if (head.length > MAX_LINE_BYTES) { skipping = true; carry = null } else carry = Buffer.from(head)
  }
  return { atStart: true }
}

// ------------------------------------------------------------------ a JSONL file as a source

/** The time a raw line carries (its `timestamp` or `ts`), looked for in its first and last few KB only: how far back a read got, even through lines it does not decode. */
export function lineTime(line: Buffer): number | null {
  const head = TIME_RE.exec(line.subarray(0, 1024).toString('latin1'))
  let found = head?.[1]
  if (!found && line.length > 1024) {
    let last: string | undefined
    for (const m of line.subarray(Math.max(1024, line.length - 4096)).toString('latin1').matchAll(TIME_RE_G)) last = m[1]
    found = last
  }
  if (!found) return null
  const ms = Date.parse(found)
  return Number.isFinite(ms) ? ms : null
}
const TIME_RE_G = new RegExp(TIME_RE.source, 'g')

/** A file's first and last line times, remembered while its size and mtime stay the same. */
const boundsMemo = new Map<string, { sig: string; lowerMs: number; upperMs: number }>()
const BOUNDS_MEMO_MAX = 4096
const BOUNDS_HEAD = 16 * 1024

async function fileBounds(path: string): Promise<{ lowerMs: number; upperMs: number }> {
  let fh: FileHandle | null = null
  try {
    const st = await stat(path)
    const sig = `${st.size}:${st.mtimeMs}:${st.ino}`
    const hit = boundsMemo.get(path)
    if (hit?.sig === sig) return hit
    fh = await open(path, 'r')
    const headLen = Math.min(BOUNDS_HEAD, st.size)
    const head = Buffer.allocUnsafe(headLen)
    await fh.read(head, 0, headLen, 0)
    const first = TIME_RE.exec(head.toString('latin1'))
    const tailLen = Math.min(SEEK_WINDOW, st.size)
    const tail = Buffer.allocUnsafe(tailLen)
    await fh.read(tail, 0, tailLen, st.size - tailLen)
    let last: string | undefined
    for (const m of tail.toString('latin1').matchAll(TIME_RE_G)) last = m[1]
    const lowerMs = first ? Date.parse(first[1]!) || 0 : 0 // unknown: as old as can be, so it is never passed over
    const lastMs = last ? Date.parse(last) : NaN
    const upperMs = Number.isFinite(lastMs) ? Math.max(lastMs, lowerMs) : st.mtimeMs + MTIME_SLACK_MS
    const b = { sig, lowerMs, upperMs }
    boundsMemo.delete(path)
    boundsMemo.set(path, b)
    if (boundsMemo.size > BOUNDS_MEMO_MAX) boundsMemo.delete(boundsMemo.keys().next().value!)
    return b
  } catch {
    return { lowerMs: 0, upperMs: 0 }
  } finally {
    await fh?.close().catch(() => {})
  }
}

interface FileSourceOpts {
  path: string
  id: string
  /** Cheap test on a line's bytes before it is decoded. */
  wanted?(line: Buffer): boolean
  /** The timeline lines in one decoded line. `state` lives for one read of the file. */
  items(line: string, state: Map<string, unknown>): HistoryItem[]
  /** Before reading back from `end`: look at the lines after it (web edits and deletes, which come after their message). */
  after?(fh: FileHandle, end: number, size: number, state: Map<string, unknown>, budget: Budget): Promise<void>
  /** Times the file's lines lie between, when they are known without reading it (an archive's meta file). */
  bounds?(): Promise<{ lowerMs: number; upperMs: number }>
}

function fileSource(o: FileSourceOpts): HistorySourceSpec {
  return {
    id: o.id,
    bounds: o.bounds ?? (() => fileBounds(o.path)),
    async read(before, want, q, budget) {
      let fh: FileHandle
      try {
        fh = await open(o.path, 'r')
      } catch {
        return { items: [], complete: true }
      }
      try {
        const size = (await fh.stat()).size
        const end = before ? await seekEnd(fh, size, Date.parse(before.ts) + 1, budget) : size
        const state = new Map<string, unknown>()
        if (o.after) await o.after(fh, end, size, state, budget)
        const items: HistoryItem[] = []
        let oldest = Infinity
        const { atStart } = await readLinesBackward(fh, end, budget, line => {
          const t = lineTime(line)
          if (t !== null && t < oldest) oldest = t
          if (o.wanted && !o.wanted(line)) return
          for (const it of o.items(line.toString('utf8'), state)) {
            const ms = Date.parse(it.ts)
            if (ms < oldest) oldest = ms
            if (olderThan(it, before) && matchesQuery(it, q)) items.push(it)
          }
          // One past the page: then every line of the page is newer than where the read stopped.
          return items.length > want
        })
        if (atStart) return { items, complete: true }
        return { items, complete: false, ...(Number.isFinite(oldest) ? { reachedMs: oldest } : {}) }
      } catch {
        return { items: [], complete: true } // unreadable: as if empty, never a failed page
      } finally {
        await fh.close().catch(() => {})
      }
    },
  }
}

/** A fixed list (a small log read whole) as a source. */
export function listSource(id: string, list: readonly HistoryItem[]): HistorySourceSpec {
  const times = list.map(i => Date.parse(i.ts)).filter(Number.isFinite)
  const b = { lowerMs: times.length ? times.reduce((a, t) => Math.min(a, t)) : 0, upperMs: times.length ? times.reduce((a, t) => Math.max(a, t)) : 0 }
  return {
    id,
    bounds: async () => b,
    read: async (before, _want, q) => ({ items: list.filter(i => olderThan(i, before) && matchesQuery(i, q)), complete: true }),
  }
}

// ------------------------------------------------------------------ web threads

/** Bytes of a thread after a page's starting point looked through for edits and deletes. */
const WEB_AFTER_MAX = 8 * 1024 * 1024

/** Edits and deletes of the person's messages, folded in as a thread is read (chat-reactions.ts foldThread does the same forwards). */
function webFold(rec: unknown, state: Map<string, unknown>): boolean {
  if (isDeleteLine(rec)) {
    state.set(`del ${rec.target}`, true)
    return true
  }
  if (isEditLine(rec)) {
    // Read backwards, the first edit met is the newest: it wins.
    if (!state.has(`edit ${rec.target}`)) state.set(`edit ${rec.target}`, rec.text)
    return true
  }
  return false
}

/** Looks through bytes [from, stop) of `path` for edit and delete lines and folds them into `state`. */
async function foldChanges(fh: FileHandle, from: number, stop: number, state: Map<string, unknown>, budget: Budget): Promise<void> {
  let pos = from
  let carry = Buffer.alloc(0)
  while (pos < stop && budget.left > 0) {
    const n = Math.min(CHUNK_BYTES, stop - pos)
    const buf = Buffer.allocUnsafe(n)
    const { bytesRead } = await fh.read(buf, 0, n, pos)
    if (bytesRead <= 0) break
    budget.left -= bytesRead
    pos += bytesRead
    const data = carry.length ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead)
    let at = 0
    for (let nl = data.indexOf(0x0a); nl >= 0; nl = data.indexOf(0x0a, at)) {
      const line = data.subarray(at, nl)
      at = nl + 1
      if (!line.includes('"kind":"edit"') && !line.includes('"kind":"delete"')) continue
      try { webFold(JSON.parse(line.toString('utf8')), state) } catch { /* a partial line */ }
    }
    carry = Buffer.from(data.subarray(at))
    if (carry.length > MAX_LINE_BYTES) carry = Buffer.alloc(0)
  }
}

/**
 * Every thread of a threads folder as sources: its live file, and each archive (<id>.archive/*.jsonl,
 * lib/core/segments.ts) as a source of its own, so a page reads only the months it reaches. An
 * archive's time bounds come from its meta file when that fits the archive (no read), else from its
 * first and last lines. The edits and deletes for an archived message lie in later segments:
 * every source looks through the segments after its own, within WEB_AFTER_MAX in all.
 */
export async function webThreadSources(threadsDir: string, hidden: ReadonlySet<string>): Promise<HistorySourceSpec[]> {
  let names: string[]
  try {
    names = await readdir(threadsDir)
  } catch {
    return []
  }
  const threads = [...new Set(names.filter(f => f.endsWith('.jsonl') || f.endsWith('.archive')).map(f => f.replace(/\.(jsonl|archive)$/, '')))]
  const out: HistorySourceSpec[] = []
  for (const thread of threads) {
    if (hidden.has(thread)) continue
    const live = join(threadsDir, `${thread}.jsonl`)
    // The segments with something in them, oldest first (the live file last).
    const segs: { path: string; archive: boolean }[] = []
    for (const path of listSegmentsSync(live)) {
      try { const st = await stat(path); if (st.isFile() && st.size > 0) segs.push({ path, archive: path !== live }) } catch { /* no live file yet */ }
    }
    segs.forEach((seg, i) => {
      const later = segs.slice(i + 1).map(x => x.path)
      out.push(fileSource({
        path: seg.path,
        id: seg.archive ? `web:${thread}:${basename(seg.path, '.jsonl')}` : `web:${thread}`,
        ...(seg.archive ? { bounds: () => archiveBounds(seg.path) } : {}),
        items(line, state) {
          let rec: unknown
          try { rec = JSON.parse(line) } catch { return [] }
          if (webFold(rec, state)) return []
          const it = webLineItem(rec, thread)
          if (!it || it.direction !== 'in') return it ? [it] : []
          const id = (rec as { id: string }).id
          if (state.has(`del ${id}`)) return []
          const edited = state.get(`edit ${id}`)
          return [typeof edited === 'string' ? { ...it, text: capText(edited) } : it]
        },
        async after(fh, end, size, state, budget) {
          // Edits and deletes are appended later than their message: look through what comes after the page's start,
          // and on through the segments after this one.
          let room = WEB_AFTER_MAX
          const stop = Math.min(size, end + room)
          await foldChanges(fh, end, stop, state, budget)
          room -= stop - end
          for (const path of later) {
            if (room <= 0 || budget.left <= 0) break
            let h: FileHandle
            try { h = await open(path, 'r') } catch { continue }
            try {
              const n = Math.min((await h.stat()).size, room)
              await foldChanges(h, 0, n, state, budget)
              room -= n
            } finally { await h.close().catch(() => {}) }
          }
        },
      }))
    })
  }
  return out
}

/** An archive's times from its meta file (nothing read from the archive), else from its own lines. */
async function archiveBounds(path: string): Promise<{ lowerMs: number; upperMs: number }> {
  const meta = readSegmentMeta(path)
  const lowerMs = meta?.firstTs ? Date.parse(meta.firstTs) : NaN
  const upperMs = meta?.lastTs ? Date.parse(meta.lastTs) : NaN
  if (Number.isFinite(lowerMs) && Number.isFinite(upperMs)) return { lowerMs, upperMs: Math.max(lowerMs, upperMs) }
  return fileBounds(path)
}

// ------------------------------------------------------------------ transcripts

export interface TranscriptFolder {
  /** Its folder name under the projects root. */
  name: string
  /** It is not the agent's own path's folder (carried over from another computer, or an older path). */
  carried: boolean
}

/** One plain folder name under the projects root, nothing that walks out of it. */
const SAFE_FOLDER = /^[A-Za-z0-9._-]{1,255}$/

/**
 * The transcript folders that hold an agent's work sessions, under Claude Code's projects root:
 *   - its own: named after its folder's real path, then the path as given (transcript.ts cwdKeys);
 *   - carried over (from another computer, or an older layout): a folder whose name ends in the
 *     escaped agent ID (IDs are unique), or ends exactly in `-bots-<name>` or `-agents-<name>`
 *     (whole segments, so `-bots-helperbot2` is not helperbot's);
 *   - and any the declaration lists in TRANSCRIPT_DIRS (names under the root, `:`-separated).
 */
export async function transcriptFolders(root: string, o: { botDir: string; name: string; id?: string | null; extra?: string }): Promise<TranscriptFolder[]> {
  let names: string[]
  try {
    names = await readdir(root)
  } catch {
    return []
  }
  const present = new Set(names)
  const out: TranscriptFolder[] = []
  const add = (name: string, carried: boolean) => {
    if (!present.has(name) || out.some(f => f.name === name)) return
    out.push({ name, carried })
  }
  for (const k of cwdKeys(o.botDir)) add(k, false)
  const ends: string[] = []
  const id = o.id || basename(o.botDir)
  if (/^(?:agent|bot)_[0-9a-f]{32}$/.test(id)) ends.push(`-${escapeCwd(id)}`)
  const n = escapeCwd(o.name)
  if (n) ends.push(`-bots-${n}`, `-agents-${n}`)
  for (const name of [...names].sort()) {
    if (ends.some(e => name.endsWith(e))) add(name, true)
  }
  for (const raw of (o.extra ?? '').split(':')) {
    const name = raw.trim()
    if (name && SAFE_FOLDER.test(name) && name !== '.' && name !== '..') add(name, true)
  }
  return out
}

export async function transcriptSources(root: string, folders: readonly TranscriptFolder[]): Promise<HistorySourceSpec[]> {
  const out: HistorySourceSpec[] = []
  for (const f of folders) {
    const dir = join(root, f.name)
    let files: string[]
    try {
      files = (await readdir(dir)).filter(x => x.endsWith('.jsonl'))
    } catch {
      continue
    }
    for (const file of files) {
      const path = join(dir, file)
      let st
      try { st = await stat(path) } catch { continue }
      if (!st.isFile() || st.size === 0) continue
      const session = file.slice(0, -'.jsonl'.length)
      const tag = { session, ...(f.carried ? { folder: f.name } : {}) }
      out.push(fileSource({
        path,
        id: `session:${f.name}/${session}`,
        wanted: transcriptLineWanted,
        items: line => transcriptLineItems(line, tag),
      }))
    }
  }
  return out
}

// ------------------------------------------------------------------ one page

/**
 * The least one source is let read when the budget is shared out: enough for a time seek in a very
 * large file, one chunk, and one line at the length limit, so every source it reads gets further back.
 */
export const MIN_SHARE_BYTES = MAX_LINE_BYTES + 2 * 1024 * 1024

/**
 * One page of the timeline from `sources`. A source with nothing older than the cursor is not
 * opened; the rest are read in order of the newest line they can have below the cursor, each with
 * a share of the budget (so one huge file cannot starve the others and stall the paging), and once
 * the page is full a source that can only hold older lines is not opened at all.
 */
export async function gatherHistoryPage(
  sources: readonly HistorySourceSpec[],
  o: { before?: HistoryCursor | null; limit: number; q?: string; budgetBytes?: number; minShareBytes?: number },
): Promise<HistoryPage> {
  const before = o.before ?? null
  const beforeMs = before ? Date.parse(before.ts) : Infinity
  const budget: Budget = { left: o.budgetBytes ?? PAGE_BUDGET_BYTES }
  const minShare = Math.min(o.minShareBytes ?? MIN_SHARE_BYTES, budget.left)
  const q = o.q ?? ''
  const bounded = await Promise.all(sources.map(async s => ({ s, ...(await s.bounds()) })))
  const todo = bounded
    .filter(b => b.lowerMs <= beforeMs) // a source whose first line is after the cursor has nothing for this page
    .map(b => ({ ...b, top: Math.min(b.upperMs, beforeMs) }))
    .sort((a, b) => b.top - a.top)
  const pages: SourcePage[] = []
  const got: number[] = [] // times of what is in hand, to know when the rest cannot reach the page
  for (let i = 0; i < todo.length; i++) {
    const { s, top } = todo[i]!
    if (got.length >= o.limit) {
      got.sort((a, b) => b - a)
      if (top < got[o.limit - 1]!) {
        // It and every source after it are older than the whole page: not opened, but there is more.
        pages.push({ items: [], complete: false, reachedMs: top })
        break
      }
    }
    if (budget.left <= 0) {
      // Not read at all: it holds nothing newer than its newest line.
      pages.push({ items: [], complete: false, reachedMs: top })
      continue
    }
    const share: Budget = { left: Math.min(budget.left, Math.max(minShare, Math.floor(budget.left / (todo.length - i)))) }
    const given = share.left
    const p = await s.read(before, o.limit, q, share)
    budget.left -= given - share.left
    pages.push(p)
    for (const it of p.items) got.push(Date.parse(it.ts))
  }
  return mergeHistoryPage(pages, { before, limit: o.limit })
}

/** Rounds a request may read to fill a page that came back short (see gatherHistoryPage). */
export const FILL_ROUNDS = 3

/**
 * gatherHistoryPage, again from where it stopped while the page is short and there is more: a
 * stretch of a session with no words in it (tool calls only, read to the end of a budget) then
 * costs the person no empty pages. At most FILL_ROUNDS reads.
 */
export async function gatherHistoryFilled(
  sources: readonly HistorySourceSpec[],
  o: { before?: HistoryCursor | null; limit: number; q?: string; budgetBytes?: number; minShareBytes?: number; rounds?: number },
): Promise<HistoryPage> {
  let page = await gatherHistoryPage(sources, o)
  for (let round = 1; round < (o.rounds ?? FILL_ROUNDS) && page.more && !page.partial && page.items.length < o.limit; round++) {
    const next = await gatherHistoryPage(sources, { ...o, before: page.cursor, limit: o.limit - page.items.length })
    page = { items: [...next.items, ...page.items], cursor: next.cursor, more: next.more, partial: next.partial }
  }
  return page
}
