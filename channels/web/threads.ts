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

/**
 * The thread files the inbound watcher reads (`<id>.jsonl`), instance threads left out: those with a
 * live file, and those that exist only as an archive folder (a roll renamed the live file and its
 * process died before the append that makes the new one): the rest of that archive is not left
 * waiting for the next write.
 */
export function watchedThreadFiles(dir: string): string[] {
  return existingThreads(dir).filter(t => !isInstanceThread(t)).map(t => `${t}.jsonl`)
}

/** The ids of the threads that have a file in `dir`: a live file, or (just rolled, no live file yet) an archive folder. */
export function existingThreads(dir: string): string[] {
  try {
    return [...new Set(readdirSync(dir).filter(f => f.endsWith('.jsonl') || f.endsWith('.archive')).map(f => f.replace(/\.(jsonl|archive)$/, '')))].sort()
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
