// How did the turn that took up a web message end? Read from the bot's Claude Code transcript, by the
// web channel server (channels/web/server.ts), which notes it in receipts.jsonl
// (src/lib/channels/chat-receipts.ts, stage "ended").
//
// A watch starts when the message is seen picked up (./web-picked-up.ts): its record in the
// transcript is where the turn is. From there, the first of these, in Claude Code's own records
// (the same shapes lib/bot/schedule-runs.ts reads for a scheduled run):
//   finished  an assistant record with stop_reason end_turn, or the turn's turn_duration after an answer
//   stopped   a user record "[Request interrupted …": Esc, from the dashboard's Stop or the terminal
//   failed    an assistant record with an error, then the turn is over (turn_duration, or the next turn)
//   lost      the next turn began with no end of this one, or the session moved to another transcript
//   unknown   the watch gave up: the record was not found, or nothing ended it for WATCH_MAX_MS
// A message taken up mid-turn (a queued command) ends with the turn it joined.
//
// Bounded: one read of what was added since the last look, only whole lines, and a watch ends.
// Nothing of the text is kept: only times and one word.

import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { assistantTurnFromRecord } from './auth-health.ts'
import { pickedUpId, PICKED_UP_TAIL_BYTES } from './web-picked-up.ts'
import type { TurnEndStored } from '../channels/chat-receipts.ts'

/** A turn not ended this long after its start is let go, as `unknown`. */
export const WATCH_MAX_MS = 4 * 3_600_000
/** A server started again looks this far back in the transcript for a turn it watched before. */
export const ADOPT_TAIL_BYTES = 16 * 1024 * 1024
/** Messages that waited together are put into one turn, a moment apart (as schedule-runs.ts). */
const TOGETHER_MS = 5000
/** At most this much is read in one look; the rest on the next. */
const READ_MAX = 4 * 1024 * 1024

export interface EndWatch {
  id: string
  thread: string
  /** The transcript it is read from (null: not chosen yet). */
  file: string | null
  /** The next byte to read. */
  offset: number
  /** The read began mid-file: the first line is a fragment. */
  cut: boolean
  /** How far back the first look reads. */
  tail: number
  /** When the message was picked up, ms (from its receipt): the fallback end of a turn found lost. */
  pickedUp: number
  /** Its pick-up record was read: when. */
  here?: number
  /** The newest record after it, ms. */
  last?: number
  answered: boolean
  /** An error ended the answer: when. */
  badAt?: number
}

export interface TurnEndFound { how: TurnEndStored; at: number }

export function newWatch(id: string, thread: string, pickedUp: number, o: { adopted?: boolean } = {}): EndWatch {
  return { id, thread, file: null, offset: 0, cut: false, tail: o.adopted ? ADOPT_TAIL_BYTES : PICKED_UP_TAIL_BYTES, pickedUp, answered: false }
}

type Rec = Record<string, any>
const time = (r: Rec): number => Date.parse(String(r.timestamp ?? '')) || 0
const texts = (c: unknown): string[] =>
  typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text as string) : []
const hasToolResult = (c: unknown) => Array.isArray(c) && c.some(x => x?.type === 'tool_result')
const isInterruption = (r: Rec) => r.type === 'user' && texts(r.message?.content).some(t => /^\[Request interrupted/.test(t))
/** A user record that begins a turn: not a tool's result, an interruption, a summary. */
const beginsTurn = (r: Rec) => r.type === 'user' && !hasToolResult(r.message?.content) && !isInterruption(r) && !r.isCompactSummary && !!(r.origin || r.promptSource)

/** Read whole lines of the transcript into the watch; the end of the turn when they show it. */
export function feedLines(w: EndWatch, text: string): TurnEndFound | null {
  const lines = text.split('\n')
  for (const line of lines) {
    if (!line) continue
    if (w.here === undefined && !line.includes(w.id)) continue
    let r: Rec
    try { r = JSON.parse(line) } catch { continue }
    if (!r || typeof r !== 'object' || r.isSidechain) continue
    const t = time(r)
    if (w.here === undefined) {
      if (pickedUpId(r) === w.id) { w.here = t || w.pickedUp; w.last = w.here }
      continue
    }
    const end = (how: TurnEndStored, at: number): TurnEndFound => ({ how, at: at || w.last || w.here! })
    if (r.type === 'assistant') {
      const err = assistantTurnFromRecord(r)?.error
      w.answered = true
      if (err) w.badAt = t || w.last
      else if (r.message?.stop_reason === 'end_turn') return end('finished', t)
    } else if (isInterruption(r)) return end('stopped', t)
    else if (r.type === 'system' && r.subtype === 'turn_duration' && (w.answered || w.badAt !== undefined)) return end(w.badAt !== undefined ? 'failed' : 'finished', t)
    else if (beginsTurn(r) && pickedUpId(r) !== w.id && (w.answered || w.badAt !== undefined || t - w.here > TOGETHER_MS)) {
      // The next turn: this one ended without saying so. Its end is the last that was seen of it.
      return w.badAt !== undefined ? end('failed', w.badAt) : end('lost', w.last ?? t)
    }
    if (t) w.last = Math.max(w.last ?? 0, t)
  }
  return null
}

export interface WatchIo {
  /** The bot's newest transcript, read once per look. */
  active: string | null
  size: (file: string) => number
  read: (file: string, from: number, len: number) => Buffer | null
  now: number
}

/** Read what is new in the watch's transcript: the turn's end when it shows, else null (look again later). */
export function lookAtWatch(w: EndWatch, io: WatchIo): TurnEndFound | null {
  if (w.file === null) {
    if (!io.active) return io.now - w.pickedUp > WATCH_MAX_MS ? { how: 'unknown', at: io.now } : null
    w.file = io.active
    w.offset = Math.max(0, io.size(w.file) - w.tail)
    w.cut = w.offset > 0
  }
  const size = io.size(w.file)
  if (size < w.offset) { w.offset = 0; w.cut = false } // the file was rewritten
  while (w.offset < size) {
    const buf = io.read(w.file, w.offset, Math.min(READ_MAX, size - w.offset))
    if (!buf?.length) break
    let nl = buf.lastIndexOf(0x0a)
    if (nl < 0) {
      if (buf.length < READ_MAX) break // a line still being written
      nl = buf.length - 1 // one huge line: skip it
    }
    let text = buf.toString('utf8', 0, nl)
    w.offset += nl + 1
    if (w.cut) { text = text.slice(text.indexOf('\n') + 1 || text.length); w.cut = false }
    const found = feedLines(w, text)
    if (found) return found
  }
  if (w.here === undefined) {
    // Its record is not in what was read: the turn is in some other session's transcript, or too far back to tell.
    return w.tail === ADOPT_TAIL_BYTES ? { how: 'lost', at: w.pickedUp } : { how: 'unknown', at: io.now }
  }
  if (io.active && io.active !== w.file) {
    // The session went on in another transcript: this one has all of the turn there is.
    return w.badAt !== undefined ? { how: 'failed', at: w.badAt } : { how: 'lost', at: w.last ?? w.here }
  }
  if (io.now - w.here > WATCH_MAX_MS) return { how: 'unknown', at: io.now }
  return null
}

/** The real file system for lookAtWatch. Never throws. */
export const fsWatchIo = (active: string | null, now = Date.now()): WatchIo => ({
  active,
  now,
  size: f => { try { return statSync(f).size } catch { return 0 } },
  read: (f, from, len) => {
    let fd: number | undefined
    try {
      fd = openSync(f, 'r')
      const buf = Buffer.allocUnsafe(len)
      return buf.subarray(0, readSync(fd, buf, 0, len, from))
    } catch {
      return null
    } finally {
      if (fd !== undefined) try { closeSync(fd) } catch { /* closed */ }
    }
  },
})
