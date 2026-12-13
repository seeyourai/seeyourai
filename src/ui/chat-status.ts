// What the chat says about work in progress, as plain functions (no DOM, no clock of their own: the
// time is passed in):
//
//   your messages   "sending" the moment you press send, normal once the server has it, "failed" (text
//                   kept, Retry) when the send did not go through. The server's own line is matched to
//                   the one shown, so it never appears twice.
//   the working row a quiet row in the bot's place while it is on your message: from when you sent it
//                   until a reply lands or the bot goes idle.
//
// Where "busy" comes from: the bot list's `working` (GET /api/bots, as its host saw it; ui/home-list
// isWorking). It is read every 15 s, so a short turn can start and end between two reads. Hence a grace
// time after a message in which the row shows without being told; after that only the list's word counts.
//
// Pure and import-free, so the tests compile it.

/** How long after a message the row shows without the list saying "working" (its poll can lag). */
export const GRACE_MS = 20_000
/** The row never shows longer than this after a message, whatever the list says. */
export const MAX_MS = 15 * 60_000

// ---- your messages -------------------------------------------------------------------------------

/** sending: not yet answered by the server. waiting: queued offline to send when back. sent: the server has it (its id is known), its line is on the way. failed: did not go. */
export type SendState = 'sending' | 'waiting' | 'sent' | 'failed'

export interface Pending {
  /** Made here, before the server has said anything. */
  cid: string
  text: string
  /** How many files went with it (their lines carry [attached ...] markers, not this text). */
  files: number
  state: SendState
  /** When it was sent (or last retried), milliseconds. */
  at: number
  error?: string
  /** The server's id once it answered. */
  serverId?: string
  /** Line ids held when it was sent: a line already there is never its own. */
  before: readonly string[]
  /** Optional reply target id, preserved across reloads while waiting. */
  replyTo?: string
}

/** The least of a line this module reads. */
export interface Seen { id: string; direction: 'in' | 'out'; text: string; ts: string }

export function startSend(list: readonly Pending[], p: { cid: string; text: string; files?: number; at: number; before: readonly string[]; replyTo?: string }): Pending[] {
  return [...list, { cid: p.cid, text: p.text, files: p.files ?? 0, state: 'sending', at: p.at, before: p.before, ...(p.replyTo ? { replyTo: p.replyTo } : {}) }]
}

/** Queue a message immediately in the waiting state (offline). */
export function startWaiting(list: readonly Pending[], p: { cid: string; text: string; files?: number; at: number; before: readonly string[]; replyTo?: string }): Pending[] {
  return [...list, { cid: p.cid, text: p.text, files: p.files ?? 0, state: 'waiting', at: p.at, before: p.before, ...(p.replyTo ? { replyTo: p.replyTo } : {}) }]
}

const update = (list: readonly Pending[], cid: string, f: (p: Pending) => Pending): Pending[] => list.map(p => (p.cid === cid ? f(p) : p))

/** The server took it and gave it an id. */
export const markSent = (list: readonly Pending[], cid: string, serverId: string): Pending[] =>
  update(list, cid, p => ({ ...p, state: 'sent', serverId, error: undefined }))

/** It did not go because the connection is down: keep it queued to send when back. */
export const markWaiting = (list: readonly Pending[], cid: string): Pending[] =>
  update(list, cid, p => ({ ...p, state: 'waiting', error: undefined, serverId: undefined }))

/** It did not go: the text stays, with what went wrong. */
export const markFailed = (list: readonly Pending[], cid: string, error: string): Pending[] =>
  update(list, cid, p => ({ ...p, state: 'failed', error }))

/** Queued messages waiting to send, in FIFO order. */
export const waitingItems = (list: readonly Pending[]): Pending[] => list.filter(p => p.state === 'waiting')

/** Retry: sending again from now. */
export const markRetry = (list: readonly Pending[], cid: string, at: number, before: readonly string[]): Pending[] =>
  update(list, cid, p => ({ ...p, state: 'sending', at, before, error: undefined, serverId: undefined }))

/** Give it up. */
export const discard = (list: readonly Pending[], cid: string): Pending[] => list.filter(p => p.cid !== cid)

/**
 * Drop each pending message whose own line has arrived, so it is never drawn twice. A line is its by
 * the server's id when that is known; before that (the line can beat the send's answer on the
 * socket) by being new since the send, one of yours, with the same text (or, for files, an
 * attachment line). One line answers one message, oldest first.
 */
export function resolvePending(list: readonly Pending[], lines: readonly Seen[]): Pending[] {
  if (!list.length) return list as Pending[]
  const claimed = new Set<string>()
  const byId = new Map(lines.map(l => [l.id, l]))
  const keep: Pending[] = []
  for (const p of list) {
    if (p.serverId && byId.has(p.serverId)) { claimed.add(p.serverId); continue }
    if (!p.serverId) {
      // (A failed send whose line turns up anyway went: the answer was lost, not the message.)
      const before = new Set(p.before)
      const hit = lines.find(l => l.direction === 'in' && !before.has(l.id) && !claimed.has(l.id)
        && (p.files > 0 ? l.text.includes('[attached') : l.text.trim() === p.text.trim()))
      if (hit) { claimed.add(hit.id); continue }
    }
    keep.push(p)
  }
  return keep.length === list.length ? (list as Pending[]) : keep
}

/** A pending message as a line to draw: yours, dated now (never before the newest line, so it stays last). */
export function pendingLine(p: Pending, newestTs: string | undefined): Seen {
  const newest = newestTs ? Date.parse(newestTs) : NaN
  const at = Number.isFinite(newest) && newest > p.at ? newest + 1 : p.at
  const files = p.files > 0 ? `${p.files === 1 ? '1 file' : `${p.files} files`}` : ''
  const text = p.text.trim() && files ? `${p.text}\n(${files})` : p.text.trim() ? p.text : files
  return { id: p.cid, direction: 'in', text, ts: new Date(at).toISOString() }
}

/** The small word under a message of yours that is not plain yet; '' when there is none. */
export function stateWord(p: Pick<Pending, 'state'>): string {
  return p.state === 'sending' ? 'Sending…' : p.state === 'waiting' ? 'Waiting to send' : p.state === 'failed' ? 'Not sent' : ''
}

// ---- the working row -----------------------------------------------------------------------------

/**
 * The message the bot is on: the newest line when it is yours, else (a pending one is newer than any
 * line) the newest pending one that is not failed or waiting. Null when the bot has answered, or nothing was sent.
 */
export function awaiting(lines: readonly Seen[], pending: readonly Pending[]): { key: string; at: number } | null {
  const live = pending.filter(p => p.state !== 'failed' && p.state !== 'waiting')
  const last = live[live.length - 1]
  if (last) return { key: last.cid, at: last.at }
  const newest = lines[lines.length - 1]
  if (!newest || newest.direction !== 'in') return null
  const at = Date.parse(newest.ts)
  return Number.isFinite(at) ? { key: newest.id, at } : null
}

/** A pending message becomes its server line: the row follows the same turn, so its key is the pending one's until then. */
export function awaitingKey(a: { key: string } | null, pending: readonly Pending[]): string | null {
  if (!a) return null
  const p = pending.find(x => x.cid === a.key)
  return p?.serverId ?? a.key
}

/** What has been seen of the bot's busy word since the message: set once it was working. */
export interface WorkSeen { key: string | null; sawWorking: boolean }
export const NO_WORK_SEEN: WorkSeen = { key: null, sawWorking: false }

/** Fold one read of the bot's busy word in. A new message starts a new turn. */
export function seeWork(prev: WorkSeen, key: string | null, working: boolean | undefined): WorkSeen {
  if (key !== prev.key) return { key, sawWorking: working === true }
  return working === true && !prev.sawWorking ? { key, sawWorking: true } : prev
}

/**
 * Does the working row show? Never past MAX_MS. While the bot is working: yes. Once it was seen
 * working and is not now: no (it is idle, its turn is over). Never seen working: yes for GRACE_MS from
 * the message (the list is polled, not pushed), then no. A bot whose host does not say (an older one on
 * another computer) therefore gets the row only for that grace time.
 */
export function showsWorking(o: { awaiting: { at: number } | null; working: boolean | undefined; sawWorking: boolean; now: number }): boolean {
  if (!o.awaiting) return false
  const age = o.now - o.awaiting.at
  if (age > MAX_MS) return false
  if (o.working === true) return true
  if (o.sawWorking) return false
  return age < GRACE_MS
}

/**
 * Which clocks the chat needs now. The row's end is by time (the grace, the cap), so a clock runs only
 * while the row shows, and the extra read of the bot list (the shared poll reads it every 15 s anyway)
 * only then too. A message older than MAX_MS when the page opens, or a turn that is over, wants none.
 */
export function timersWanted(o: { awaiting: { at: number } | null; working: boolean | undefined; sawWorking: boolean; now: number }): { tick: boolean; ask: boolean } {
  const on = showsWorking(o)
  return { tick: on, ask: on }
}

/** True when the failure is a dropped connection rather than a server rejection. */
export const isOfflineError = (e: unknown, offline = false): boolean => offline || e instanceof TypeError

/** Why a send failed, in plain words, as the line under the message. A failed network call (fetch's TypeError, or offline) is "check your connection"; a server's own message is kept. */
export function failureText(e: unknown, offline = false): string {
  const msg = e instanceof Error ? e.message.trim() : typeof e === 'string' ? e.trim() : ''
  if (isOfflineError(e, offline) || !msg) return 'Not sent. Check your connection.'
  return `Not sent: ${msg}`
}

/** Waiting messages are retried on their own: after 5 s, 10 s, 30 s, then every 30 s (attempt counts from 0). */
export const RETRY_DELAYS_MS: readonly number[] = [5_000, 10_000, 30_000]
export const retryDelay = (attempt: number): number =>
  RETRY_DELAYS_MS[Math.min(Math.max(0, Math.floor(attempt) || 0), RETRY_DELAYS_MS.length - 1)]!

/** Retry now? Whenever anything waits. The browser's online flag is never a reason to hold back (it can stick after a network change); a failed attempt just keeps the message waiting. */
export const shouldRetryWaiting = (list: readonly Pending[]): boolean => waitingItems(list).length > 0
