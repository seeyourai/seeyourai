// A JOB'S TERMINAL: what a person at the job's own screen would have seen, as plain lines. The shapes and the words only,
// free of Node, so the worker (terminal-feed.ts), the computer that keeps it (terminal-store.ts), the CLI and the
// dashboard's page read one definition.
//
// Text only, always: no colours, no escape codes, never HTML. A job's output is somebody else's words.

/** What happened, with when. `id` ties a command (or another tool) to its end. */
export type TerminalEntry =
  /** The agent's own words. */
  | { k: 'say'; at: number; text: string }
  /** The owner's words, while they have taken the job over. */
  | { k: 'owner'; at: number; text: string }
  /** A command, as typed. */
  | { k: 'cmd'; at: number; id: string; text: string }
  /** Another tool, in one line ("Read src/login.ts"). */
  | { k: 'tool'; at: number; id: string; text: string }
  /** The end of a command or tool: its output's start, its end when the middle was left out, and how much that was (characters). */
  | { k: 'done'; at: number; id: string; text?: string; tail?: string; left?: number; failed?: true }
  /** A file edit: where, lines added and removed. */
  | { k: 'edit'; at: number; path: string; add: number; del: number }
  /** The computer that runs the job speaking (setup steps, a stopped command). */
  | { k: 'note'; at: number; text: string }

/** What the job is doing right now. */
export interface RunningTool {
  id: string
  text: string
  /** When it started. */
  at: number
  /** A command whose processes can be ended alone. */
  stop?: true
  /** Why the last try to stop it did not work. */
  why?: string
}

/** GET /api/jobs/<id>/terminal. Times are this computer's clock; `now` is that clock when it answered. */
export interface TerminalPage {
  entries: TerminalEntry[]
  /** Ask for entries after this number next. */
  next: number
  /** There is more after `next` already. */
  more: boolean
  /** Entries before the first one here exist, or existed and were dropped for size. */
  earlier: boolean
  running: RunningTool[]
  now: number
  /** This caller may stop the running command and take the job over (the owner's signed-in session). */
  mayStop: boolean
}

export const TERMINAL_LIMITS = {
  /** Of one command's output: this much of its start and of its end (characters). */
  head: 6_000,
  tail: 10_000,
  /** One command as typed, and one thing the agent says. */
  command: 4_000,
  say: 20_000,
  /** A line about another tool, a path, a note. */
  line: 500,
  /** Kept per job on the computer that started it (bytes); over it the oldest go, down to `keepBytes`. */
  jobBytes: 2 * 1024 * 1024,
  keepBytes: 1536 * 1024,
  /** Of the entries in one request, either way (bytes). */
  batchBytes: 256 * 1024,
  /** Waiting on the worker while the connection is slow or gone (bytes); over it the oldest go. */
  queueBytes: 512 * 1024,
  running: 20,
} as const

/** A command with no output for this long is said to look stuck. */
export const QUIET_MS = 5 * 60_000

/** A tool call's id, as the page may name it: never a process id. */
export const TOOL_CALL_ID_RE = /^[A-Za-z0-9_-]{1,100}$/

/** Text as a terminal without colours shows it: escape codes gone, a line redrawn with carriage returns once, no other control or direction-changing character. */
export function plainTerminalText(s: string): string {
  return s
    // eslint-disable-next-line no-control-regex
    .replace(/(?:\x1b[\]PX^_]|[\x90\x9d\x98\x9e\x9f])[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c)?/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]?/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b[ -/]*[0-~]?/g, '')
    .replace(/(?<!\r)\r+\n/g, '\n')
    .split('\n').map(l => (l.includes('\r') ? l.split('\r').filter(Boolean).at(-1) ?? '' : l)).join('\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, '')
}

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim()
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

/** The one argument that says what a tool call is about, by the names Claude Code's tools use. */
const ABOUT = ['file_path', 'notebook_path', 'path', 'pattern', 'url', 'query', 'question', 'description', 'skill', 'summary', 'text', 'name'] as const

/** One line for a tool call: `$ bun test` for a command, "Read src/login.ts" for another tool. `mask` gets the whole line, before it is cut. */
export function toolLine(name: string, input: unknown, max = 200, mask: (line: string) => string = l => l): string {
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  if (name === 'Bash' && typeof i.command === 'string' && i.command.trim()) return cut(mask(`$ ${squash(i.command)}`), max)
  const short = name.replace(/^mcp__(?:.*__)?/, '')
  const about = ABOUT.map(k => i[k]).find((v): v is string => typeof v === 'string' && !!v.trim())
  return cut(mask(about ? `${short} ${squash(about)}` : short), max)
}

/** How long, as a person says it: "45 s", "2 min 10 s", "1 h 05 min". */
export function terminalSpan(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`
}

export const leftOutWords = (n: number): string => `… ${n.toLocaleString('en-US')} characters left out …`

/** An entry as lines of text (`job logs --full`; the page draws the same words). */
export function terminalText(e: TerminalEntry): string {
  switch (e.k) {
    case 'cmd': return `$ ${e.text}`
    case 'owner': return `Owner: ${e.text}`
    case 'tool': return `(${e.text})`
    case 'edit': return `${e.path}  +${e.add} -${e.del}`
    case 'done': {
      const out = [e.text, e.left ? leftOutWords(e.left) : undefined, e.tail].filter((t): t is string => !!t).join('\n')
      return e.failed ? `${out}${out ? '\n' : ''}(failed)` : out
    }
    default: return e.text
  }
}

const num = (v: unknown, max = Number.MAX_SAFE_INTEGER): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(max, Math.floor(v)) : 0)
const str = (v: unknown, max: number): string => (typeof v === 'string' ? plainTerminalText(v.slice(0, max)) : '')

/** An entry as a worker sent it, checked, or null to drop it. */
export function cleanTerminalEntry(raw: unknown): TerminalEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const at = num(r.at)
  const L = TERMINAL_LIMITS
  const id = typeof r.id === 'string' && TOOL_CALL_ID_RE.test(r.id) ? r.id : null
  switch (r.k) {
    case 'say': { const text = str(r.text, L.say + 100); return text.trim() ? { k: 'say', at, text } : null }
    case 'owner': { const text = str(r.text, L.say + 100); return text.trim() ? { k: 'owner', at, text } : null }
    case 'note': { const text = str(r.text, L.line + 100); return text.trim() ? { k: 'note', at, text } : null }
    case 'cmd': { const text = str(r.text, L.command + 100); return id && text.trim() ? { k: 'cmd', at, id, text } : null }
    case 'tool': { const text = str(r.text, L.line + 100); return id && text.trim() ? { k: 'tool', at, id, text } : null }
    case 'edit': { const path = str(r.path, L.line + 100); return path.trim() ? { k: 'edit', at, path, add: num(r.add, 1e7), del: num(r.del, 1e7) } : null }
    case 'done': {
      if (!id) return null
      // Output that fits in head and tail together comes whole, as `text` alone (terminal-feed.ts maskTerminal).
      const text = str(r.text, (r.tail === undefined ? L.head + L.tail : L.head) + 100), tail = str(r.tail, L.tail + 100), left = num(r.left, 1e12)
      return { k: 'done', at, id, ...(text ? { text } : {}), ...(tail ? { tail } : {}), ...(left ? { left } : {}), ...(r.failed === true ? { failed: true as const } : {}) }
    }
    default: return null
  }
}

/** What a worker says runs now, checked. */
export function cleanRunning(raw: unknown): RunningTool[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, TERMINAL_LIMITS.running).flatMap(x => {
    const r = (x ?? {}) as Record<string, unknown>
    const text = str(r.text, TERMINAL_LIMITS.line + 100)
    if (typeof r.id !== 'string' || !TOOL_CALL_ID_RE.test(r.id) || !text.trim()) return []
    const why = str(r.why, 300)
    return [{ id: r.id, text, at: num(r.at), ...(r.stop === true ? { stop: true as const } : {}), ...(why ? { why } : {}) }]
  })
}
