// Which thread ids the web channel's `reply` may write into. A reply to an id that has no thread
// used to create a file nobody lists, answer "sent", and show the owner nothing. Now an unknown id
// is an error that names the real threads.
//
// Self-contained: this runs as its own process.

import { readdirSync } from 'fs'

/** Threads that always exist, even before a first line: the owner's default (voice) and the fallback (main). */
export const DEFAULT_THREADS = ['voice', 'main']

/** An instance's thread (i-<8 hex>). */
export const isInstanceThread = (tid: string): boolean => /^i-[a-f0-9]{8}$/.test(tid)

/** The ids of the threads that have a file in `dir`. */
export function existingThreads(dir: string): string[] {
  try {
    return readdirSync(dir).filter(f => f.endsWith('.jsonl')).map(f => f.slice(0, -'.jsonl'.length)).sort()
  } catch {
    return []
  }
}

/** null when `thread` may be written to; otherwise the error text for the bot. */
export function unknownThreadError(dir: string, thread: string): string | null {
  const have = existingThreads(dir)
  if (have.includes(thread) || DEFAULT_THREADS.includes(thread) || isInstanceThread(thread)) return null
  const names = [...new Set([...DEFAULT_THREADS, ...have])]
  return `reply: no thread '${thread}', so nothing was sent. Reply into one of the existing threads: ${names.join(', ')} (use the \`thread\` from the message you are answering, or 'voice' for the owner's main thread). To get a new visible thread, start a clone with \`seeyourai instance start\`.`
}
