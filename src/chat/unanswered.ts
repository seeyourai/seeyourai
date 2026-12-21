// Telling the person that a message got no answer: a notice in its thread (or on Telegram), once, under the thread's lock.
// It is what a low-level piece needs of chat when it types a message into an agent and it does not land.

import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { providerStateDir } from '../screen/session-notes.ts'
import { sleep } from '../lib/core/proc.ts'
import { chatDir, sanitizeId, threadHistory, threadPath, withThreadStore } from './store.ts'
import { archiveFilesSync } from '../lib/core/segments.ts'
import { LOCK_WAIT_OFF_MS, rollingEnabled, threadsLockPath, withThreadsLock } from './thread-roll.ts'
import { noteTelegramTold, sendToTelegramChat, telegramChatOf, telegramThread, telegramTold, toldKey } from '../telegram/index.ts'
import { HARNESS_PREFIX } from '../lib/core/harness-line.ts'

type Rec = Record<string, any>

/** The parts of a transcript line's message. */
export const blocks = (o: Rec): Rec[] => (Array.isArray(o.message?.content) ? o.message.content : [])

export const UNMATCHED = HARNESS_PREFIX + "I couldn't match an answer to this. Please send it again."
export const UNSURE = HARNESS_PREFIX + "I can't tell whether this reached the agent. If no answer comes, please send it again."
export const NO_ANSWER = HARNESS_PREFIX + 'No answer came back for this. Please send it again.'
export const FAILED = HARNESS_PREFIX + 'The model failed on this. Please send it again.'

export interface Envelope {
  id: string
  /** A web thread, or `telegram:<chat id>` for a message of the Telegram channel (telegramThread). */
  thread: string
  kind?: string
}

/** Undoes `attr()` of channels/web/inject.ts. */
const unescape = (v: string) =>
  v.replace(/&quot;/g, '"').replace(/&#64;/g, '@').replace(/&#47;/g, '/').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** The envelope a prompt consists of, or null. Claude Code wraps a paste of over 800 characters
 *  or 3 lines in <pasted_content id="x">…</pasted_content id="x"> (2.1.333). */
export function parseEnvelope(prompt: string): Envelope | null {
  let s = prompt.trim()
  const wrap = /^<pasted_content id="([^"<>]*)">([^]*)<\/pasted_content id="([^"<>]*)">$/.exec(s)
  if (wrap) {
    if (wrap[1] !== wrap[3]) return null
    s = wrap[2]!.trim()
  }
  const m = /^<channel source="(web|telegram)"((?: [a-z_]+="[^"<>\n]*")*)>\n[^<>]*\n<\/channel>$/.exec(s)
  if (!m) return null
  const attrs: Record<string, string> = {}
  for (const [, k, v] of m[2]!.matchAll(/ ([a-z_]+)="([^"]*)"/g)) {
    if (k! in attrs) return null
    attrs[k!] = unescape(v!)
  }
  // The Telegram channel's own tag (channels/telegram/typed.ts): the chat and message ids say where the answer goes.
  if (m[1] === 'telegram') {
    return /^-?\d{1,20}$/.test(attrs.chat_id ?? '') && /^\d{1,20}$/.test(attrs.message_id ?? '') ? { id: attrs.message_id!, thread: telegramThread(attrs.chat_id!) } : null
  }
  if (!attrs.id || !attrs.thread) return null
  return { id: attrs.id, thread: attrs.thread, ...(attrs.kind ? { kind: attrs.kind } : {}) }
}

export function readLines(file: string): Rec[] {
  const out: Rec[] = []
  for (const l of readFileSync(file, 'utf8').split('\n')) {
    if (!l.trim()) continue
    try {
      const o = JSON.parse(l)
      if (o && typeof o === 'object') out.push(o)
    } catch {
      // a line still being written
    }
  }
  return out
}

/**
 * A thread's lines for a check about messages `ids`: the live file's, and (only when one of those
 * messages is not in it: the live file rolled into an archive since, chat/thread-roll.ts)
 * the archives' too, newest first, until each message is found. Oldest first. None when there is
 * no thread.
 */
export function threadLines(file: string, ids: readonly string[]): Rec[] {
  let recs = existsSync(file) ? readLines(file) : []
  const has = (id: string) => recs.some(r => (r.direction === 'in' || r.direction === 'out') && r.id === id)
  if (ids.every(has)) return recs
  for (const a of archiveFilesSync(file).reverse()) {
    try { recs = [...readLines(a), ...recs] } catch { continue }
    if (ids.every(has)) break
  }
  return recs
}

/** Is the last thing in this transcript an interrupt (Esc), with nothing after it? */
export function endsInterrupted(file: string): boolean {
  let lines: Rec[]
  try {
    lines = readLines(file)
  } catch {
    return false
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const o = lines[i]!
    if (o.isSidechain || (o.type !== 'user' && o.type !== 'assistant')) continue
    const c = o.message?.content
    return o.type === 'user' && (typeof c === 'string' ? /^\[Request interrupted/.test(c) : blocks(o).some(b => /^\[Request interrupted/.test(b.text ?? '')))
  }
  return false
}

/**
 * Tell each thread that a message got no answer. Once per message, and not where the bot posted
 * an answer at or after the message's `at` (else `since`), other than those in `except`. A
 * message marked `unmatched` is settled.
 */
export async function postNotice(o: { home: string; bot: string; messages: readonly { id: string; thread: string; at?: number }[]; text: string; since?: string; except?: ReadonlySet<string>; mark?: 'unmatched' | 'unsure'; env?: Record<string, string | undefined> }): Promise<string[]> {
  const told: string[] = []
  // A Telegram chat is told in the chat, once per message.
  const tg = o.messages.filter(m => telegramChatOf(m.thread))
  if (tg.length) {
    const dir = providerStateDir(o.home, o.bot)
    const done = new Set(telegramTold(dir))
    const sent: string[] = []
    for (const m of tg) {
      const chat = telegramChatOf(m.thread)!
      const key = toldKey(chat, m.id)
      if (done.has(key) || sent.includes(key)) continue
      if ((await sendToTelegramChat(o.env ?? process.env, chat, o.text, m.id)).ok) {
        sent.push(key)
        told.push(m.id)
      }
    }
    noteTelegramTold(dir, sent)
    o = { ...o, messages: o.messages.filter(m => !telegramChatOf(m.thread)) }
  }
  const threads = new Set(o.messages.map(m => m.thread).filter(t => sanitizeId(t) === t))
  if (!threads.size) return told
  const kept = threadHistory(o.home, o.bot)
  await withThreadStore(o.home, o.bot, () => withLock(chatDir(o.home, o.bot), () => threadsLocked(o.home, o.bot, () => {
    for (const thread of threads) {
      const file = threadPath(o.home, o.bot, thread)
      const recs = threadLines(file, [...new Set(o.messages.filter(m => m.thread === thread).map(m => m.id))])
      const due = [...new Set(o.messages.filter(m => m.thread === thread && !answeredSince(recs, m.at ? new Date(m.at).toISOString() : o.since, o.except)).map(m => m.id))].filter(id =>
        recs.some(r => r.direction === 'in' && r.id === id) &&
        !recs.some(r => [r.fallback_for, r.unmatched, r.unsure].some(l => Array.isArray(l) && l.includes(id))))
      if (!due.length) continue
      const rec = { direction: 'out', text: o.text, ts: new Date().toISOString(), id: randomBytes(4).toString('hex'), [o.mark ?? 'unmatched']: due }
      appendFileSync(file, `${JSON.stringify(kept ? kept.scan(rec) : rec)}\n`)
      told.push(...due)
    }
  })))
  return told
}

/** Is there a reply of the bot's own from `since` on that is not one of `except`? */
export const answeredSince = (recs: Rec[], since: string | undefined, except?: ReadonlySet<string>) =>
  recs.some(r => r.direction === 'out' && !r.undelivered && !r.fallback_for && !r.unmatched && !r.unsure && since && r.ts >= since && !except?.has(r.id))


/**
 * The threads lock, taken inside withLock below (never nested in itself). This hook only appends (it
 * never rolls), so it waits less than a writer: at most 2 s with rolling on, so that its own lock is
 * let go well inside the 5 s another run of the hook waits for it; with rolling off the lock protects
 * nothing and the usual short wait applies.
 */
export const threadsLocked = (home: string, bot: string, fn: () => void): Promise<void> =>
  withThreadsLock(threadsLockPath(chatDir(home, bot)), fn, { waitMs: rollingEnabled() ? 2_000 : LOCK_WAIT_OFF_MS })

/** How long withLock waits for another run before it gives up: 5s, or BOT_REPLY_LOCK_WAIT_MS. */
export const LOCK_WAIT_MS = () => Number(process.env.BOT_REPLY_LOCK_WAIT_MS) || 5000
/** What withLock waits by. A test swaps in a fake one, so a wait that runs out takes no time. */
export const lockClock = { sleep: (ms: number): Promise<void> => sleep(ms) }

/** Serializes the check-then-append below between two runs of the hook. */
export async function withLock(dir: string, fn: () => void | Promise<void>): Promise<void> {
  const lock = join(dir, '.reply-fallback.lock')
  for (let i = 0; ; i++) {
    try {
      mkdirSync(lock)
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      if (i >= LOCK_WAIT_MS() / 50) throw new Error(`${lock} is held`)
      try {
        // A run that was killed while holding it. Held for milliseconds otherwise.
        if (Date.now() - statSync(lock).mtimeMs > 60_000) rmdirSync(lock)
      } catch {
        // released meanwhile
      }
      await lockClock.sleep(50)
    }
  }
  try {
    await fn()
  } finally {
    rmdirSync(lock)
  }
}
