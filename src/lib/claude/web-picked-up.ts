// Which web-chat messages has the bot picked up? Read from the bot's Claude Code transcript.
//
// A web message reaches the session as `<channel source="web" id="<id>" …>`. Claude Code records it
// three ways (measured on real transcripts): a `queue-operation` "enqueue" the moment it arrives
// (even when the bot is busy: this only says it is waiting), then, when the bot takes it up, a
// `user` record (the bot was idle: a turn starts) or an `attachment` of type `queued_command` (the
// bot was mid-turn and the message was folded into that turn). Only the last two count: the record
// IS the bot starting on it, and its timestamp is the time.
//
// Bounded: one tail of one file, only lines that mention a wanted id are parsed.

import { readTailBytes, activeTranscript } from '../core/transcript.ts'

/** How much of the end of the transcript one look reads. */
export const PICKED_UP_TAIL_BYTES = 1024 * 1024

type Rec = Record<string, any>

/** The prompt text of a record that means "the bot took this up" (user, or a mid-turn queued command); '' for anything else. */
function takenUp(r: Rec): string {
  if (!r || r.isSidechain) return ''
  const textOf = (c: unknown): string => {
    if (typeof c === 'string') return c
    if (!Array.isArray(c) || c.some(b => b?.type === 'tool_result')) return ''
    return c.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text as string).join('\n')
  }
  if (r.type === 'user') return textOf(r.message?.content)
  if (r.type === 'attachment' && r.attachment?.type === 'queued_command') return textOf(r.attachment.prompt)
  return ''
}

const OPEN = /^\s*<channel source="web"((?:\s+[A-Za-z_][\w.:-]*="[^"]*")*)\s*>/
// A message typed into the session (inject delivery) of over 800 characters or 3 lines is recorded inside
// Claude Code's paste wrapper (2.1.333; chat/reply-fallback.ts reads it the same way). With the notes
// the note picker adds (NOTE_PICKER=show), most typed messages are.
const PASTED = /^\s*<pasted_content id="[^"<>]*">\s*/

/** The id of the web message a transcript record says the bot took up, or '' for any other record. */
export function pickedUpId(r: Rec): string {
  const t = takenUp(r)
  const p = PASTED.exec(t)
  const m = OPEN.exec(p ? t.slice(p[0].length) : t)
  return (m && /\sid="([^"]*)"/.exec(m[1]!)?.[1]) || ''
}

/** For each wanted id found in `chunk` (lines of a transcript), the ISO time its record was written. */
export function parsePickedUp(chunk: Buffer | string, wanted: ReadonlySet<string>, cut = false): Map<string, string> {
  const out = new Map<string, string>()
  if (!wanted.size) return out
  const lines = (typeof chunk === 'string' ? chunk : chunk.toString('utf8')).split('\n')
  if (cut) lines.shift() // a fragment
  for (const line of lines) {
    if (!line.includes('<channel source=\\"web\\"')) continue
    let r: Rec
    try { r = JSON.parse(line) } catch { continue }
    const id = pickedUpId(r)
    if (!id || !wanted.has(id) || out.has(id)) continue
    const at = Date.parse(String(r.timestamp ?? ''))
    if (Number.isFinite(at)) out.set(id, new Date(at).toISOString())
  }
  return out
}

/** The wanted ids the bot in `botDir` has picked up, from the end of its newest transcript. Never throws. */
export function readPickedUp(botDir: string, wanted: ReadonlySet<string>, o: { root?: string; tailBytes?: number } = {}): Map<string, string> {
  try {
    if (!wanted.size) return new Map()
    const file = activeTranscript(botDir, o.root)
    const tail = file && readTailBytes(file, o.tailBytes ?? PICKED_UP_TAIL_BYTES)
    return tail ? parsePickedUp(tail.bytes, wanted, tail.truncated) : new Map()
  } catch {
    return new Map()
  }
}
