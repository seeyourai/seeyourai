// The newest line of a thread, read from its end only.

import { isDeleteLine, isEditLine } from './edits.ts'
import { stripMarkdown } from '../lib/core/plain-words.ts'
import { readTail } from '../lib/core/transcript.ts'
import { spokenText } from '../journal/index.ts'
import { listSegmentsSync } from '../lib/core/segments.ts'
import { type ChatMessage, threadPath } from './store.ts'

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
  /** The message's id: what a "read up to here" names. */
  id?: string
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
    let m: Partial<ChatMessage> & { kind?: string; target?: unknown; system?: unknown }
    try {
      m = JSON.parse(l)
    } catch {
      continue
    }
    if (isDeleteLine(m)) { deleted.add(m.target); continue }
    if (isEditLine(m)) { if (!edited.has(m.target)) edited.set(m.target, m.text); continue }
    if (m.kind || (m.direction !== 'in' && m.direction !== 'out') || typeof m.text !== 'string') continue
    if (m.system === true) continue // the harness's line about a clone's start or end: no news
    if (typeof m.id === 'string' && deleted.has(m.id)) continue
    const msgText = m.direction === 'in' && typeof m.id === 'string' && edited.has(m.id) ? edited.get(m.id)! : m.text
    if (!st.last) {
      const spoken = spokenText(m.direction, msgText)
      const words = (m.direction === 'out' ? stripMarkdown(spoken) : spoken).replace(/\s+/g, ' ').trim()
      st.last = {
        direction: m.direction,
        text: words.length > LAST_CHAT_CHARS ? `${words.slice(0, LAST_CHAT_CHARS - 1)}…` : words,
        ts: typeof m.ts === 'string' ? m.ts : '',
        replies: 0,
        ...(typeof m.id === 'string' && m.id ? { id: m.id } : {}),
      }
    }
    if (m.direction === 'in') { st.done = true; return }
    st.last.replies++
  }
}
