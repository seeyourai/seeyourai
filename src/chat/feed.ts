// The phone's message feed: every new bot→human web-chat message of every bot on this computer,
// for the Android app's notifications (GET /api/notify/feed, notifications/notify-routes.ts).
//
// The "out" lines are written by each bot's own channel server (channels/web/server.ts), a
// separate process, so there is no append call in the daemon to hook. One shared watcher does it
// instead, however many phones listen: an fs.watch on each bot's threads folder, and for each
// thread file the byte offset read up to. A change reads only the bytes appended since (at most
// FEED_READ_MAX), never a whole thread. What it keeps: those offsets, and the last FEED_RING items
// (each one trimmed to FEED_TEXT_CHARS). A slow sweep (sizes only) catches an event fs.watch lost.
// It starts with the first reader and stops FEED_IDLE_STOP_MS after the last one.
//
// A cursor is `<epoch>.<seq>`: the epoch is new each time this process starts, so a cursor from
// before a restart is recognised as stale. Such a reader (or one with no cursor) may pass `since`,
// the time of the newest message it already has; it gets what is newer from the end of each
// thread changed since then (FEED_BACKFILL_BYTES of each, at most FEED_BACKFILL_ITEMS), so a
// daemon restart or update loses nothing. With neither, it gets no history, only a cursor.
//
// ADDRESSED TO THE PERSON, nothing else: every notification (the Android app's and web push,
// notifications/push.ts) comes from this feed, so the rule lives here. An item is a bot's own message to
// the person in one of their chat threads: a line the bot posted with its `reply` tool (proactive or
// an answer, whatever woke the bot, a schedule included), or its words the harness posted for it
// (`fallback_for`, chat/reply-fallback.ts). What never is:
//   - the person's own lines ("in"), reactions and any other line with a `kind`;
//   - the harness's own notices in a thread, not the bot talking: `undelivered` (channels/web/server.ts),
//     `unmatched` and `unsure` (reply-fallback.ts postNotice);
//   - a line the harness wrote about a clone's start or end (`system`, instances/instances.ts);
//   - an empty line, and the threads that are not a person's (FEED_SKIP_THREADS: `app`, the app talk
//     API's thread, whose users are an application's, not this dashboard's);
//   - by construction, everything that is not a web chat thread: a schedule's injection and its run
//     record (the tick log), mail between bots, Telegram, status lines. The feed reads thread files only.
//
// The owner's per-bot setting (notifications/settings.ts: on / urgent only / off) is applied when a
// page is answered, for every reader; the cursor still moves past what it hides.
//
// READ ELSEWHERE. A reader that says whose it is (`reader`) also gets `reads`: how far that person has read their chats
// (notifications/read-marks.ts), what moved since its cursor, which then ends in the marks' revision
// (`<epoch>.<seq>.<rev>`). A message that person has already read is left out of its items. A mark answers a held read at
// once only when it newly covers a message; any other goes with the next answer. After a stale cursor it gets every mark.
//
// Everything outside the process is a parameter (the bot list, fs.watch, the timers, the clock),
// so a test drives it without sleeping.

import { closeSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { displayNameOf, labelOf } from '../agents/view.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { readTail } from '../lib/core/transcript.ts'
import { watchOffThread } from '../lib/core/off-thread-watch.ts'
import { splitMarkers, stripMarkers } from './markers.ts'
import { APP_THREAD, chatDir, HIDDEN_THREADS, threadsDir } from './store.ts'
import { archiveFilesSync } from '../lib/core/segments.ts'
import {
  agentRelays, createPermissionWatch, noticeHref, PERMISSIONS_FILE, type PermissionEvent, type PermissionEventKind, type PermissionWatch, shortPreview, terminalText,
} from '../permissions/index.ts'
import { cloneHref, cloneTitle } from '../instances/view.ts'
import { INSTANCE_ID_RE } from '../instances/index.ts'
import { resolveBotRef, declaredBot } from '../agents/index.ts'
import { plainWords } from '../lib/core/plain-words.ts'
import { authDir, loadAuth, signInMode } from '../access/index.ts'
import { capturePane } from '../lib/system/tmux.ts'
import { passesMode, priorityOf, readNotifyModes, type MessagePriority, type NotifyMode, type ReadMark, type ReadMarks, markCovers, readMarksOf } from '../notifications/index.ts'

/** What a phone shows for one message. */
export interface FeedItem {
  seq: number
  bot: string
  /** The name to show: its display name (BOT_DISPLAY_NAME), else its ID (`bot`). */
  botLabel: string
  thread: string
  id: string
  ts: string
  /** The words as plain text (no Markdown), attachment lines taken out, cut to FEED_TEXT_CHARS. May be '' (a picture alone). */
  text: string
  /** The first attachment's kind, when the message carries one. */
  attachment?: 'image' | 'file' | 'audio' | 'video'
  /** What the bot marked it: `low` (silent) or `urgent`. Absent = normal; a reader that does not know it shows it as normal. */
  priority?: MessagePriority
  /** Not a message: a notice that an agent asks for something (see permissions/watch.ts), or that it no longer does.
   *  Only a reader that asks for them (`kinds`) gets these; the others never see them. */
  kind?: PermissionEventKind
  /** Which prompt: the id its notification is replaced or removed by. */
  pid?: string
  /** The tool asked for (kind `permission`). */
  tool?: string
  /** A clone's title, when the message is from a clone's chat: a notification names it beside the agent. */
  threadLabel?: string
  /** Where tapping it goes (a path on this dashboard). Absent: the agent's own chat. */
  href?: string
}

export interface FeedPage {
  /** Pass back as `cursor` for what comes next. */
  cursor: string
  items: FeedItem[]
  /** Some items between the cursor and these were dropped (the reader was away too long). */
  gap?: boolean
  /** The cursor was stale or absent: `items` are a backfill from `since` (maybe none). */
  reset?: boolean
  /** Only for a `reader`, when there are any: the chats that person has read, up to which message. */
  reads?: ReadMark[]
}

export const FEED_RING = 200
export const FEED_TEXT_CHARS = 300
/** The most a change reads of one file; more than this at once and only its end is read. */
export const FEED_READ_MAX = 256 * 1024
export const FEED_BACKFILL_BYTES = 16 * 1024
export const FEED_BACKFILL_ITEMS = 20
/** Longest a read is held. The app asks for a little less, and its own timeout is a little more. */
export const FEED_MAX_WAIT_MS = 240_000
export const FEED_SWEEP_MS = 30_000
/** While a read is held, how often the files are looked at anyway: an event the system never
 *  delivered (one for a write just after the watcher was set up is) must not cost the reader the
 *  whole slow sweep. Sizes only; the first look is cheap. */
export const FEED_HELD_SCAN_MS = 2_000
export const FEED_RESCAN_MS = 60_000
export const FEED_IDLE_STOP_MS = 10 * 60_000
/** Threads whose "out" lines are not for this dashboard's person. */
export const FEED_SKIP_THREADS: ReadonlySet<string> = new Set([APP_THREAD, ...HIDDEN_THREADS])

export interface WatchHandle { close(): void }

export interface ChatFeedDeps {
  /** This computer's bots (names). */
  bots: () => Promise<string[]>
  /** Where a bot's thread files are (chat/store.ts threadsDir). */
  dirOf: (bot: string) => string
  /** Watch a folder; `onChange` gets the file's name, or null when the system does not say. null = cannot. */
  watch?: (dir: string, onChange: (name: string | null) => void) => WatchHandle | null
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (h: unknown) => void
  epoch?: string
  sweepMs?: number
  heldScanMs?: number
  rescanMs?: number
  idleStopMs?: number
  log?: (line: string) => void
  /** How a bot's messages are let through (notifications/settings.ts); asked for each page. Absent: all on. */
  modes?: () => Record<string, NotifyMode>
  /** The name a bot is shown by (its display name, else its ID); asked for each page, so a rename shows at once. Absent: the ID. */
  labelOf?: (bot: string) => string
  /** A clone's title, by its agent and its chat's thread; asked for each page. Absent or undefined: not named. */
  threadLabelOf?: (bot: string, thread: string) => string | undefined
  /** Where a bot's prompt log is (its web channel folder): watched, so a new prompt reaches the feed at once, not at the next sweep. Absent: the sweep and held reads only. */
  permDirOf?: (bot: string) => string
  /** Prompts that wait for the person (permissions/watch.ts), looked at with each scan. Absent: none. */
  permissions?: PermissionWatch
  /** How far each person has read. Absent: `reader` changes nothing. */
  reads?: ReadMarks
}

export interface ChatFeed {
  /** What is new after `cursor`; held up to `waitMs` when there is nothing yet. `kinds`: also the notices that an agent
   *  asks for something (only for a reader that may answer it: the caller decides). `reader`: whose device it is
   *  (notifications/read-marks.ts), to be told what that person reads elsewhere. */
  read(q: { cursor?: string | null; since?: string | null; waitMs?: number; signal?: AbortSignal; kinds?: boolean; reader?: string }): Promise<FeedPage>
  /** Look at every bot's threads now (what the watcher and the sweep do). */
  scan(): Promise<void>
  /** How much it holds: for the memory test and a curious operator. */
  stats(): { running: boolean; bots: number; files: number; items: number; waiting: number }
  stop(): void
}

// On a thread of its own: one fs.watch call can wait seconds for fseventsd (lib/core/off-thread-watch.ts).
// The periodic sweep covers a folder that could not be watched.
const realWatch: NonNullable<ChatFeedDeps['watch']> = (dir, onChange) => watchOffThread(dir, onChange)

const unref = (t: unknown) => (t as { unref?: () => void } | null)?.unref?.()

/** A line the harness wrote into a thread about a message (no answer yet, could not match one), not the bot talking. */
export const isHarnessNotice = (r: { undelivered?: unknown; unmatched?: unknown; unsure?: unknown }): boolean =>
  !!r.undelivered || r.unmatched != null || r.unsure != null

/** One "out" line as a feed item (without its seq), or null when it is not a message for the phone. */
export function feedItemOf(bot: string, thread: string, rec: unknown): Omit<FeedItem, 'seq'> | null {
  if (FEED_SKIP_THREADS.has(thread)) return null
  const r = rec as { direction?: unknown; kind?: unknown; text?: unknown; id?: unknown; ts?: unknown; undelivered?: unknown; unmatched?: unknown; unsure?: unknown; priority?: unknown; system?: unknown } | null
  if (!r || typeof r !== 'object' || r.kind !== undefined || r.direction !== 'out') return null
  if (typeof r.text !== 'string' || !r.text.trim() || typeof r.id !== 'string' || !r.id) return null
  if (isHarnessNotice(r) || r.system === true) return null
  const first = splitMarkers(bot, r.text).find(p => p.kind !== 'text')
  let words = plainWords(stripMarkers(r.text)).replace(/\n{3,}/g, '\n\n').trim()
  if (words.length > FEED_TEXT_CHARS) words = `${words.slice(0, FEED_TEXT_CHARS - 1)}…`
  return {
    bot, botLabel: bot, thread, id: r.id, ts: typeof r.ts === 'string' ? r.ts : '', text: words,
    // A clone has a chat of its own: a tap opens that one, not its agent's.
    ...(INSTANCE_ID_RE.test(thread) ? { href: cloneHref(bot, thread) } : {}),
    ...(first ? { attachment: first.kind as FeedItem['attachment'] } : {}),
    ...(priorityOf(r.priority) ? { priority: priorityOf(r.priority) } : {}),
  }
}

/** A notice for an event of the permission watch. The words are short on purpose: see permissions/notice.ts. */
export function feedItemOfEvent(e: PermissionEvent): Omit<FeedItem, 'seq'> {
  const base = { bot: e.bot, botLabel: e.bot, thread: 'voice', id: `${e.kind}:${e.pid}`, ts: e.at, priority: 'urgent' as const, kind: e.kind, pid: e.pid, href: noticeHref(e.kind, e.bot) }
  if (e.kind === 'permission') return { ...base, text: shortPreview(e.inputPreview), tool: e.tool }
  if (e.kind === 'terminal') return { ...base, text: terminalText('', e.summary).body }
  return { ...base, text: '' }
}

/** `<epoch>.<seq>` → its parts, or null. */
export function parseCursor(c: string | null | undefined): { epoch: string; seq: number } | null {
  const m = /^([A-Za-z0-9]{1,32})\.(\d{1,15})$/.exec(String(c ?? ''))
  return m ? { epoch: m[1]!, seq: Number(m[2]) } : null
}

/** A cursor with the marks' revision at its end, taken apart; without one, every mark is still to come (-1). */
export function splitCursor(c: string | null | undefined): { base: string; rev: number } {
  const m = /^([^.]*\.\d{1,15})\.(\d{1,15})$/.exec(String(c ?? ''))
  return m ? { base: m[1]!, rev: Number(m[2]) } : { base: String(c ?? ''), rev: -1 }
}

/** The lines of a JSONL chunk that are whole, parsed (a broken line is skipped). */
function parseLines(text: string): unknown[] {
  const out: unknown[] = []
  for (const l of text.split('\n')) {
    if (!l.trim()) continue
    try { out.push(JSON.parse(l)) } catch { /* partial or corrupt */ }
  }
  return out
}

const threadOf = (file: string) => file.slice(0, -'.jsonl'.length)

export function createChatFeed(d: ChatFeedDeps): ChatFeed {
  const watch = d.watch ?? realWatch
  const setTimer = d.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); unref(t); return t })
  const clearTimer = d.clearTimer ?? (h => clearTimeout(h as ReturnType<typeof setTimeout>))
  const epoch = d.epoch ?? randomBytes(6).toString('hex')
  const log = d.log ?? (() => {})

  interface Bot { name: string; dir: string; handle: WatchHandle | null; permHandle?: WatchHandle | null; offsets: Map<string, number>; inos: Map<string, number> }
  const bots = new Map<string, Bot>()
  const ring: FeedItem[] = []
  /** When each item of the ring got here, by its seq (the marks' clock). */
  const heard = new Map<number, number>()
  let seq = 0
  let running = false
  let starting: Promise<void> | null = null
  let sweepTimer: unknown
  let rescanTimer: unknown
  let idleTimer: unknown
  let readers = 0
  const waiters = new Set<() => void>()

  const listFiles = (dir: string): string[] => {
    try { return readdirSync(dir).filter(f => f.endsWith('.jsonl') && !f.startsWith('.')) } catch { return [] }
  }
  const sizeOf = (p: string): number | null => { try { return statSync(p).size } catch { return null } }
  const inoOf = (p: string): number | null => { try { return statSync(p).ino } catch { return null } }

  function push(item: Omit<FeedItem, 'seq'>): void {
    ring.push({ ...item, seq: ++seq })
    if (d.reads) heard.set(seq, d.reads.now())
    if (ring.length > FEED_RING) for (const gone of ring.splice(0, ring.length - FEED_RING)) heard.delete(gone.seq)
  }

  /** Per person: the last mark that may take a notification away. Only that one is worth waking a phone for; a mark on the person's own line is not. */
  const telling = new Map<string, number>()
  /** The marks' revision when the feed last began to watch: what was said before it, the ring does not know. */
  let watchedFrom = Infinity
  d.reads?.onMove(m => {
    const mayShow = !running || !m.was || m.wasRev <= watchedFrom
    if (!mayShow && !ring.some(i => !i.kind && i.bot === m.mark.bot && markCovers(m.mark, i) && !markCovers(m.was, i))) return
    telling.set(m.reader, m.rev)
    wake()
  })

  /** Read what was appended to one thread file since its offset. */
  function readFile(b: Bot, file: string): boolean {
    const path = join(b.dir, file)
    const st = (() => { try { const x = statSync(path); return { size: x.size, ino: x.ino } } catch { return null } })()
    // The newest archive, when it is the old live file renamed (same inode): the file rolled.
    const was = b.inos.get(file)
    const rolledTo = (): string | null => {
      if (was === undefined || !b.offsets.has(file)) return null
      const newest = archiveFilesSync(path).at(-1)
      return newest && inoOf(newest) === was ? newest : null
    }
    if (st === null) {
      // Between the rename and the next append there is no live file: keep the offset, so the unread rest of the old file is read from its archive once the new file appears.
      if (rolledTo()) return false
      b.offsets.delete(file); b.inos.delete(file); return false
    }
    let added = false
    // A new inode that is the old file's archive: the rest of what the old file held after our offset is there, and the new file is read from 0. Any other replaced file is handled by size, as before.
    if (was !== undefined && was !== st.ino) {
      const newest = rolledTo()
      if (newest) {
        added = readRange(b, file, newest, b.offsets.get(file)!, sizeOf(newest) ?? 0, false, was).added
        b.offsets.set(file, 0)
      }
    }
    b.inos.set(file, st.ino)
    const from = b.offsets.get(file) ?? 0 // a file new since the baseline is read from its start
    if (st.size < from) { b.offsets.set(file, st.size); return added } // shrank or replaced: start again at its end
    if (st.size === from) return added
    // Read from the file that was stat'ed: a roll between the stat and the open would hand over the new file's bytes.
    const r = readRange(b, file, path, from, st.size, true, st.ino)
    if (r.next !== null) b.offsets.set(file, r.next)
    return r.added || added
  }

  /**
   * Feed the whole lines of path[from, size) (at most FEED_READ_MAX of them, the newest) to the ring.
   * `next` is the offset after the last whole line (null when nothing could be read); `added`
   * says whether any item was pushed. `keepPartial`: set the offset when only a partial line was in reach.
   */
  function readRange(b: Bot, file: string, path: string, from: number, size: number, keepPartial: boolean, ino?: number): { next: number | null; added: boolean } {
    const none = { next: null, added: false }
    if (size <= from) return none
    let start = from
    let skipFirst = false
    if (size - from > FEED_READ_MAX) { start = size - FEED_READ_MAX; skipFirst = true }
    let buf = Buffer.alloc(size - start)
    let fd: number
    try { fd = openSync(path, 'r') } catch { return none }
    try {
      // Not the file that was stat'ed (it rolled meanwhile): nothing now; the next look sees the roll.
      if (ino !== undefined && fstatSync(fd).ino !== ino) return none
      buf = buf.subarray(0, readSync(fd, buf, 0, buf.length, start))
    } catch { return none } finally { closeSync(fd) }
    // Only whole lines: a line still being written is read next time, from its start.
    const lastNl = buf.lastIndexOf(0x0a)
    if (lastNl < 0) { if (skipFirst && keepPartial) b.offsets.set(file, size); return none }
    let text = buf.subarray(0, lastNl + 1).toString('utf8')
    if (skipFirst) text = text.slice(text.indexOf('\n') + 1)
    let added = false
    for (const rec of parseLines(text)) {
      const item = feedItemOf(b.name, threadOf(file), rec)
      if (item) { push(item); added = true }
    }
    return { next: start + lastNl + 1, added }
  }

  function wake(): void {
    const w = [...waiters]
    waiters.clear()
    for (const f of w) f()
  }

  function scanBot(b: Bot, only?: string | null): void {
    let added = false
    const files = only && only.endsWith('.jsonl') ? [only] : listFiles(b.dir)
    for (const f of files) if (readFile(b, f)) added = true
    if (added) wake()
  }

  /** The bot list again: new bots are watched with their files' present ends as the baseline. */
  async function rescan(): Promise<void> {
    const names = await d.bots().catch(e => { log(`chat feed: agent list: ${e instanceof Error ? e.message : String(e)}`); return null })
    if (!names || !running) return
    const want = new Set(names)
    for (const [name, b] of bots) if (!want.has(name)) { b.handle?.close(); b.permHandle?.close(); bots.delete(name) }
    for (const name of names) {
      const dir = d.dirOf(name)
      const known = bots.get(name)
      if (known && known.dir === dir) {
        if (!known.handle) known.handle = watch(dir, n => onEvent(known, n))
        watchPerm(known)
        continue
      }
      known?.handle?.close()
      known?.permHandle?.close()
      const b: Bot = { name, dir, handle: null, offsets: new Map(), inos: new Map() }
      for (const f of listFiles(dir)) { b.offsets.set(f, sizeOf(join(dir, f)) ?? 0); const i = inoOf(join(dir, f)); if (i !== null) b.inos.set(f, i) }
      b.handle = watch(dir, n => onEvent(b, n))
      watchPerm(b)
      bots.set(name, b)
    }
  }

  function onEvent(b: Bot, name: string | null): void {
    if (!running || bots.get(b.name) !== b) return
    try { scanBot(b, name) } catch (e) { log(`chat feed: ${b.name}: ${e instanceof Error ? e.message : String(e)}`) }
  }

  /** The prompt log's folder, watched: a change there looks at the prompts at once. */
  function watchPerm(b: Bot): void {
    if (!d.permDirOf || !d.permissions || b.permHandle) return
    b.permHandle = watch(d.permDirOf(b.name), name => {
      if (running && bots.get(b.name) === b && (name === null || name === PERMISSIONS_FILE)) void pollPermissions()
    })
  }

  /** What the prompts' watch has to say, into the feed. One look at a time. */
  let looking: Promise<void> | null = null
  let again = false
  async function pollPermissions(): Promise<void> {
    if (!d.permissions || !running) return
    if (looking) { again = true; return looking }
    looking = (async () => {
      do {
        again = false
        try {
          const events = await d.permissions!.poll([...bots.keys()])
          for (const e of events) push(feedItemOfEvent(e))
          if (events.length) wake()
        } catch (e) { log(`chat feed: permissions: ${e instanceof Error ? e.message : String(e)}`) }
      } while (again && running)
    })().finally(() => { looking = null })
    return looking
  }

  async function scan(): Promise<void> {
    for (const b of bots.values()) {
      // A folder that did not exist at the last look (a bot's first chat) is watched once it does.
      if (!b.handle) b.handle = watch(b.dir, n => onEvent(b, n))
      watchPerm(b)
      scanBot(b)
    }
    await pollPermissions()
  }

  function ensureStarted(): Promise<void> {
    if (running) return starting ?? Promise.resolve()
    running = true
    watchedFrom = d.reads?.rev() ?? Infinity
    const armSweep = () => { if (running) sweepTimer = setTimer(() => { void scan().finally(armSweep) }, d.sweepMs ?? FEED_SWEEP_MS) }
    const armRescan = () => { if (running) rescanTimer = setTimer(() => { void rescan().finally(armRescan) }, d.rescanMs ?? FEED_RESCAN_MS) }
    starting = rescan().then(pollPermissions).finally(() => { starting = null; armSweep(); armRescan() })
    return starting
  }

  function stop(): void {
    running = false
    for (const b of bots.values()) { b.handle?.close(); b.permHandle?.close() }
    bots.clear()
    for (const t of [sweepTimer, rescanTimer, idleTimer]) if (t !== undefined) clearTimer(t)
    sweepTimer = rescanTimer = idleTimer = undefined
    wake()
  }

  function readerIn(): void {
    readers++
    if (idleTimer !== undefined) { clearTimer(idleTimer); idleTimer = undefined }
  }
  function readerOut(): void {
    readers--
    if (readers > 0 || !running) return
    idleTimer = setTimer(() => { idleTimer = undefined; if (readers === 0) stop() }, d.idleStopMs ?? FEED_IDLE_STOP_MS)
  }

  const cursorNow = () => `${epoch}.${seq}`

  /** What the owner's per-bot settings let through (read again for each page, so a change is at once). */
  const allowed = (items: FeedItem[], kinds = false, reader?: string): FeedItem[] => {
    const modes = d.modes?.() ?? {}
    // Notices of an agent asking for something go only to a reader that asked for them (and may answer).
    const kept = items.filter(i => (kinds || !i.kind) && passesMode(modes[i.bot] ?? 'on', i.priority) && !(reader && !i.kind && i.seq > 0 && d.reads?.covers(reader, i, heard.get(i.seq))))
    if (!d.labelOf) return kept
    const names = new Map<string, string>()
    const nameOf = (bot: string) => { let n = names.get(bot); if (n === undefined) { n = d.labelOf!(bot) || bot; names.set(bot, n) } return n }
    return kept.map(i => {
      const threadLabel = !i.kind && INSTANCE_ID_RE.test(i.thread) ? d.threadLabelOf?.(i.bot, i.thread) : undefined
      return { ...i, botLabel: nameOf(i.bot), ...(threadLabel ? { threadLabel } : {}) }
    })
  }

  /** Messages newer than `since` from the end of every thread changed since then; without what `reader` has read, told by the order of the lines. */
  function backfill(since: string, reader?: string): FeedItem[] {
    const sinceMs = Date.parse(since)
    if (!Number.isFinite(sinceMs)) return []
    const found: Omit<FeedItem, 'seq'>[] = []
    for (const b of bots.values()) {
      for (const f of listFiles(b.dir)) {
        if (FEED_SKIP_THREADS.has(threadOf(f))) continue
        let mtime = 0
        try { mtime = statSync(join(b.dir, f)).mtimeMs } catch { continue }
        if (mtime < sinceMs) continue
        // The live file, and when all of it fits (a thread that just rolled) the newest archive's end too.
        const live = join(b.dir, f)
        for (const path of [live, ...(archiveFilesSync(live).slice(-1))]) {
          const t = readTail(path, FEED_BACKFILL_BYTES)
          if (!t) continue
          const lines = t.text.split('\n')
          if (t.truncated) lines.shift()
          const recs = parseLines(lines.join('\n'))
          const mark = reader ? d.reads?.of(reader, b.name, threadOf(f)) : undefined
          const readTo = mark ? recs.findIndex(x => (x as { id?: unknown } | null)?.id === mark.id && (x as { kind?: unknown }).kind === undefined) : -1
          for (const rec of recs.slice(readTo + 1)) {
            const item = feedItemOf(b.name, threadOf(f), rec)
            if (item && Date.parse(item.ts) > sinceMs) found.push(item)
          }
          if (t.truncated || readTo >= 0) break
        }
      }
    }
    found.sort((a, z) => a.ts.localeCompare(z.ts))
    // seq 0: not in the ring; the reader's next cursor is the ring's present end.
    return found.slice(-FEED_BACKFILL_ITEMS).map(x => ({ ...x, seq: 0 }))
  }

  return {
    async read(q) {
      readerIn()
      try {
        await ensureStarted()
        const marks = q.reader ? d.reads : undefined
        const reader = marks ? q.reader! : ''
        const at = marks ? splitCursor(q.cursor) : { base: q.cursor, rev: 0 }
        /** The page with what was read since `from`, taken at one moment with its items. */
        const page = (p: FeedPage, from: number): FeedPage => {
          if (!marks) return p
          const reads = marks.since(reader, from)
          return { ...p, cursor: `${p.cursor}.${marks.rev()}`, ...(reads.length ? { reads } : {}) }
        }
        const c = parseCursor(at.base)
        if (!c || c.epoch !== epoch || c.seq > seq) {
          return page({ cursor: cursorNow(), items: q.since ? allowed(backfill(q.since, reader), q.kinds) : [], reset: true }, -1)
        }
        const after = () => ring.filter(i => i.seq > c.seq)
        const gap = () => c.seq < seq && (ring[0]?.seq ?? seq + 1) > c.seq + 1
        const readElsewhere = () => !!marks && (at.rev < 0 || (telling.get(reader) ?? 0) > at.rev)
        let shown = allowed(after(), q.kinds, reader)
        const waitMs = Math.min(FEED_MAX_WAIT_MS, Math.max(0, Math.floor(q.waitMs ?? 0)))
        if (!shown.length && !readElsewhere() && waitMs > 0 && running && !q.signal?.aborted) {
          await new Promise<void>(resolve => {
            let timer: unknown
            let looking: unknown
            let finished = false
            const finish = () => {
              if (finished) return
              finished = true
              waiters.delete(woken)
              if (timer !== undefined) clearTimer(timer)
              if (looking !== undefined) clearTimer(looking)
              looking = undefined
              q.signal?.removeEventListener('abort', finish)
              resolve()
            }
            // Something new: answer only if this reader would see it. A muted bot's line, or a notice this reader
            // did not ask for, keeps the read held until its deadline: on a phone every early empty answer is
            // another request, and a radio woken for nothing.
            function woken(): void {
              if (finished) return
              if (!running || allowed(after(), q.kinds, reader).length || readElsewhere()) finish()
              else waiters.add(woken)
            }
            waiters.add(woken)
            timer = setTimer(finish, waitMs)
            const look = () => {
              if (finished) return
              void scan() // wakes this read (and the others) when it finds a message
              if (!finished) looking = setTimer(look, d.heldScanMs ?? FEED_HELD_SCAN_MS)
            }
            looking = setTimer(look, d.heldScanMs ?? FEED_HELD_SCAN_MS)
            q.signal?.addEventListener('abort', finish)
          })
          shown = allowed(after(), q.kinds, reader)
        }
        return page({ cursor: cursorNow(), items: shown, ...(gap() ? { gap: true } : {}) }, at.rev)
      } finally {
        readerOut()
      }
    },
    scan: async () => { await ensureStarted(); await scan() },
    stats: () => ({ running, bots: bots.size, files: [...bots.values()].reduce((n, b) => n + b.offsets.size, 0), items: ring.length, waiting: waiters.size }),
    stop,
  }
}

/** The daemon's feed: this computer's bots, their thread folders as chat/store.ts places them. */
export function chatFeedFor(o: { home: string; bots: () => Promise<string[]> }, extra: Partial<ChatFeedDeps> = {}): ChatFeed {
  return createChatFeed({
    bots: o.bots, dirOf: bot => threadsDir(o.home, bot), permDirOf: bot => chatDir(o.home, bot), modes: () => readNotifyModes(o.home), labelOf: bot => declaredLabel(o.home, bot), threadLabelOf: (bot, thread) => cloneLabel(o.home, bot, thread),
    reads: readMarksOf(o.home),
    permissions: createPermissionWatch({
      home: o.home,
      botDir: async bot => (await resolveBotRef(bot, { seeyouraiHome: o.home, includeDeclared: true }))?.dir ?? null,
      canAnswer: async () => signInMode(await loadAuth(authDir(o.home))) === 'on',
      relays: bot => agentRelays(o.home, bot),
      pane: async bot => { const b = await declaredBot(o.home, bot); return b ? capturePane(b.session, { escapes: true }) : null },
    }),
    ...extra,
  })
}

/** A clone's title from its record, when it is this agent's; undefined when there is none to read. */
export function cloneLabel(home: string, bot: string, id: string): string | undefined {
  if (!INSTANCE_ID_RE.test(id)) return undefined
  try {
    const i = JSON.parse(readFileSync(join(home, 'instances', `${id}.json`), 'utf8')) as { agent?: unknown; title?: unknown; task?: unknown }
    if (i.agent !== bot) return undefined
    return cloneTitle({ ...(typeof i.title === 'string' ? { title: i.title } : {}), task: typeof i.task === 'string' ? i.task : '' }) || undefined
  } catch {
    return undefined
  }
}

/** A bot's display name from its declaration, else its ID. One small read; a missing or unreadable file is the ID. */
export function declaredLabel(home: string, bot: string, botsDir: string = botsDirOf(home)): string {
  try {
    return labelOf(bot, displayNameOf(parseEnvFile(readFileSync(botEnvPath(botsDir, bot), 'utf8'))))
  } catch {
    return bot
  }
}
