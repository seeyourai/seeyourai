// Was a waiting permission prompt answered somewhere else? Claude Code never says: when the
// owner taps Allow in the terminal (or another channel answers first), it just carries on, and
// the card in the web chat would keep offering buttons for a prompt that is gone.
//
// The signal is the session's own transcript, not the screen. A tool call is written to it
// (a `tool_use` with the tool's name and input) before its prompt opens, and the answer, from
// whoever gave it, is the `tool_result` for that call: a real result when it was allowed, an
// error saying the user did not want it when it was denied. That is an exact record of what
// happened and when, it needs no tmux, and it cannot be fooled by a screen that redraws or a
// dialog that looks alike. A screen test can only say "no dialog now" (also true while the bot
// restarts or the pane scrolls); the transcript says which call got which answer. When no call
// can be matched we say nothing, and the card stays: a card that stays is safe, because the
// daemon still refuses an answer the session already used.
//
// What counts, for a prompt asked at T:
//   - a tool_use of the same tool whose input matches the prompt's, written no earlier than a
//     minute before T, and a tool_result for it written at or after T: answered elsewhere,
//     `allow` unless the result says the user refused; or
//   - a "[Request interrupted by user" record after T and no result for a matched call: gone.
// A result older than T is a past call of the same command, never the answer.

import { activeTranscript, projectsRoot, readTailBytes } from '../claude/transcript.ts'
import {
  appendPermissionLine, foldedFile, PERMISSIONS_FILE, type Behavior, type PermissionRecord,
} from './permission-log.ts'
import { statSync } from 'fs'
import { join } from 'path'

/** How much of the end of the transcript one look reads. */
export const RECONCILE_TAIL_BYTES = 1024 * 1024
/** A tool call may be written this long before the prompt that asks about it. */
const CALL_BEFORE_MS = 60_000

/** What the transcript says of one prompt. */
export type Resolution = { reason: 'elsewhere'; behavior?: Behavior } | { reason: 'gone' }

type Rec = Record<string, any>

/**
 * What a tool_result says when the user refused (Claude Code's own wording). It must be how the
 * whole result BEGINS: a command that fails and prints "user rejected" is still the command's output.
 */
const REFUSED_RE = /^\s*(the user doesn't want to (proceed|take this action)|the tool use was rejected|permission to use [^\n]{1,200}? has been denied(\.|\s*$))/i
const INTERRUPT_RE = /^\s*\[Request interrupted by user/

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(b => (typeof b?.text === 'string' ? b.text : '')).join('\n')
}

/** Keys sorted all the way down, so two spellings of one input compare equal. */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v as object).sort().map(k => `${JSON.stringify(k)}:${canon((v as Rec)[k])}`).join(',')}}`
  return JSON.stringify(v)
}

/** Does this tool call's input read as the prompt's? The preview is the input as JSON; a long one has a value cut in the middle, so a cut one matches by its start. */
function sameInput(input: unknown, preview: string, elided: boolean): boolean {
  try {
    if (canon(JSON.parse(preview)) === canon(input)) return true
  } catch { /* not whole JSON */ }
  if (!elided && !preview.includes('⋯')) return false
  const head = preview.split('⋯')[0]!.trim().slice(0, 200)
  return head.length > 0 && (JSON.stringify(input) ?? '').startsWith(head)
}

/** Progress record kinds that mean the tool itself is executing. */
const EXEC_PROGRESS = new Set(['bash_progress', 'mcp_progress'])

type Asked = Pick<PermissionRecord, 'tool' | 'input_preview' | 'elided' | 'askedAt'>
interface Call { id: string; name: string; input: unknown; at: number; msg: string }
interface Seen {
  calls: Call[]
  /** tool_use id -> its first result: when written, and whether it reads as a refusal. */
  results: Map<string, { at: number; refused: boolean }>
  /** tool_use id -> when a progress record for it was written (it was running). */
  progress: Map<string, number[]>
  /** Times of assistant records, with the message each belongs to. */
  assistant: { at: number; msg: string }[]
  interrupts: number[]
}

function scan(chunk: Buffer | string, cut: boolean): Seen {
  const seen: Seen = { calls: [], results: new Map(), progress: new Map(), assistant: [], interrupts: [] }
  const lines = (typeof chunk === 'string' ? chunk : chunk.toString('utf8')).split('\n')
  if (cut) lines.shift()
  for (const line of lines) {
    if (!line) continue
    let r: Rec
    try { r = JSON.parse(line) } catch { continue }
    if (!r || r.isSidechain) continue
    const at = Date.parse(String(r.timestamp ?? ''))
    if (!Number.isFinite(at)) continue
    if (r.type === 'progress') {
      // Only a tool RUNNING counts; a hook's progress says nothing about the call.
      if (!EXEC_PROGRESS.has(String(r.data?.type))) continue
      const id = r.parentToolUseID ?? r.toolUseID
      if (typeof id === 'string') seen.progress.set(id, [...(seen.progress.get(id) ?? []), at])
      continue
    }
    const content = r.message?.content
    if (!Array.isArray(content)) continue
    if (r.type === 'assistant') seen.assistant.push({ at, msg: String(r.message?.id ?? r.uuid ?? '') })
    for (const b of content) {
      if (r.type === 'assistant' && b?.type === 'tool_use' && typeof b.id === 'string') {
        seen.calls.push({ id: b.id, name: String(b.name), input: b.input, at, msg: String(r.message?.id ?? r.uuid ?? '') })
      } else if (r.type === 'user' && b?.type === 'tool_result' && typeof b.tool_use_id === 'string') {
        if (!seen.results.has(b.tool_use_id)) seen.results.set(b.tool_use_id, { at, refused: b.is_error === true && REFUSED_RE.test(textOf(b.content)) })
      } else if (r.type === 'user' && b?.type === 'text' && INTERRUPT_RE.test(String(b.text))) {
        seen.interrupts.push(at)
      }
    }
  }
  return seen
}

/**
 * The answer to each of several prompts, from the lines of the session's transcript (by `pid`).
 * Each prompt is bound to ONE tool call, the newest that matches and has no result from before the
 * prompt, and a call serves one prompt only, so two prompts for one command (parallel calls, or the
 * same command asked twice) are each closed by their own call.
 */
export function resolutions(recs: (Asked & { pid: string })[], chunk: Buffer | string, cut = false): Map<string, Resolution> {
  const out = new Map<string, Resolution>()
  const seen = scan(chunk, cut)
  const taken = new Set<string>()
  const ordered = [...recs].sort((x, y) => Date.parse(x.askedAt) - Date.parse(y.askedAt))
  for (const rec of ordered) {
    const asked = Date.parse(rec.askedAt)
    if (!Number.isFinite(asked)) continue
    const mine = seen.calls
      .filter(c => c.name === rec.tool && !taken.has(c.id)
        && c.at >= asked - CALL_BEFORE_MS && c.at <= asked + 5 * 60_000
        && sameInput(c.input, rec.input_preview, rec.elided))
      // A call that already had its result before the prompt is an older call of the same command.
      .filter(c => { const res = seen.results.get(c.id); return !res || res.at >= asked })
      .sort((x, y) => x.at - y.at)
    // First come, first served: prompts are taken in the order asked, each gets the OLDEST call still free
    // (identical parallel calls are asked in call order); one written a moment after the prompt only if none earlier.
    const call = mine.find(c => c.at <= asked + 250) ?? mine[0]
    if (!call) continue
    taken.add(call.id)
    const res = seen.results.get(call.id)
    if (res) { out.set(rec.pid, { reason: 'elsewhere', behavior: res.refused ? 'deny' : 'allow' }); continue }
    // No result yet: it may still be running. Running at all, or the bot going on to a later turn, means it was let through.
    const ran = (seen.progress.get(call.id) ?? []).some(t => t >= asked)
    const moved = seen.assistant.some(a => a.at > asked && a.msg !== call.msg && a.at > call.at)
    if (ran || moved) { out.set(rec.pid, { reason: 'elsewhere', behavior: 'allow' }); continue }
    if (seen.interrupts.some(t => t >= asked)) out.set(rec.pid, { reason: 'gone' })
  }
  return out
}

/** The answer to one prompt, from lines of the session's transcript; null when it is not (visibly) answered. */
export function resolutionIn(rec: Asked, chunk: Buffer | string, cut = false): Resolution | null {
  return resolutions([{ ...rec, pid: 'one' }], chunk, cut).get('one') ?? null
}

export interface ReconcileOpts {
  /** Where Claude Code keeps transcripts (tests point it at a temp folder). */
  projects?: string
  now?: () => Date
}

/**
 * Close, in the file, each prompt still waiting (or answered here but not handed over) that the
 * transcript shows was answered elsewhere. Returns the records as they are after. Never throws:
 * with no transcript, nothing changes. `botDir` is the bot's working folder.
 */
export function reconcilePermissions(chatDir: string, botDir: string, o: ReconcileOpts = {}): PermissionRecord[] {
  const file = join(chatDir, PERMISSIONS_FILE)
  let records: PermissionRecord[] = []
  try {
    records = foldedFile(file)
    const open = records.filter(r => r.state === 'pending' || r.state === 'answered')
    if (!open.length) return records
    const t = activeTranscript(botDir, o.projects ?? projectsRoot())
    if (!t) return records
    // The same transcript, unchanged since the last look, says the same thing.
    let sig = ''
    try { const st = statSync(t); sig = `${t}:${st.size}:${st.mtimeMs}:${open.map(r => r.pid).join(',')}` } catch { return records }
    if (looked.get(file) === sig) return records
    const tail = readTailBytes(t, RECONCILE_TAIL_BYTES)
    if (!tail) return records
    looked.set(file, sig)
    const found = resolutions(open, tail.bytes, tail.truncated)
    if (!found.size) return records
    const at = (o.now ?? (() => new Date()))().toISOString()
    for (const [pid, res] of found) {
      appendPermissionLine(file, { t: 'closed', pid, reason: res.reason, at, ...(res.reason === 'elsewhere' && res.behavior ? { behavior: res.behavior } : {}) })
    }
    records = foldedFile(file)
  } catch { /* unknown is never a failure */ }
  return records
}

/** The last transcript state looked at, per permissions file. */
const looked = new Map<string, string>()
