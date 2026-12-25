// What the dashboard may know of a running clone's liveness: two optional facts and nothing else (no pane text, no event text).
//   working          true / false; absent = not known
//   waitingForAnswer true when a dialog in its terminal waits for an answer (then `working` is false)
//   lastActivityAt   ms; absent = not known
//   waiting          set while a clone on another computer has not started: why
// A local clone: read from its pane. A clone on a worker: from its job's events file (the newest event's time and kind).

import { open, stat } from 'node:fs/promises'
import { lookAt } from '../screen/look.ts'
export { UNSEEN_AFTER_MS, cloneUnseen } from './clone-unseen.ts'

/** planLimit: its newest turn failed with the plan-limit error (see clone-limit.ts); resetsAt (ms) only when known. */
/**
 * undelivered: the owner's message(s) are held for a local clone's pane (busy, a dialog, or text stuck in its input box) and not typed yet;
 * `since` is when the oldest began to wait (ms).
 */
export interface CloneActivity { working?: boolean; waitingForAnswer?: boolean; lastActivityAt?: number; planLimit?: { resetsAt?: number }; undelivered?: { since: number }; /** A clone on another computer whose job has not run: what it waits for ("waiting for …"). */ waiting?: string }

/** A clone on a worker is working while its newest event is this fresh (and its turn is not known to be over). */
export const WORKING_WINDOW_MS = 2 * 60_000

/** How a local clone's pane reads: mid-turn, a dialog waiting for an answer, or idle. null (pane unreadable) = unknown. */
export function paneActivity(pane: string | null): CloneActivity {
  if (pane === null) return {}
  const s = lookAt(pane).free
  return s === 'busy' ? { working: true } : s === 'blocked' ? { working: false, waitingForAnswer: true } : { working: false }
}

/** The events file of a clone's job, as far as liveness goes: when it last changed, and the kind of its newest event (absent = none left). */
export interface EventsTail { mtimeMs: number; lastType?: string }

const TAIL_BYTES = 4096

/** Reads the stat and at most the last 4 KB of the file, never the whole file. null = no file. */
export async function readEventsTail(path: string): Promise<EventsTail | null> {
  let st
  try { st = await stat(path) } catch { return null }
  if (st.size === 0) return { mtimeMs: st.mtimeMs }
  const fh = await open(path, 'r').catch(() => null)
  if (!fh) return { mtimeMs: st.mtimeMs }
  try {
    const len = Math.min(TAIL_BYTES, st.size)
    const buf = Buffer.alloc(len)
    const { bytesRead } = await fh.read(buf, 0, len, st.size - len)
    const lines = buf.subarray(0, bytesRead).toString('utf8').split('\n').filter(l => l.trim())
    for (let i = lines.length - 1; i >= 0; i--) {
      try { const t = (JSON.parse(lines[i]!) as { type?: unknown }).type; return { mtimeMs: st.mtimeMs, ...(typeof t === 'string' ? { lastType: t } : {}) } } catch { /* a torn or cut line: try the one before */ }
    }
    return { mtimeMs: st.mtimeMs }
  } finally { await fh.close().catch(() => {}) }
}

/**
 * A clone on a worker. The worker relays a `progress` event for each piece of the clone's own words and a `tool` event for each tool it
 * calls, so a clone in a long turn keeps producing events; an `error` event ends the turn. The primary drops events once read, and a drop
 * rewrites the file, so the file's change time is when the newest event arrived, and the tail only tells what kind it was.
 */
export function remoteActivity(tail: EventsTail | null, now: number): CloneActivity {
  if (!tail) return {}
  const at = Math.min(tail.mtimeMs, now)
  const over = tail.lastType === 'error'
  return { lastActivityAt: Math.round(at), working: !over && now - at <= WORKING_WINDOW_MS }
}
