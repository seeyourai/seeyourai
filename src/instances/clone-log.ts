import { localTime } from '../lib/core/dates.ts'

// What a clone's thread with the owner looks like to its original agent (`seeyourai instance show`, `list --last`).
// Pure: a message list in, plain lines out. A clone's words are data, so each is cut to one short line of plain text.

/** The part of a thread line this needs (chat/store.ts ChatMessage). */
export interface CloneLogMessage { direction: 'in' | 'out'; text: string; ts: string; side?: 'to-original' | 'from-original' | 'note'; ask?: true; person?: string }

export const LOG_DEFAULT = 20
export const LOG_MAX = 200
const LINE_MAX = 600

const oneLine = (s: string, max: number): string => {
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** Who said it: the person (`you`, or their name), the clone, or the original on a side message. */
export function cloneSpeaker(m: CloneLogMessage, clone: string, original: string): string {
  if (m.side === 'to-original') return `${clone} to ${original}${m.ask ? ' (question)' : ''}`
  if (m.side === 'note') return `${clone} (note)`
  if (m.side === 'from-original') return `${original} to ${clone}`
  return m.direction === 'in' ? (m.person || 'owner') : clone
}

/** `2026-12-14 04:05 EST  helperbot-clone to helperbot: text`, the time in this computer's zone (or `tz`), as `job status` prints it. */
export function cloneLogLine(m: CloneLogMessage, clone: string, original: string, max = LINE_MAX, tz?: string): string {
  const t = Date.parse(m.ts)
  const when = Number.isFinite(t) ? localTime(t, tz) : '?'
  return `${when}  ${cloneSpeaker(m, clone, original)}: ${oneLine(m.text, max)}`
}

/** The last `n` lines, oldest first; empty text is skipped. */
export function cloneLog(messages: readonly CloneLogMessage[], clone: string, original: string, n: number, tz?: string): string[] {
  return messages.filter(m => m.text?.trim()).slice(-n).map(m => cloneLogLine(m, clone, original, LINE_MAX, tz))
}

/** The newest line only, short, for `instance list --last`; '' when the thread is empty. */
export function cloneLastLine(messages: readonly CloneLogMessage[], clone: string, original: string, tz?: string): string {
  const m = [...messages].reverse().find(x => x.text?.trim())
  return m ? cloneLogLine(m, clone, original, 100, tz) : ''
}
