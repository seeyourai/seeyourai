// Waiting for the answer to a message.

import { isMessageLine } from './reactions.ts'
import { sleep as realSleep } from '../lib/core/proc.ts'
import { threadReader, type ThreadReader } from './thread-read.ts'
import { MAX_WAIT_MS } from '../lib/core/hold-timeout.ts'
import { type ChatMessage, readThread, threadPath } from './store.ts'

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
