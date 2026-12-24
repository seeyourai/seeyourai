// Shared core for the dashboard's web Talk tab and channels/web/server.ts.
// Each thread is one append-only JSONL: $SEEYOURAI_HOME/channels/<bot>/web/threads/<threadId>.jsonl,
// or <BOT_DIR>/history/web/<threadId>.jsonl for a bot that keeps its history in its repo
// (HISTORY_TO_REPO=on, docs/SYNC.md). threadsDir() is the one place that decides which.
// Lines are { direction: "in" | "out", text, ts, id } or reaction lines
// ({ kind: "reaction", target, emoji, by, ts }) folded in on read (chat/reactions.ts).
// A thread may also have finished months behind it, <threadId>.archive/*.jsonl in name order (lib/core/segments.ts):
// its history is the archives then the live file. appendThreadLine rolls the live file into one on the first append
// of a new month, when rolling is on (chat/thread-roll.ts, ROLL_THREADS); every writer holds the threads lock.
// channels/web/server.ts is a separate process that re-implements this layout (channels/web/inbound.ts reads archives too); keep the two in sync.

import { appendFile, mkdir, readdir, readFile, rename, stat } from 'node:fs/promises'
import { readFileSync, statSync } from 'node:fs'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { cleanAttachmentId, sanitizeId } from './thread-id.ts'
import { foldThread, hasReaction, isMessageId, isReactionEmoji, type ReactionBy, type ReactionSummary, reactionLine } from './reactions.ts'
import { deleteLine, editLine } from './edits.ts'
import { readTail } from '../lib/core/transcript.ts'
import { parseSurface, type Surface } from './surface.ts'
import { parseSender, type Sender } from '../access/view.ts'
import { readSource, type MessageSource } from './message-source.ts'
import { PAGE_DEFAULT, PAGE_MAX } from './page.ts'
import { validReplyTo } from './reply.ts'
import { answerText, cardState, parseDecision } from './decision.ts'
import { applyReceipts, foldReceiptLines, RECEIPTS_FILE, type ChatReceipt, type ReceiptStore } from './receipts.ts'
import { threadReader, type ThreadReader } from './thread-read.ts'
import { listSegmentsSync, archiveDirOf } from '../lib/core/segments.ts'
import { appendWhole, type History, historyRoot, readWebStore, webHistoryOf } from '../history/index.ts'
import { appendThreadChunk, threadsLockPath, titleOfText, type RollOpts } from './thread-roll.ts'

export interface ChatMessage {
  direction: 'in' | 'out'
  text: string
  ts: string
  id: string
  /** The other seeyourai host it came through, when the gate knows (sign-in on). Absent = this machine's own pages. */
  from_host?: string
  /** Which surface of the web channel typed it (chat/surface.ts); a hint. Absent = unknown. */
  surface?: Surface
  /** Who sent it, worked out by the server from the request (access/sender.ts); never from the message. Absent = not known. */
  device?: string
  via?: string
  auth?: Sender['auth']
  /** The approved device's id (access/devices.ts), "dev_…" or "dev_…@<computer>" when relayed. Absent = not an approved device. */
  device_id?: string
  /** The person it is from ("per_…", access/people), their display name and role: from the session's person record, never the page. Absent = no person known. */
  person_id?: string
  person?: string
  role?: 'owner' | 'member'
  trust?: 'talk' | 'full'
  /** A member's agents (names), from the person record on the server. */
  agents?: string[]
  /** Where an outside app SAYS it was written (chat/message-source.ts): claimed by the poster, never checked, never an access fact. */
  source?: MessageSource
  /** Ids of the messages this "out" line answers because the bot never called `reply` (reply-fallback.ts). */
  fallback_for?: string[]
  /** The agent's own reply tool wrote this line (channels/web/server.ts), not another part of the harness. */
  agent_reply?: true
  /** Folded from the thread's reaction lines; absent when there are none. */
  reactions?: ReactionSummary[]
  /** The id of the message this one answers (chat/reply.ts). Absent = not a reply. */
  replyTo?: string
  /** Has the bot got it (chat/receipts.ts): on a message of the person's. Absent = this computer does not know. */
  receipt?: ChatReceipt
  /** Set on the harness's own "has not received this yet" notice, which is not the bot answering. */
  undelivered?: string
  /** The harness's own line about a clone's start or end (instances/instances.ts): shown in the thread, never a notification and never unread. */
  system?: true
  /** A decision card the bot asked with its `ask` tool (chat/decision.ts): on an "out" line. */
  decision?: unknown
  /** The person's tap on a decision card: the choice's index, on an "in" line that replies to the card. */
  choice?: number
  /** A Steward's proposed settings change (host/proposals.ts), on its card. Written by the dashboard only. */
  maintainerProposal?: string
  /** Timestamp of the latest edit, when the person edited their message. Absent = never edited. */
  edited?: string
  /** A clone's thread only (instances/clone-chat.ts): a side message between the clone and its original, not a bubble. Absent = a normal message. */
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
  return webHistoryOf(chatDir(home, bot), { home, bot })
}

/**
 * Append one line to a thread. In the repo (history on) it is scanned for secrets, the files it
 * names are kept in history/attachments, and it is written under the repo's autosync lock.
 * Returns the line as written.
 */
export async function appendThreadLine<T extends object>(home: string, bot: string, threadId: string, rec: T, roll: RollOpts = {}): Promise<T> {
  const h = threadHistory(home, bot)
  const file = threadPath(home, bot, threadId)
  // Every writer holds the threads lock (chat/thread-roll.ts); the first append of a month may roll the live file into its archive first.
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
  return titleOfText(m.text) // the same rule an archive's meta file uses (chat/thread-roll.ts)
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

/** One message of a thread by id, or null (the decision card a tap answers, for host/proposals.ts). */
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
 * (chat/thread-read.ts): a request costs what it shows, not the thread's age. `limit` 0 is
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
 * neither. The cursor is opaque and comes back in each answer (chat/thread-read.ts): it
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

/** listThreads' answer per thread file, with the size and mtime it was read at. */
const threadInfos = new Map<string, { sig: string; info: ThreadInfo }>()
const THREAD_INFOS_MAX = 500

/** Threads the harness uses for its own checks: never in the thread list or the phone feed. */
export const SWITCH_CHECK_THREAD = 'switch-check'
/** The web-chat thread every app message lands on, per bot. */
export const APP_THREAD = 'app'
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
): Promise<ChatMessage> {
  // Only a message that is in this thread; anything else is dropped without a word.
  let reply: string | undefined
  if (isMessageId(replyTo)) { // any other shape is dropped, as validReplyTo always did
    if (await reader.has(threadPath(home, bot, threadId), replyTo)) reply = replyTo
    else reply = validReplyTo(replyTo, await readThread(home, bot, threadId, 0)) // the overlay may be behind: the whole read decides
  }
  const rec: ChatMessage = { direction, text, ts: new Date().toISOString(), id: randomBytes(4).toString('hex'), ...(fromHost ? { from_host: fromHost } : {}), ...(parseSurface(surface) ? { surface: parseSurface(surface) } : {}), ...parseSender(sender), ...(readSource(source) ? { source: readSource(source) } : {}), ...(reply ? { replyTo: reply } : {}) }
  return appendThreadLine(home, bot, threadId, rec)
}

/** The harness's own line about a clone's start or end: read in the thread, no notification, never unread (`system`). */
export async function appendSystem(home: string, bot: string, threadId: string, text: string): Promise<ChatMessage> {
  return appendThreadLine<ChatMessage>(home, bot, threadId, { direction: 'out', text, ts: new Date().toISOString(), id: randomBytes(4).toString('hex'), system: true })
}

/** A side message in a clone's thread: the clone and its original talking, shown as a compact row (instances/clone-chat.ts). Always an 'out' line (never the owner's). */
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
  e: { id: string; text: string; fromHost?: string; now?: () => Date; /** A member: only a message from this person. */ personId?: string },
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
    await appendThreadLine(home, bot, thread, { ...editLine(target.id, text, target.text, ts), ...(e.fromHost ? { from_host: e.fromHost } : {}) })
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
 * replying to the card, so the bot hears it like anything they say (chat/decision.ts).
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
