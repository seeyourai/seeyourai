// A LOCAL CLONE'S PLAIN-TEXT REPLIES reach its chat thread through Claude Code's Stop hook.
//
// The clone answers the owner in its own turn output, which stays in the pane. When a turn ends, Claude Code runs the
// hook this file builds (`seeyourai internal clone-reply --dir <bridge>`), which gets {transcript_path, ...} as JSON on
// stdin, takes the assistant text of the turn that just ended, and sends it as a `reply` call through the clone's bridge
// folder (the same channel its note, mail and done calls use). The service posts it to the thread as the clone.
//
// TODO: Codex, Grok and Antigravity clones have no Stop hook wired here; their plain text stays in the pane (their header
// still tells them to use the note call for anything the owner must see).

import { openSync, fstatSync, readSync, closeSync } from 'node:fs'

/** The longest reply posted to a thread; more is cut. */
export const REPLY_MAX = 4000
const CUT = '… (cut)'

/** A reply cut to the cap, trimmed; empty when there is nothing to say. */
export function capReply(text: string): string {
  const t = text.trim()
  return t.length > REPLY_MAX ? `${t.slice(0, REPLY_MAX - CUT.length)}${CUT}` : t
}

type Block = { type?: unknown; text?: unknown }
const blocksOf = (content: unknown): Block[] => (Array.isArray(content) ? content.filter((b): b is Block => !!b && typeof b === 'object') : [])

/** Is this transcript line a message the person typed (a user line that is not only tool results)? */
function isTyped(line: Record<string, unknown>): boolean {
  // isMeta lines are context Claude Code added itself (hook output, caveats), not something the person typed.
  if (line.type !== 'user' || line.isSidechain === true || line.isMeta === true) return false
  const content = (line.message as { content?: unknown } | undefined)?.content
  if (typeof content === 'string') return content.trim() !== ''
  return blocksOf(content).some(b => b.type !== 'tool_result')
}

/**
 * The assistant's text of the last turn of a Claude Code transcript (JSONL): every text block after the last message the
 * person typed, joined by blank lines. Tool calls, thinking and tool results are left out. '' when the turn said nothing.
 */
export function lastTurnText(jsonl: string): string {
  const lines: Record<string, unknown>[] = []
  for (const raw of jsonl.split('\n')) {
    if (!raw.trim()) continue
    try { const v = JSON.parse(raw) as unknown; if (v && typeof v === 'object' && !Array.isArray(v)) lines.push(v as Record<string, unknown>) } catch { /* a half-written line */ }
  }
  let from = 0
  for (let i = lines.length - 1; i >= 0; i--) if (isTyped(lines[i]!)) { from = i + 1; break }
  const parts: string[] = []
  for (const l of lines.slice(from)) {
    if (l.type !== 'assistant' || l.isSidechain === true) continue
    const content = (l.message as { content?: unknown } | undefined)?.content
    if (typeof content === 'string') { if (content.trim()) parts.push(content.trim()); continue }
    for (const b of blocksOf(content)) if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) parts.push(b.text.trim())
  }
  return parts.join('\n\n')
}

const shq = (v: string): string => `'${v.replace(/'/g, `'\\''`)}'`

/** The `--settings` JSON that adds the Stop hook to a clone's Claude Code. */
export function stopHookSettings(o: { selfRun: readonly string[]; bridgeDir: string }): string {
  const command = `${o.selfRun.map(shq).join(' ')} internal clone-reply --dir ${shq(o.bridgeDir)}`
  return JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command, timeout: 30 }] }] } })
}

/** Where a transcript is read from: its size, and `len` bytes at `pos`. Injected in tests so the bytes read can be counted. */
export type TranscriptReader = { size: number; read: (pos: number, len: number) => Buffer; close?: () => void }

/** A reader over a real file. */
export function fileReader(path: string): TranscriptReader {
  const fd = openSync(path, 'r')
  return {
    size: fstatSync(fd).size,
    read: (pos, len) => { const b = Buffer.alloc(len); const n = readSync(fd, b, 0, len, pos); return b.subarray(0, n) },
    close: () => closeSync(fd),
  }
}

export const TURN_CHUNK_BYTES = 256 * 1024
/** The most of a transcript read for one turn; a longer turn is cut at this. */
export const TURN_READ_CAP = 4 * 1024 * 1024
export const TURN_CUT_NOTE = '… (the start of this turn was cut)\n\n'

/**
 * The assistant text of a transcript's last turn, read from the END in chunks until the last typed user message, so a
 * transcript of any size costs only the size of its last turn. At most `cap` bytes are read; a turn longer than that is sent
 * from what was gathered, with a note that its start was cut. Same text as `lastTurnText(wholeFile)` otherwise.
 */
export function readLastTurnText(r: TranscriptReader, o: { chunk?: number; cap?: number } = {}): string {
  const chunk = o.chunk ?? TURN_CHUNK_BYTES
  const cap = o.cap ?? TURN_READ_CAP
  let pos = r.size
  let read = 0
  let carry: Buffer = Buffer.alloc(0) // the start of the earliest line gathered so far, possibly partial
  const after: string[] = [] // complete lines after the last typed message, newest chunk first (each chunk's lines in order)
  let found = false
  while (pos > 0 && !found && read < cap) {
    const len = Math.min(chunk, pos, cap - read)
    pos -= len
    read += len
    const buf = Buffer.concat([r.read(pos, len), carry])
    const nl = pos > 0 ? buf.indexOf(10) : -1
    carry = nl < 0 ? (pos > 0 ? buf : Buffer.alloc(0)) : buf.subarray(0, nl)
    if (pos > 0 && nl < 0) continue
    const lines = buf.subarray(nl + 1).toString('utf8').split('\n')
    let keep = 0
    for (let i = lines.length - 1; i >= 0; i--) {
      const raw = lines[i]!
      if (!raw.trim()) continue
      try { const v = JSON.parse(raw) as unknown; if (v && typeof v === 'object' && !Array.isArray(v) && isTyped(v as Record<string, unknown>)) { keep = i + 1; found = true; break } } catch { /* half-written */ }
    }
    after.unshift(lines.slice(keep).join('\n'))
  }
  // Out of cap with a partial first line pending: that line is dropped (it is not whole).
  const text = lastTurnText(after.join('\n'))
  return !found && pos > 0 && text ? TURN_CUT_NOTE + text : text
}

/** The last turn's text of the transcript file at `path`, read from its end. */
export function readTranscriptTurn(path: string): string {
  const r = fileReader(path)
  try { return readLastTurnText(r) } finally { r.close?.() }
}
