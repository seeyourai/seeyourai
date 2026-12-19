// Shared core for the dashboard's web Talk tab and channels/web/server.ts.
// Each thread is one append-only JSONL: $SEEYOURAI_HOME/channels/<bot>/web/threads/<threadId>.jsonl,
// or <BOT_DIR>/history/web/<threadId>.jsonl for a bot that keeps its history in its repo
// (HISTORY_TO_REPO=on, docs/SYNC.md). threadsDir() is the one place that decides which.
// Lines are { direction: "in" | "out", text, ts, id } or reaction lines
// ({ kind: "reaction", target, emoji, by, ts }) folded in on read (lib/channels/chat-reactions.ts).
// A thread may also have finished months behind it, <threadId>.archive/*.jsonl in name order (lib/core/segments.ts):
// its history is the archives then the live file. appendThreadLine rolls the live file into one on the first append
// of a new month, when rolling is on (lib/channels/thread-roll.ts, ROLL_THREADS); every writer holds the threads lock.
// channels/web/server.ts is a separate process that re-implements this layout (channels/web/inbound.ts reads archives too); keep the two in sync.

import { appendFile, lstat, mkdir, open, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { constants, readFileSync, statSync } from 'node:fs'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { cleanAttachmentId, sanitizeId } from '../lib/channels/thread-id.ts'
import {
  foldThread, hasReaction, isMessageId, isMessageLine, isReactionEmoji, reactionLine,
  type ReactionBy, type ReactionSummary,
} from '../lib/channels/chat-reactions.ts'
import { deleteLine, editLine, isDeleteLine, isEditLine } from '../lib/channels/chat-edits.ts'
import { sleep as realSleep } from '../lib/system/proc.ts'
import { readTail } from '../lib/claude/transcript.ts'
import { spokenText } from '../lib/talk/talk-journal.ts'
import { parseSurface, type Surface } from '../lib/channels/surface.ts'
import { parseSender, type Sender } from '../lib/channels/sender.ts'
import { readAuto, type AutoKind } from '../lib/channels/auto-text.ts'
import { readSource, type MessageSource } from '../lib/channels/message-source.ts'
import { PAGE_DEFAULT, PAGE_MAX } from '../lib/channels/chat-page.ts'
import { validReplyTo } from '../lib/channels/chat-reply.ts'
import { answerText, cardState, parseDecision } from '../lib/channels/chat-decision.ts'
import { markerLine } from '../lib/channels/chat-markers.ts'
import { HTML_ATTACHMENT_HEADERS, isHtmlAttachment } from '../lib/channels/html-attachment.ts'
import { matchIndex, normalizeQuery, SEARCH_LIMIT, snippetOf, type SearchHit, type SearchResult } from '../lib/channels/chat-search.ts'
import { applyReceipts, foldReceiptLines, RECEIPTS_FILE, type ChatReceipt, type ReceiptStore } from '../lib/channels/chat-receipts.ts'
import { threadReader, type ThreadReader } from '../lib/channels/thread-read.ts'
import { listSegmentsSync, archiveDirOf } from '../lib/core/segments.ts'
import { appendWhole, History, historyRoot, readWebStore, secretsFor } from '../lib/bot/history.ts'
import { appendThreadChunk, threadsLockPath, titleOfText, type RollOpts } from '../lib/channels/thread-roll.ts'

export interface ChatMessage {
  direction: 'in' | 'out'
  text: string
  ts: string
  id: string
  /** The other seeyourai host it came through, when the gate knows (sign-in on). Absent = this machine's own pages. */
  from_host?: string
  /** Which surface of the web channel typed it (lib/channels/surface.ts); a hint. Absent = unknown. */
  surface?: Surface
  /** Who sent it, worked out by the server from the request (lib/channels/sender.ts); never from the message. Absent = not known. */
  device?: string
  via?: string
  auth?: Sender['auth']
  /** The approved device's id (lib/access/devices.ts), "dev_…" or "dev_…@<computer>" when relayed. Absent = not an approved device. */
  device_id?: string
  /** The person it is from ("per_…", lib/access/people), their display name and role: from the session's person record, never the page. Absent = no person known. */
  person_id?: string
  person?: string
  role?: 'owner' | 'member'
  trust?: 'talk' | 'full'
  /** A member's agents (names), from the person record on the server. */
  agents?: string[]
  /** Where an outside app SAYS it was written (lib/channels/message-source.ts): claimed by the poster, never checked, never an access fact. */
  source?: MessageSource
  /** Set by the server on an "in" line whose text a program made, not the person (lib/channels/auto-text.ts): a canvas tap, a page note, a /learn, a fixed button message. Absent = typed or spoken. */
  auto?: AutoKind
  /** Ids of the messages this "out" line answers because the bot never called `reply` (reply-fallback.ts). */
  fallback_for?: string[]
  /** Folded from the thread's reaction lines; absent when there are none. */
  reactions?: ReactionSummary[]
  /** The id of the message this one answers (lib/channels/chat-reply.ts). Absent = not a reply. */
  replyTo?: string
  /** Has the bot got it (lib/channels/chat-receipts.ts): on a message of the person's. Absent = this computer does not know. */
  receipt?: ChatReceipt
  /** Set on the harness's own "has not received this yet" notice, which is not the bot answering. */
  undelivered?: string
  /** A decision card the bot asked with its `ask` tool (lib/channels/chat-decision.ts): on an "out" line. */
  decision?: unknown
  /** The person's tap on a decision card: the choice's index, on an "in" line that replies to the card. */
  choice?: number
  /** A Host's proposed settings change (commands/maintainer-proposals.ts), on its card. Written by the dashboard only. */
  maintainerProposal?: string
  /** Timestamp of the latest edit, when the person edited their message. Absent = never edited. */
  edited?: string
  /** A clone's thread only (lib/jobs/clone-chat.ts): a side message between the clone and its original, not a bubble. Absent = a normal message. */
  side?: 'to-original' | 'from-original' | 'note'
  /** On a 'to-original' side message: the clone asked a question and is blocked until it is answered. */
  ask?: true
}
export interface ThreadInfo {
  id: string
  title: string
  lastTs: string | null
  count: number
}

export function defaultHome(home?: string): string {
  return home ?? defaultHarnessHome()
}
export function chatDir(home: string, bot: string): string {
  return join(home, 'channels', bot, 'web')
}
export function threadsDir(home: string, bot: string): string {
  const repo = readWebStore(chatDir(home, bot))
  return repo ? join(historyRoot(repo), 'web') : join(chatDir(home, bot), 'threads')
}

/** The history writer when this bot's threads live in its repo; null when they do not. */
export function threadHistory(home: string, bot: string): History | null {
  const botDir = readWebStore(chatDir(home, bot))
  return botDir ? new History({ botDir, known: () => secretsFor(home, bot) }) : null
}

/**
 * Append one line to a thread. In the repo (history on) it is scanned for secrets, the files it
 * names are kept in history/attachments, and it is written under the repo's autosync lock.
 * Returns the line as written.
 */
export async function appendThreadLine<T extends object>(home: string, bot: string, threadId: string, rec: T, roll: RollOpts = {}): Promise<T> {
  const h = threadHistory(home, bot)
  const file = threadPath(home, bot, threadId)
  // Every writer holds the threads lock (lib/channels/thread-roll.ts); the first append of a month may roll the live file into its archive first.
  const opts = { ...roll, lockPath: threadsLockPath(chatDir(home, bot)), log: roll.log ?? ((s: string) => process.stderr.write(`${s}\n`)) }
  if (!h) {
    await mkdir(threadsDir(home, bot), { recursive: true })
    await appendThreadChunk(file, () => appendWhole(file, `${JSON.stringify(rec)}\n`), opts)
    return rec
  }
  return h.locked(async () => {
    const line = h.webLine(rec)
    await appendThreadChunk(file, () => appendWhole(file, `${JSON.stringify(line)}\n`), opts)
    return line
  })
}

/** Runs `fn` (which may write to the threads) under the repo lock when they live in the repo. */
export async function withThreadStore<T>(home: string, bot: string, fn: () => Promise<T>): Promise<T> {
  const h = threadHistory(home, bot)
  return h ? h.locked(fn) : fn()
}
// Thread ids are used as path segments — restrict to a safe charset.
export { sanitizeId, cleanAttachmentId }
export function threadPath(home: string, bot: string, threadId: string): string {
  return join(threadsDir(home, bot), `${sanitizeId(threadId)}.jsonl`)
}
function newThreadId(): string {
  return randomBytes(4).toString('hex')
}

// Migrate the old single conversation.jsonl into a "main" thread. No-op once one exists.
export async function migrateLegacy(home: string, bot: string): Promise<void> {
  const main = threadPath(home, bot, 'main')
  // A main thread that has rolled (its archive folder, even with no live file just now) is not empty: the old file never goes after it.
  if (await exists(main) || await exists(archiveDirOf(main))) return
  const legacy = join(chatDir(home, bot), 'conversation.jsonl')
  if (!(await exists(legacy))) return
  await mkdir(threadsDir(home, bot), { recursive: true })
  try {
    await rename(legacy, main)
  } catch {
    // cross-device rename can fail — fall back to copy-append.
    await appendFile(main, await readFile(legacy, 'utf8'))
  }
}

async function exists(p: string): Promise<boolean> {
  return stat(p)
    .then(() => true)
    .catch(() => false)
}

/** A message's words as a thread title, or null when it has none. */
function titleOf(m: ChatMessage): string | null {
  return titleOfText(m.text) // the same rule an archive's meta file uses (lib/channels/thread-roll.ts)
}

function titleFrom(messages: ChatMessage[]): string {
  for (const m of messages) { const t = titleOf(m); if (t !== null) return t }
  return '(empty)'
}

/**
 * One message of a thread by id, folded, for a write path: read through the overlay (that one
 * line), not the whole file. It never answers "not found" because the overlay is behind: the overlay
 * folds the appended bytes first, and a miss still falls back to the whole read. `msgs` is set only
 * when the whole read was needed.
 */
async function findMessage(home: string, bot: string, threadId: string, id: string, reader: ThreadReader): Promise<{ msg: ChatMessage; msgs?: ChatMessage[] } | null> {
  const hit = await reader.lookup<ChatMessage>(threadPath(home, bot, threadId), id)
  if (hit) return { msg: hit.msg }
  const msgs = await readThread(home, bot, threadId, 0)
  const msg = msgs.find(m => m.id === id)
  return msg ? { msg, msgs } : null
}

/** One message of a thread by id, or null (the decision card a tap answers, for commands/maintainer-proposals.ts). */
export async function findThreadMessage(home: string, bot: string, threadId: string, id: string, reader: ThreadReader = threadReader): Promise<ChatMessage | null> {
  return (await findMessage(home, bot, sanitizeId(threadId), id, reader))?.msg ?? null
}

const receiptCache = new Map<string, { sig: string; store: ReceiptStore }>()

/** The bot's receipts file, folded; kept until the file changes. Nothing (a bot that never wrote one) = no receipts. */
export function readReceiptStore(home: string, bot: string): ReceiptStore {
  const file = join(chatDir(home, bot), RECEIPTS_FILE)
  let sig: string
  try {
    const st = statSync(file)
    sig = `${st.size}:${st.mtimeMs}`
  } catch {
    return { ids: new Map() }
  }
  const hit = receiptCache.get(file)
  if (hit?.sig === sig) return hit.store
  let store: ReceiptStore
  try { store = foldReceiptLines(readFileSync(file, 'utf8')) } catch { store = { ids: new Map() } }
  receiptCache.set(file, { sig, store })
  return store
}

/**
 * A thread's messages, oldest first, with reactions, edits and deletes folded in. With a `limit`
 * (the default) it is the newest `limit`, read from the END of the file through the thread's overlay
 * (lib/channels/thread-read.ts): a request costs what it shows, not the thread's age. `limit` 0 is
 * the whole thread, which reads the whole file: only a write path that needs every id, or a
 * caller that is being moved off it, should ask for that.
 */
export async function readThread(home: string, bot: string, threadId: string, limit = 500, reader: ThreadReader = threadReader): Promise<ChatMessage[]> {
  if (limit > 0) {
    const newest = await reader.newest<ChatMessage>(threadPath(home, bot, threadId), limit)
    return applyReceipts(newest, readReceiptStore(home, bot))
  }
  // Fold reactions before taking the tail, so `limit` counts messages and a late reaction still finds its target.
  // The archives (oldest first) and the live file are one history, read again whole if the thread rolls meanwhile.
  const records = await reader.records(threadPath(home, bot, threadId))
  return applyReceipts(foldThread<ChatMessage>(records), readReceiptStore(home, bot))
}

/** Is there a message `id` in the thread (a deleted one does not count)? Looks it up in the overlay: no read of the file. */
export async function threadHasMessage(home: string, bot: string, threadId: string, id: string, reader: ThreadReader = threadReader): Promise<boolean> {
  return reader.has(threadPath(home, bot, threadId), id)
}

/**
 * The messages from `before` messages before `id` (itself included) to the end of the thread, or
 * null when `id` is not in it. For a caller that keeps a position and wants what came after.
 */
export async function readThreadSince(home: string, bot: string, threadId: string, id: string, before = 0, reader: ThreadReader = threadReader): Promise<ChatMessage[] | null> {
  const msgs = await reader.since<ChatMessage>(threadPath(home, bot, threadId), id, before)
  return msgs && applyReceipts(msgs, readReceiptStore(home, bot))
}

/**
 * One page of a thread, oldest first: up to `limit` messages ending just before the page the
 * `cursor` came from, or just before the message `before` (an id), or the newest ones with
 * neither. The cursor is opaque and comes back in each answer (lib/channels/thread-read.ts): it
 * says where the page's oldest message starts, so the next page reads from there instead of
 * searching the file; one that no longer matches the file is looked up by its id. Reactions, edits
 * and deletes lie later in the file than their message: the thread's overlay supplies them. `hasMore`:
 * older messages exist. An unknown `before` gives an empty page.
 */
export async function readThreadPage(
  home: string, bot: string, threadId: string, opts: { before?: string; cursor?: string; limit?: number; reader?: ThreadReader } = {},
): Promise<{ messages: ChatMessage[]; hasMore: boolean; cursor?: string }> {
  const limit = Math.min(PAGE_MAX, Math.max(1, Math.floor(opts.limit ?? PAGE_DEFAULT) || PAGE_DEFAULT))
  const page = await (opts.reader ?? threadReader).page<ChatMessage>(threadPath(home, bot, threadId), { before: opts.before, cursor: opts.cursor, limit })
  const reader = opts.reader ?? threadReader
  const msgs = page.messages
  const last = msgs.at(-1)
  // A message of theirs at the page's edge is answered by a message past the page: read forward to
  // the first reply (bounded) so its receipt does not depend on where the page was cut.
  let extra: ChatMessage | null = null
  if (last && last.direction === 'in') {
    extra = (await reader.outAfter(threadPath(home, bot, threadId), last.id)) as ChatMessage | null
  }
  const store = readReceiptStore(home, bot)
  if (!extra) return { ...page, messages: applyReceipts(msgs, store) }
  return { ...page, messages: applyReceipts([...msgs, extra], store).slice(0, msgs.length) }
}

const isDir = (p: string): boolean => { try { return statSync(p).isDirectory() } catch { return false } }

/** Where readThreadTail starts looking: the end of the file, doubling until what it wants is in it. */
const PAGE_START_BYTES = 64 * 1024

/**
 * The end of a thread, oldest first: at least the `newest` most recent messages and every message
 * named in `anchors`, and whatever lies between them and the end. Read from the END of the file
 * in growing pieces (like readThreadPage), so the live chat socket costs what it shows, not the
 * whole thread. An anchor that is not in the thread makes it read the whole file.
 */
export async function readThreadTail(
  home: string, bot: string, threadId: string, opts: { newest: number; anchors?: readonly string[] },
): Promise<ChatMessage[]> {
  const file = threadPath(home, bot, threadId)
  // One stat, not a listing: a thread with an archive folder is read as segments (an empty folder reads the same as none).
  if (isDir(archiveDirOf(file))) return readThreadTailSegmented(home, bot, threadId, opts)
  for (let bytes = PAGE_START_BYTES; ; bytes *= 2) {
    const t = readTail(file, bytes)
    if (!t) return []
    const lines = t.text.split('\n')
    if (t.truncated) lines.shift() // starts mid-line
    const records: unknown[] = []
    for (const l of lines) {
      if (!l.trim()) continue
      try {
        records.push(JSON.parse(l))
      } catch {
        // skip a partial/corrupt line
      }
    }
    const all = foldThread<ChatMessage>(records)
    // It rolled since the look above (the live file became its first archive): what was read may be the new file alone.
    if (isDir(archiveDirOf(file))) return readThreadTailSegmented(home, bot, threadId, opts)
    if (t.truncated) {
      // One more than asked for: the oldest whole message may have lost lines that came before the cut.
      if (all.length <= opts.newest) continue
      const ids = new Set(all.map(m => m.id))
      if (opts.anchors?.some(a => !ids.has(a))) continue
    }
    return applyReceipts(all, readReceiptStore(home, bot))
  }
}

/** readThreadTail for a thread that has archives: the overlay's newest page, or from the oldest anchor, whichever reaches further back. */
async function readThreadTailSegmented(
  home: string, bot: string, threadId: string, opts: { newest: number; anchors?: readonly string[] },
): Promise<ChatMessage[]> {
  const file = threadPath(home, bot, threadId)
  let best = await threadReader.newest<ChatMessage>(file, Math.max(1, opts.newest))
  for (const a of opts.anchors ?? []) {
    const from = await threadReader.since<ChatMessage>(file, a)
    if (!from) return readThread(home, bot, threadId, 0) // an anchor that is not in the thread: all of it
    if (from.length > best.length) best = from
  }
  return applyReceipts(best, readReceiptStore(home, bot))
}

/** Bytes of a thread file one search step holds in memory. */
export const SEARCH_CHUNK_BYTES = 256 * 1024
/** A single line much longer than this (by more than one piece) is skipped by a search, so one line never holds more than about this in memory. */
export const SEARCH_LINE_MAX_BYTES = 2 * 1024 * 1024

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
 * matches by the file's name only (lib/channels/chat-search.ts). An empty query, or a missing
 * thread, has no hits.
 */
export async function searchThread(
  home: string, bot: string, threadId: string, opts: { q?: string; limit?: number; after?: string } = {},
): Promise<SearchResult> {
  const q = normalizeQuery(opts.q)
  const limit = Math.min(SEARCH_LIMIT, Math.max(1, Math.floor(opts.limit ?? SEARCH_LIMIT) || SEARCH_LIMIT))
  const hits: SearchResult['hits'] = []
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
      if (matchIndex(text, q) < 0) continue
      if (hits.length >= limit) return true
      hits.push({ id: m.id, direction: m.direction, ts: String(m.ts ?? ''), snippet: snippetOf(text, q) })
    }
    return false
  }
  // The live file first, then each archive back to the oldest: the edits and deletes met on the way
  // (the live file's change archived messages) are known by the time their targets are scanned.
  const files = listSegmentsSync(threadPath(home, bot, threadId))
  for (let s = files.length - 1; s >= 0; s--) {
    if (await searchFile(files[s]!, scan)) return { hits, more: true }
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
function threadBytes(home: string, bot: string, threadId: string): number {
  let n = 0
  for (const f of listSegmentsSync(threadPath(home, bot, threadId))) { try { n += statSync(f).size } catch { /* gone */ } }
  return n
}

/** Reads one segment file from its end in pieces, handing `scan` whole lines (newest piece first); true when `scan` says it is done. A missing file has nothing. */
async function searchFile(file: string, scan: (lines: Buffer[]) => boolean): Promise<boolean> {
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
    while (end > 0) {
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

/** How much of a thread lastChat() reads: the end only, whatever the file's size. */
export const LAST_CHAT_BYTES = 16 * 1024
/** When the newest message is longer than that, it reads further back, 4× each time, up to this. */
export const LAST_CHAT_MAX_BYTES = 256 * 1024
/** The newest message's words are cut to this (one line in a list). */
export const LAST_CHAT_CHARS = 160

/** A thread's newest message, for a list of conversations. */
export interface LastChat {
  direction: 'in' | 'out'
  /** One line: the spoken-page suffix and any header dropped, attachments as "(a picture)" / "(a file)". */
  text: string
  ts: string
  /** Bot messages at the end, after the person's last one (counted within the bytes read). */
  replies: number
}

/**
 * A thread's newest message and how many bot messages end it, from its last LAST_CHAT_BYTES
 * (GET /api/bots asks for every bot, so this never reads a whole file). Only when no whole
 * message is in that tail (the newest is longer) does it read further back, up to
 * LAST_CHAT_MAX_BYTES. Reaction lines are skipped. Null when the thread is empty or missing, or
 * its newest message is longer than LAST_CHAT_MAX_BYTES.
 */
export function lastChat(home: string, bot: string, threadId: string): LastChat | null {
  // The live file, then (when it holds no message of the person's, or none at all) each archive
  // back from the newest: the replies after the person's last message are counted across them.
  const files = listSegmentsSync(threadPath(home, bot, threadId))
  let state: LastState = { last: null, deleted: new Set(), edited: new Map(), done: false }
  for (let s = files.length - 1; s >= 0; s--) {
    for (let bytes = LAST_CHAT_BYTES; ; bytes *= 4) {
      const t = readTail(files[s]!, bytes)
      if (!t) break // not there (the live file may not exist yet)
      const trial: LastState = { last: state.last && { ...state.last }, deleted: new Set(state.deleted), edited: new Map(state.edited), done: false }
      lastIn(trial, t.text, t.truncated)
      if (trial.last || !t.truncated || bytes >= LAST_CHAT_MAX_BYTES) {
        state = trial
        // Stop when the person's message was found, or this segment was only read in part (as before).
        if (trial.done || t.truncated) return state.last
        break
      }
    }
  }
  return state.last
}

/** What lastIn carries from the newer segments to the older ones. */
interface LastState {
  last: LastChat | null
  deleted: Set<string>
  edited: Map<string, string>
  /** The person's newest message was reached: nothing older matters. */
  done: boolean
}

function lastIn(st: LastState, text: string, truncated: boolean): void {
  const lines = text.split('\n')
  if (truncated) lines.shift() // starts mid-line
  const { deleted, edited } = st
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!.trim()
    if (!l) continue
    let m: Partial<ChatMessage> & { kind?: string; target?: unknown }
    try {
      m = JSON.parse(l)
    } catch {
      continue
    }
    if (isDeleteLine(m)) { deleted.add(m.target); continue }
    if (isEditLine(m)) { if (!edited.has(m.target)) edited.set(m.target, m.text); continue }
    if (m.kind || (m.direction !== 'in' && m.direction !== 'out') || typeof m.text !== 'string') continue
    if (typeof m.id === 'string' && deleted.has(m.id)) continue
    const msgText = m.direction === 'in' && typeof m.id === 'string' && edited.has(m.id) ? edited.get(m.id)! : m.text
    if (!st.last) {
      const words = spokenText(m.direction, msgText).replace(/\s+/g, ' ').trim()
      st.last = {
        direction: m.direction,
        text: words.length > LAST_CHAT_CHARS ? `${words.slice(0, LAST_CHAT_CHARS - 1)}…` : words,
        ts: typeof m.ts === 'string' ? m.ts : '',
        replies: 0,
      }
    }
    if (m.direction === 'in') { st.done = true; return }
    st.last.replies++
  }
}

/** listThreads' answer per thread file, with the size and mtime it was read at. */
const threadInfos = new Map<string, { sig: string; info: ThreadInfo }>()
const THREAD_INFOS_MAX = 500

/** Threads the harness uses for its own checks: never in the thread list or the phone feed. */
export const SWITCH_CHECK_THREAD = 'switch-check'
export const HIDDEN_THREADS: ReadonlySet<string> = new Set([SWITCH_CHECK_THREAD])

export async function listThreads(home: string, bot: string, reader: ThreadReader = threadReader): Promise<ThreadInfo[]> {
  await migrateLegacy(home, bot)
  let files: string[] = []
  try {
    // A thread is its live file, or (just rolled, no live file yet) its archive folder.
    const names = await readdir(threadsDir(home, bot))
    files = [...new Set(names.filter(f => f.endsWith('.jsonl') || f.endsWith('.archive')).map(f => `${f.replace(/\.(jsonl|archive)$/, '')}.jsonl`))]
  } catch {
    return []
  }
  const infos: ThreadInfo[] = []
  for (const f of files) {
    const id = f.replace(/\.jsonl$/, '')
    if (HIDDEN_THREADS.has(id)) continue
    // Each chat open lists the threads, and a thread is megabytes: a file is read again only
    // when its size or mtime changed (every message, edit and reaction is an append).
    const file = threadPath(home, bot, id)
    let sig: string | null = null
    try {
      // The live file's size and mtime, and each archive's (a thread's archive is never rewritten, so its size says it).
      const parts: string[] = []
      for (const seg of listSegmentsSync(file)) {
        try { const st = statSync(seg); parts.push(`${st.size}:${st.mtimeMs}`) } catch { if (seg !== file) throw new Error('gone') }
      }
      sig = parts.join('|') || null
    } catch { /* gone meanwhile */ }
    const hit = sig ? threadInfos.get(file) : undefined
    if (hit && hit.sig === sig) { infos.push({ ...hit.info }); continue }
    // Title, newest time and count come from the overlay and two lines; the whole thread only when that cannot say.
    const sum = await reader.summary<ChatMessage>(file, titleOf)
    let info: ThreadInfo
    if (sum) info = { id, title: sum.title ?? '(empty)', lastTs: sum.lastTs, count: sum.count }
    else {
      const msgs = await readThread(home, bot, id, 0)
      info = { id, title: titleFrom(msgs), lastTs: msgs.at(-1)?.ts ?? null, count: msgs.length }
    }
    if (sig) {
      threadInfos.delete(file)
      threadInfos.set(file, { sig, info })
      if (threadInfos.size > THREAD_INFOS_MAX) threadInfos.delete(threadInfos.keys().next().value!)
    }
    infos.push(info)
  }
  // Most-recently-active first; empty threads (no lastTs) sort to the bottom.
  infos.sort((a, b) => (b.lastTs ?? '').localeCompare(a.lastTs ?? ''))
  return infos
}

export async function createThread(home: string, bot: string, id?: string): Promise<ThreadInfo> {
  const tid = id ? sanitizeId(id) : newThreadId()
  // Touch the file so an empty thread still appears in the list.
  await withThreadStore(home, bot, async () => {
    await mkdir(threadsDir(home, bot), { recursive: true })
    await appendFile(threadPath(home, bot, tid), '')
  })
  return { id: tid, title: '(empty)', lastTs: null, count: 0 }
}

export async function appendMessage(
  home: string,
  bot: string,
  threadId: string,
  direction: 'in' | 'out',
  text: string,
  fromHost?: string,
  surface?: Surface,
  replyTo?: unknown,
  sender?: Sender,
  source?: MessageSource,
  reader: ThreadReader = threadReader,
  /** The text was made by a program, not typed or spoken by the person (lib/channels/auto-text.ts). Only the server sets it. */
  auto?: AutoKind,
): Promise<ChatMessage> {
  // Only a message that is in this thread; anything else is dropped without a word.
  let reply: string | undefined
  if (isMessageId(replyTo)) { // any other shape is dropped, as validReplyTo always did
    if (await reader.has(threadPath(home, bot, threadId), replyTo)) reply = replyTo
    else reply = validReplyTo(replyTo, await readThread(home, bot, threadId, 0)) // the overlay may be behind: the whole read decides
  }
  const rec: ChatMessage = { direction, text, ts: new Date().toISOString(), id: randomBytes(4).toString('hex'), ...(fromHost ? { from_host: fromHost } : {}), ...(parseSurface(surface) ? { surface: parseSurface(surface) } : {}), ...parseSender(sender), ...(readSource(source) ? { source: readSource(source) } : {}), ...(reply ? { replyTo: reply } : {}), ...(direction === 'in' && readAuto(auto) ? { auto: readAuto(auto) } : {}) }
  return appendThreadLine(home, bot, threadId, rec)
}

/** A side message in a clone's thread: the clone and its original talking, shown as a compact row (lib/jobs/clone-chat.ts). Always an 'out' line (never the owner's). */
export async function appendSide(home: string, bot: string, threadId: string, side: NonNullable<ChatMessage['side']>, text: string, ask = false): Promise<ChatMessage> {
  const rec: ChatMessage = { direction: 'out', text, ts: new Date().toISOString(), id: randomBytes(4).toString('hex'), side, ...(ask ? { ask: true as const } : {}) }
  return appendThreadLine(home, bot, threadId, rec)
}

export class ReactionError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}

/**
 * Put a reaction on (or take it off) a message in a thread, by appending one
 * reaction line. `remove` omitted = TOGGLE (on if `by` does not have it, off if
 * it does); a client that knows what it is showing passes it explicitly, so a
 * double-tap cannot flip it back. Returns the target's reactions afterwards.
 */
export async function appendReaction(
  home: string,
  bot: string,
  threadId: string,
  r: { target: string; emoji: string; by: ReactionBy; remove?: boolean; fromHost?: string; sender?: Sender },
  reader: ThreadReader = threadReader,
): Promise<{ target: string; emoji: string; on: boolean; reactions: ReactionSummary[] }> {
  if (!isMessageId(r.target)) throw new ReactionError('bad target message id')
  if (!isReactionEmoji(r.emoji)) throw new ReactionError('emoji must be a single emoji')
  const found = await findMessage(home, bot, threadId, r.target, reader)
  if (!found) throw new ReactionError(`no message '${r.target}' in thread '${sanitizeId(threadId)}'`, 404)
  const target = found.msg
  const remove = r.remove ?? hasReaction(target, r.emoji, r.by)
  await appendThreadLine(home, bot, threadId, { ...reactionLine(r.target, r.emoji, r.by, remove), ...(r.fromHost ? { from_host: r.fromHost } : {}), ...parseSender(r.sender) })
  const after = (await findMessage(home, bot, threadId, r.target, reader))?.msg
  return { target: r.target, emoji: r.emoji, on: !remove, reactions: after?.reactions ?? [] }
}

/**
 * Edit one of the person's own ("in") messages by appending an edit line that keeps `previousText`.
 * Refuses the bot's messages (403) and unknown ids (404).
 */
export function editMessage(
  home: string,
  bot: string,
  threadId: string,
  e: { id: string; text: string; fromHost?: string; now?: () => Date; /** A member: only a message from this person. */ personId?: string; /** Who is editing, from the request (lib/channels/sender-request.ts): kept on the edit line, as on a message. */ sender?: Sender },
  reader: ThreadReader = threadReader,
): Promise<{ id: string; text: string; edited: string; noChange?: boolean }> {
  const thread = sanitizeId(threadId)
  return oneAtATime(`${bot}/${thread}`, async () => {
    if (!isMessageId(e.id)) throw new ReactionError('bad message id')
    const text = String(e.text ?? '').trim()
    if (!text) throw new ReactionError('text required')
    const target = (await findMessage(home, bot, thread, e.id, reader))?.msg
    if (!target) throw new ReactionError(`no message '${e.id}' in thread '${thread}'`, 404)
    if (target.direction !== 'in') throw new ReactionError('only your own messages can be edited', 403)
    if (e.personId !== undefined && target.person_id !== e.personId) throw new ReactionError('only your own messages can be edited', 403)
    if (target.text === text) return { id: target.id, text: target.text, edited: target.edited ?? '', noChange: true }
    const ts = (e.now ?? (() => new Date()))().toISOString()
    await appendThreadLine(home, bot, thread, { ...editLine(target.id, text, target.text, ts), ...(e.fromHost ? { from_host: e.fromHost } : {}), ...parseSender(e.sender) })
    return { id: target.id, text, edited: ts }
  })
}

/**
 * Delete (tombstone) one of the person's own ("in") messages by appending a delete line.
 * The original record stays on disk; folded reads omit it. Refuses the bot's messages (403) and unknown ids (404).
 */
export function deleteMessage(
  home: string,
  bot: string,
  threadId: string,
  d: { id: string; fromHost?: string; now?: () => Date; /** A member: only a message from this person. */ personId?: string },
  reader: ThreadReader = threadReader,
): Promise<{ id: string }> {
  const thread = sanitizeId(threadId)
  return oneAtATime(`${bot}/${thread}`, async () => {
    if (!isMessageId(d.id)) throw new ReactionError('bad message id')
    const target = (await findMessage(home, bot, thread, d.id, reader))?.msg
    if (!target) throw new ReactionError(`no message '${d.id}' in thread '${thread}'`, 404)
    if (target.direction !== 'in') throw new ReactionError('only your own messages can be deleted', 403)
    if (d.personId !== undefined && target.person_id !== d.personId) throw new ReactionError('only your own messages can be deleted', 403)
    const ts = (d.now ?? (() => new Date()))().toISOString()
    await appendThreadLine(home, bot, thread, { ...deleteLine(target.id, ts), ...(d.fromHost ? { from_host: d.fromHost } : {}) })
    return { id: target.id }
  })
}

// One answer at a time per thread: it reads the thread, checks the card is still open, and appends.
const answering = new Map<string, Promise<unknown>>()
function oneAtATime<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (answering.get(key) ?? Promise.resolve()).then(fn, fn)
  const tail = run.catch(() => {})
  answering.set(key, tail)
  void tail.then(() => { if (answering.get(key) === tail) answering.delete(key) })
  return run
}

/**
 * The person tapped choice `choice` on the decision card `card`: appended as their own message,
 * replying to the card, so the bot hears it like anything they say (lib/channels/chat-decision.ts).
 * A card already answered (a tap, or anything they said after it) takes no second answer: 409.
 */
export function answerCard(
  home: string, bot: string, threadId: string, a: { card: unknown; choice: unknown; fromHost?: string; surface?: Surface; sender?: Sender },
  reader: ThreadReader = threadReader,
): Promise<ChatMessage> {
  const thread = sanitizeId(threadId)
  return oneAtATime(`${bot}/${thread}`, async () => {
    if (!isMessageId(a.card)) throw new ReactionError('card must be the id of a decision card')
    const found = await findMessage(home, bot, thread, a.card, reader)
    const line = found?.msg
    const d = line && line.direction === 'out' ? parseDecision(line.decision) : null
    if (!line || !d) throw new ReactionError(`no decision card '${a.card}' in thread '${thread}'`, 404)
    const i = a.choice
    if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= d.choices.length) throw new ReactionError(`choice must be 0-${d.choices.length - 1}`)
    // Answered = the person said anything after the card. Read forward from the card; the whole read only when it was the one that found the card.
    const answered = found!.msgs ? cardState(found!.msgs, line.id).answered : (await reader.inAfter(threadPath(home, bot, thread), line.id)) ?? cardState(await readThread(home, bot, thread, 0), line.id).answered
    if (answered) throw new ReactionError('that card is already answered', 409)
    const rec: ChatMessage = {
      direction: 'in', text: answerText(d, i), ts: new Date().toISOString(), id: randomBytes(4).toString('hex'), replyTo: line.id, choice: i,
      ...(a.fromHost ? { from_host: a.fromHost } : {}), ...(parseSurface(a.surface) ? { surface: parseSurface(a.surface) } : {}), ...parseSender(a.sender),
    }
    return appendThreadLine(home, bot, thread, rec)
  })
}

// Long-poll: hold a read open until the bot answers.
// A React Native app's JS timers stop when it is backgrounded, so a timer-driven
// poll silently parks. A network response still wakes JS, so the client keeps one
// request in flight and the host holds it open. Clients that pass no
// `after`/`waitMs` get an immediate read.

/**
 * The bot's answer to message `afterId`, or null while it has not come.
 * Anchors on position (first "out" line after the caller's message), not timestamps,
 * since phone and host clocks differ. Clients that pick a reply themselves must use the same rule.
 */
export function replyAfter(messages: ChatMessage[], afterId: string): ChatMessage | null {
  if (!afterId) return null
  const at = messages.findIndex(m => m?.id === afterId)
  // Not visible yet: the read raced the append. Not an error — keep waiting.
  if (at < 0) return null
  for (let i = at + 1; i < messages.length; i++) {
    const m = messages[i]
    if (m?.direction === 'out' && typeof m.text === 'string' && m.text.trim()) return m
  }
  return null
}

/** Longest a single request may be held. A client asking for more gets this. */
export const MAX_WAIT_MS = 60_000

export interface WaitForReplyOptions {
  /** Id of the caller's own message; without it the read returns immediately. */
  after?: string
  /** How long to hold the request. Clamped to [0, MAX_WAIT_MS]. */
  waitMs?: number
  /** How often to re-read the thread file while waiting. */
  pollMs?: number
  /** Injectable clock + sleep so tests do not actually wait. */
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** The thread reader (tests give one with a counting fs). */
  reader?: ThreadReader
}

/**
 * Read a thread, holding the read open until an answer to `after` appears or
 * the deadline passes. A deadline is not an error; it resolves with what is there.
 */
export async function waitForReply(
  home: string,
  bot: string,
  threadId: string,
  opts: WaitForReplyOptions = {},
): Promise<ChatMessage[]> {
  const after = String(opts.after ?? '')
  const waitMs = Math.min(MAX_WAIT_MS, Math.max(0, Math.floor(opts.waitMs ?? 0)))
  const pollMs = Math.max(50, Math.floor(opts.pollMs ?? 400))
  const now = opts.now ?? (() => Date.now())
  const sleep = opts.sleep ?? realSleep

  const file = threadPath(home, bot, threadId)
  const reader = opts.reader ?? threadReader
  const started = now()
  // No anchor or no budget: a plain read.
  if (!after || waitMs === 0) return readThread(home, bot, threadId, 500, reader)
  // Where to look for an answer: the lines after the anchor. The first look finds the anchor through
  // the overlay and reads from it; after that each poll reads only the bytes appended since.
  let pos: number | null = null // up to where the file has been looked at (a line start)
  let ino: number | undefined // which file that was: a rewrite under a new inode starts the look again
  let anchored = false // the anchor has been seen
  const answered = (records: unknown[]): boolean => {
    for (const rec of records) {
      const m = rec as Partial<ChatMessage> & { kind?: unknown }
      if (!isMessageLine(rec)) continue
      if (!anchored) { if (m.id === after) anchored = true; continue }
      if (m.direction === 'out' && typeof m.text === 'string' && m.text.trim()) return true
    }
    return false
  }
  for (;;) {
    if (pos === null) {
      anchored = false
      ino = (await reader.identity(file)) ?? undefined
      const o = await reader.overlay(file)
      const upTo = reader.foldedTo(file) // BEFORE the read below, so a line appended meanwhile is never skipped
      const found = o ? await reader.since<ChatMessage>(file, after) : null
      if (o) pos = upTo // not there yet: the anchor may land in what comes next
      if (found) {
        anchored = true
        if (replyAfter(found, after)) return readThread(home, bot, threadId, 500, reader)
      }
    } else {
      const more = await reader.appended(file, pos, ino)
      if (!more) pos = null // the file shrank or was replaced: look again from the anchor
      else {
        pos = more.next
        if (answered(more.records)) return readThread(home, bot, threadId, 500, reader)
      }
    }
    if (now() - started >= waitMs) return readThread(home, bot, threadId, 500, reader)
    await sleep(pollMs)
  }
}

// Attachments are stored beside the thread and referenced by absolute path in the
// message text, so the bot Reads the file (as with Telegram). The thread format
// stays text-only; inline base64 would bloat the file and the model's context.

/** Where a bot's chat attachments live. Beside the threads, not inside them. */
export function attachmentsDir(home: string, bot: string): string {
  return join(chatDir(home, bot), 'attachments')
}

/** Extension for a stored attachment. Only the client's extension is used, after stripping anything path-like. */
export function attachmentExt(filename: string | undefined, contentType: string | undefined): string {
  const fromName = String(filename ?? '')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .match(/\.([a-zA-Z0-9]{1,8})$/)
  const t = String(contentType ?? '').split(';')[0]!.trim().toLowerCase()
  // A voice note recorded in the browser is audio in a .webm: the chat shows .webm as a video, .weba as sound.
  if (fromName) return fromName[1]!.toLowerCase() === 'webm' && t.startsWith('audio/') ? '.weba' : `.${fromName[1]!.toLowerCase()}`
  const known: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/heic': '.heic',
    'application/pdf': '.pdf',
    'text/plain': '.txt',
    // Audio, so a voice note with no filename still plays inline (decided by extension).
    'audio/ogg': '.ogg',
    'audio/opus': '.opus',
    'audio/mpeg': '.mp3',
    'audio/mp3': '.mp3',
    'audio/mp4': '.m4a',
    'audio/m4a': '.m4a',
    'audio/x-m4a': '.m4a',
    'audio/aac': '.aac',
    'audio/x-aac': '.aac',
    'audio/wav': '.wav',
    'audio/wave': '.wav',
    'audio/x-wav': '.wav',
    'audio/vnd.wave': '.wav',
    'audio/flac': '.flac',
    'audio/x-flac': '.flac',
    'audio/webm': '.weba',
  }
  return known[t] ?? '.bin'
}

/**
 * The audio type of a file from its first bytes, or null. Names extension-less
 * uploads and types served attachments, since an extension can lie.
 * Only audio is sniffed, never html/svg/script.
 */
export function sniffAudioType(head: Uint8Array): string | null {
  const b = head
  const ascii = (at: number, s: string) => {
    if (b.length < at + s.length) return false
    for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false
    return true
  }
  if (ascii(0, 'OggS')) return 'audio/ogg'
  if (ascii(0, 'ID3')) return 'audio/mpeg'
  if (ascii(0, 'RIFF') && ascii(8, 'WAVE')) return 'audio/wav'
  if (ascii(0, 'fLaC')) return 'audio/flac'
  // ISO BMFF: only the audio brands — a generic isom/mp42 could be video.
  if (ascii(4, 'ftyp') && (ascii(8, 'M4A ') || ascii(8, 'M4B '))) return 'audio/mp4'
  // EBML (Matroska/WebM). Cannot tell audio from video; the caller keeps a video/* extension type.
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm'
  // Bare frame sync (no ID3 tag): 11 set bits. Layer bits 00 = ADTS AAC,
  // anything else = MPEG audio layer I-III.
  if (b.length >= 2 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0) {
    if ((b[1]! & 0xf6) === 0xf0) return 'audio/aac'
    if ((b[1]! & 0x06) !== 0) return 'audio/mpeg'
  }
  return null
}

/** Extension for a sniffed audio type (the inverse of attachmentExt's map). */
const SNIFFED_EXT: Record<string, string> = {
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/flac': '.flac',
  'audio/mp4': '.m4a',
  'audio/webm': '.weba',
  'audio/aac': '.aac',
}

/**
 * One `Range: bytes=…` header against a file of `size` bytes.
 *   null            → serve the whole file (absent, malformed, or multi-range)
 *   'unsatisfiable' → 416
 *   { start, end }  → 206 for bytes start..end inclusive
 * Chrome only enables seeking and duration for media when the server answers 206.
 */
export function parseRange(header: string | null | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const h = String(header ?? '').trim()
  const m = /^bytes=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(h)
  if (!m) return null
  const [, a, z] = m as unknown as [string, string, string]
  if (a === '' && z === '') return null
  if (a === '') {
    const n = Number(z)
    if (n === 0 || size === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - n), end: size - 1 }
  }
  const start = Number(a)
  if (start >= size) return 'unsatisfiable'
  const end = z === '' ? size - 1 : Math.min(Number(z), size - 1)
  if (end < start) return null // a-b with b<a is invalid syntax: ignore it
  return { start, end }
}

/**
 * The response for GET /api/chat/<bot>/attachments/<id>, given the resolved path and the Range header.
 *
 * The download and source URL keeps HTML and SVG inert with nosniff and a sandbox CSP. `img-src`/`media-src 'self'`
 * let a picture or voice sample load when opened in its own tab.
 *
 * Audio/video get `sandbox allow-same-origin`, because under a bare `sandbox`
 * Chrome's media document has an opaque origin and never loads the file. That
 * token is only dangerous with allow-scripts, which is never granted.
 */
const DISP_CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g
const DISP_NAME_MAX = 120

/**
 * Clean a display name for `Content-Disposition: attachment`: strips path separators,
 * traversal dots, quotes, control/bidi characters and CR/LF, and caps length (keeping the extension).
 * Returns `''` when nothing usable is left.
 */
export function sanitizeDispositionName(raw: unknown): string {
  const s = String(raw ?? '')
    .replace(DISP_CONTROL_RE, ' ')
    .replace(/[\\/"]/g, '')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
  if (!s) return ''
  if (s.length <= DISP_NAME_MAX) return s
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(s)?.[0] ?? ''
  return `${s.slice(0, DISP_NAME_MAX - ext.length).trimEnd()}${ext}`
}

/**
 * `Content-Disposition: attachment` with a safe ASCII `filename="..."` and
 * `filename*=UTF-8''<percent-encoded>`, or `undefined` when no usable name is given.
 */
export function contentDisposition(raw: unknown): string | undefined {
  const name = sanitizeDispositionName(raw)
  if (!name) return undefined
  const asciiRaw = name.replace(/[^\x20-\x7e]|[";\\]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '')
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0]?.replace(/[^\x20-\x7e]|[";\\]/g, '') ?? ''
  const ascii = asciiRaw || `file${ext}`
  const encoded = encodeURIComponent(name).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

export async function attachmentResponse(abs: string, range: string | null, downloadName?: string | null): Promise<Response> {
  const f = Bun.file(abs)
  if (!(await f.exists())) return Response.json({ error: 'no such attachment' }, { status: 404 })
  const size = f.size
  const extType = f.type || 'application/octet-stream'
  const sniffed = sniffAudioType(new Uint8Array(await f.slice(0, 16).arrayBuffer()))
  // A sniffed audio type wins over the extension, except that a .webm/.mp4 video keeps its own.
  const type = sniffed && !extType.startsWith('video/') ? sniffed : extType
  const disp = downloadName ? contentDisposition(downloadName) : undefined
  const headers: Record<string, string> = {
    'content-type': type,
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=3600',
    'x-content-type-options': 'nosniff',
    'content-security-policy': `${/^(audio|video)\//.test(type) ? 'sandbox allow-same-origin' : 'sandbox'}; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'`,
    ...(disp ? { 'content-disposition': disp } : {}),
  }
  const r = parseRange(range, size)
  if (r === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } })
  }
  if (r) {
    return new Response(f.slice(r.start, r.end + 1), {
      status: 206,
      headers: { ...headers, 'content-range': `bytes ${r.start}-${r.end}/${size}`, 'content-length': String(r.end - r.start + 1) },
    })
  }
  return new Response(f, { headers: { ...headers, 'content-length': String(size) } })
}

/** Serve a whole HTML page with an opaque origin for the attachment viewer. */
export async function htmlAttachmentResponse(home: string, bot: string, abs: string, id: string): Promise<Response> {
  if (!isHtmlAttachment(id) || abs !== join(attachmentsDir(home, bot), id)) {
    return Response.json({ error: 'bad HTML attachment id' }, { status: 400 })
  }
  const canonicalHome = await realpath(home).catch(() => null)
  const canonicalFile = await realpath(abs).catch(() => null)
  if (!canonicalFile || !canonicalHome || canonicalFile !== join(attachmentsDir(canonicalHome, bot), id)) {
    return Response.json({ error: 'no such HTML attachment' }, { status: 404 })
  }
  // Open without following a replacement symlink, and only serve a regular file.
  const file = await open(canonicalFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null)
  if (!file) return Response.json({ error: 'no such HTML attachment' }, { status: 404 })
  try {
    const opened = await file.stat()
    const entry = await lstat(canonicalFile).catch(() => null)
    if (opened.isFile() && entry?.dev === opened.dev && entry.ino === opened.ino &&
        await realpath(canonicalFile).catch(() => null) === canonicalFile) {
      return new Response(file.readableWebStream({ autoClose: true }), {
        headers: { ...HTML_ATTACHMENT_HEADERS, 'content-length': String(opened.size) },
      })
    }
  } catch (err) {
    await file.close()
    throw err
  }
  await file.close()
  return Response.json({ error: 'no such HTML attachment' }, { status: 404 })
}

export interface StoredAttachment {
  id: string
  /** Absolute path on the host — this is what goes in the message text. */
  path: string
  /** Original client-side name, for display only. */
  name: string
  size: number
  contentType: string
}

/** Persist one uploaded file and return where it landed. */
export async function saveAttachment(
  home: string,
  bot: string,
  threadId: string,
  bytes: Uint8Array,
  opts: { filename?: string; contentType?: string } = {},
): Promise<StoredAttachment> {
  const dir = attachmentsDir(home, bot)
  await mkdir(dir, { recursive: true })
  // The id carries the thread, plus a random tail so same-second shares cannot collide.
  let ext = attachmentExt(opts.filename, opts.contentType)
  // No usable name or type (voice notes often arrive as octet-stream): name it from its bytes if audio.
  if (ext === '.bin') ext = SNIFFED_EXT[sniffAudioType(bytes.subarray(0, 16)) ?? ''] ?? ext
  const id = `${sanitizeId(threadId)}-${randomBytes(4).toString('hex')}${ext}`
  const abs = join(dir, id)
  await writeFile(abs, bytes)
  return {
    id,
    path: abs,
    name: String(opts.filename ?? id).slice(0, 200),
    size: bytes.byteLength,
    contentType: String(opts.contentType ?? 'application/octet-stream').split(';')[0]!.trim(),
  }
}

/** Resolve an attachment id to a path, refusing anything but a plain filename in the bot's attachments dir. */
export function attachmentPath(home: string, bot: string, id: string): string | null {
  const dir = attachmentsDir(home, bot)
  const clean = cleanAttachmentId(id)
  if (!clean) return null
  const abs = join(dir, clean)
  return abs.startsWith(dir + '/') ? abs : null
}

/**
 * The message text for a share. The model reads this: it names the absolute path
 * and says the file is local, so the next step is Read.
 */
export function attachmentMessage(caption: string, files: StoredAttachment[]): string {
  const head = caption.trim()
  // The original name and size ride in the marker (see chat-markers.ts); a file with no name of its own has nothing to add.
  const lines = files.map(f =>
    markerLine(f.contentType.startsWith('image/') ? 'image' : 'file', f.path, f.name === f.id ? '' : f.name, f.size),
  )
  return [head, ...lines].filter(Boolean).join('\n')
}
