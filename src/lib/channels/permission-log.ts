// A bot's permission prompts, as the web channel and the dashboard share them: one append-only
// file, `permissions.jsonl`, in the bot's web channel folder (channels/<bot>/web/, never a chat
// thread: limited sessions and apps can read threads, and a prompt names commands and files).
//
// Who writes what:
//   asked   the web channel, when Claude Code opens a tool permission prompt
//           (notifications/claude/channel/permission_request).
//   answer  the dashboard, when the owner taps Allow or Deny (commands/permission-routes.ts).
//   sent    the web channel, once it has handed that verdict to Claude Code.
//   closed  the web channel: a prompt of an earlier session (`restarted`), or one whose request id
//           this session has already used (`repeated-id`: Claude Code drops a channel verdict for
//           an id it has issued twice, so it can only be answered in the terminal). The dashboard
//           (channels/permission-reconcile.ts): a prompt the session's transcript shows was
//           answered somewhere else (`elsewhere`, with what the answer was when the transcript
//           says) or is no longer waiting (`gone`). Claude Code never tells a channel that.
//
// The state of a prompt is the fold of its lines: pending -> answered (allow|deny) -> sent, or
// pending|answered -> closed. A line that does not fit the state it finds is ignored, so the
// first answer wins and nothing undoes a sent or closed prompt. Each prompt is known by `pid`, a
// random 128-bit id; the 5-letter request id is Claude Code's, can repeat, and is never accepted
// from outside.
//
// The file is read from its end (READ_TAIL_BYTES), a line past MAX_LINE_BYTES is neither written
// nor read, and any line that is not one of the four is skipped.

import { appendFileSync, closeSync, fstatSync, openSync, readSync, statSync } from 'fs'

export const PERMISSIONS_FILE = 'permissions.jsonl'
/** How much of the file's end is read. */
export const READ_TAIL_BYTES = 512 * 1024
/** One line, at most. */
export const MAX_LINE_BYTES = 96 * 1024
export const MAX_TOOL = 200
export const MAX_DESCRIPTION = 4_000
export const MAX_PREVIEW = 64 * 1024
export const MAX_LABEL = 120

/** Claude Code's request id: five lowercase letters, no `l`. */
export const REQUEST_ID_RE = /^[a-km-z]{5}$/
/** Ours: 128 random bits in hex. */
export const PID_RE = /^[0-9a-f]{32}$/
/** Claude Code cuts a long value around this marker (2.1.211 and later). */
export const ELIDED_RE = /⋯ \d+ code points elided ⋯/
/** What we put where we cut a value ourselves. */
export const OUR_CUT = '⋯ cut here by seeyourai ⋯'

export type Behavior = 'allow' | 'deny'
export type CloseReason = 'restarted' | 'repeated-id' | 'elsewhere' | 'gone'

export interface AskedLine {
  t: 'asked'
  pid: string
  request_id: string
  session: string
  tool: string
  description: string
  input_preview: string
  elided: boolean
  askedAt: string
}
export interface AnsweredBy {
  surface: 'chat'
  /** The signed-in session's label (its device), when it has one. */
  label?: string
  at: string
}
export interface AnswerLine { t: 'answer'; pid: string; behavior: Behavior; by: AnsweredBy }
export interface SentLine { t: 'sent'; pid: string; at: string }
export interface ClosedLine { t: 'closed'; pid: string; reason: CloseReason; at: string; /** For `elsewhere`: what the answer was, when known. */ behavior?: Behavior }
export type PermissionLine = AskedLine | AnswerLine | SentLine | ClosedLine

export type PermissionState = 'pending' | 'answered' | 'sent' | 'closed'

export interface PermissionRecord {
  pid: string
  request_id: string
  session: string
  tool: string
  description: string
  input_preview: string
  elided: boolean
  askedAt: string
  state: PermissionState
  behavior?: Behavior
  answeredBy?: AnsweredBy
  sentAt?: string
  closed?: { reason: CloseReason; at: string; behavior?: Behavior }
}

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max
const time = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v))

/** One line of the file, or null when it is not one of the four (garbage, cut, too big, wrong shape). */
export function parsePermissionLine(line: string): PermissionLine | null {
  if (!line || line.length > MAX_LINE_BYTES) return null
  let v: Record<string, unknown>
  try {
    const p = JSON.parse(line)
    if (!p || typeof p !== 'object' || Array.isArray(p)) return null
    v = p
  } catch {
    return null
  }
  if (typeof v.pid !== 'string' || !PID_RE.test(v.pid)) return null
  switch (v.t) {
    case 'asked':
      if (typeof v.request_id !== 'string' || !REQUEST_ID_RE.test(v.request_id)) return null
      if (!str(v.session, 64) || !str(v.tool, MAX_TOOL) || !str(v.description, MAX_DESCRIPTION) || !str(v.input_preview, MAX_PREVIEW)) return null
      if (typeof v.elided !== 'boolean' || !time(v.askedAt)) return null
      return { t: 'asked', pid: v.pid, request_id: v.request_id, session: v.session, tool: v.tool, description: v.description, input_preview: v.input_preview, elided: v.elided, askedAt: v.askedAt }
    case 'answer': {
      if (v.behavior !== 'allow' && v.behavior !== 'deny') return null
      const by = v.by as Record<string, unknown> | null
      if (!by || typeof by !== 'object' || by.surface !== 'chat' || !time(by.at)) return null
      if (by.label !== undefined && !str(by.label, MAX_LABEL)) return null
      return { t: 'answer', pid: v.pid, behavior: v.behavior, by: { surface: 'chat', ...(by.label !== undefined ? { label: by.label as string } : {}), at: by.at } }
    }
    case 'sent':
      return time(v.at) ? { t: 'sent', pid: v.pid, at: v.at } : null
    case 'closed':
      if (v.reason !== 'restarted' && v.reason !== 'repeated-id' && v.reason !== 'elsewhere' && v.reason !== 'gone') return null
      if (v.behavior !== undefined && v.behavior !== 'allow' && v.behavior !== 'deny') return null
      return time(v.at) ? { t: 'closed', pid: v.pid, reason: v.reason, at: v.at, ...(v.behavior ? { behavior: v.behavior } : {}) } : null
    default:
      return null
  }
}

/** Every prompt the lines describe, in the order they were asked. Lines that do not fit are ignored. */
export function foldPermissions(lines: Iterable<string>): PermissionRecord[] {
  const byPid = new Map<string, PermissionRecord>()
  for (const raw of lines) {
    const l = parsePermissionLine(raw)
    if (!l) continue
    if (l.t === 'asked') {
      if (byPid.has(l.pid)) continue // a pid is asked once
      const { t: _, ...rest } = l
      byPid.set(l.pid, { ...rest, state: 'pending' })
      continue
    }
    const r = byPid.get(l.pid)
    if (!r) continue
    if (l.t === 'answer' && r.state === 'pending') Object.assign(r, { state: 'answered', behavior: l.behavior, answeredBy: l.by })
    else if (l.t === 'sent' && r.state === 'answered') Object.assign(r, { state: 'sent', sentAt: l.at })
    else if (l.t === 'closed' && (r.state === 'pending' || r.state === 'answered')) {
      Object.assign(r, { state: 'closed', closed: { reason: l.reason, at: l.at, ...(l.behavior ? { behavior: l.behavior } : {}) } })
      // Answered somewhere else first: an answer taken here but never handed over did not decide anything.
      if (l.reason === 'elsewhere' || l.reason === 'gone') { delete r.behavior; delete r.answeredBy }
    }
  }
  return [...byPid.values()]
}

/** What the dashboard shows: the prompts still waiting (oldest first), and the newest `n` of all. */
export function pendingAndRecent(records: PermissionRecord[], n = 20): { pending: PermissionRecord[]; recent: PermissionRecord[] } {
  return { pending: records.filter(r => r.state === 'pending'), recent: records.slice(-n).reverse() }
}

/** Cut `s` to `max` characters, keeping its start and end around our marker. */
export function clipMiddle(s: string, max: number): { text: string; cut: boolean } {
  if (s.length <= max) return { text: s, cut: false }
  const keep = Math.max(0, max - OUR_CUT.length - 2)
  const head = Math.ceil(keep / 2)
  return { text: `${s.slice(0, head)} ${OUR_CUT} ${s.slice(s.length - (keep - head))}`, cut: true }
}

/** The `asked` line for a request from Claude Code, its fields cut to size; null when it has no valid request id or tool. */
export function askedLine(p: unknown, o: { pid: string; session: string; at: Date }): AskedLine | null {
  const q = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
  if (typeof q.request_id !== 'string' || !REQUEST_ID_RE.test(q.request_id)) return null
  if (typeof q.tool_name !== 'string' || !q.tool_name) return null
  const desc = clipMiddle(typeof q.description === 'string' ? q.description : '', MAX_DESCRIPTION)
  const prev = clipMiddle(typeof q.input_preview === 'string' ? q.input_preview : '', MAX_PREVIEW)
  return {
    t: 'asked',
    pid: o.pid,
    request_id: q.request_id,
    session: o.session.slice(0, 64),
    tool: clipMiddle(q.tool_name, MAX_TOOL).text,
    description: desc.text,
    input_preview: prev.text,
    // What the person is asked to approve is not all there: they must see that before Allow.
    elided: prev.cut || ELIDED_RE.test(prev.text),
    askedAt: o.at.toISOString(),
  }
}

/** The last `max` bytes of a file as whole lines (a line cut at the start is dropped); [] when there is no file. */
export function readTail(file: string, max = READ_TAIL_BYTES): string[] {
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return []
  }
  try {
    const size = fstatSync(fd).size
    const start = Math.max(0, size - max)
    const buf = Buffer.alloc(size - start)
    let got = 0
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, start + got)
      if (n <= 0) break
      got += n
    }
    const lines = buf.subarray(0, got).toString('utf8').split('\n')
    if (start > 0) lines.shift() // began inside a line
    return lines.filter(l => l.trim())
  } finally {
    closeSync(fd)
  }
}

/** Append one line. Refuses a line past MAX_LINE_BYTES (it would be unreadable anyway). */
export function appendPermissionLine(file: string, line: PermissionLine): void {
  const text = JSON.stringify(line)
  if (Buffer.byteLength(text) > MAX_LINE_BYTES) throw new Error('permission record too large')
  appendFileSync(file, text + '\n', { mode: 0o600 })
}

/** Lines that describe `records` as they are now: for rewriting a file that has grown. */
export function linesOf(records: PermissionRecord[]): PermissionLine[] {
  const out: PermissionLine[] = []
  for (const r of records) {
    out.push({ t: 'asked', pid: r.pid, request_id: r.request_id, session: r.session, tool: r.tool, description: r.description, input_preview: r.input_preview, elided: r.elided, askedAt: r.askedAt })
    if (r.behavior && r.answeredBy) out.push({ t: 'answer', pid: r.pid, behavior: r.behavior, by: r.answeredBy })
    if (r.state === 'sent' && r.sentAt) out.push({ t: 'sent', pid: r.pid, at: r.sentAt })
    if (r.state === 'closed' && r.closed) out.push({ t: 'closed', pid: r.pid, reason: r.closed.reason, at: r.closed.at, ...(r.closed.behavior ? { behavior: r.closed.behavior } : {}) })
  }
  return out
}

/** The file's folded state, read again only when its size or time moves (a poll every few seconds is then a stat). */
const foldCache = new Map<string, { sig: string; records: PermissionRecord[] }>()
export function foldedFile(file: string): PermissionRecord[] {
  let sig = 'none'
  try {
    const st = statSync(file)
    sig = `${st.size}:${st.mtimeMs}:${st.ino}`
  } catch { /* no file: no prompts */ }
  const hit = foldCache.get(file)
  if (hit?.sig === sig) return hit.records
  const records = sig === 'none' ? [] : foldPermissions(readTail(file))
  foldCache.set(file, { sig, records })
  return records
}
