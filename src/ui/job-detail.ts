// What the job detail view says, from the record only (components/JobDetail.tsx draws it). Pure, so the tests compile it.

import { QUIET_MS, terminalSpan, type JobEventView, type JobFull, type RunningTool, type TerminalEntry, type TerminalPage } from '../workers/view.ts'

const FINAL = ['done', 'failed', 'cancelled']
export const jobEnded = (j: Pick<JobFull, 'status'>): boolean => FINAL.includes(j.status)

/** The questions still waiting for an answer. */
export const openQuestions = (j: Pick<JobFull, 'questions'>) => (j.questions ?? []).filter(q => q.answer === undefined)

/** Can a message be sent to it now: a job that reads its inbox, still open, with its turn not over. One that is taken over has its own box. */
export const canSay = (j: Pick<JobFull, 'status' | 'steerable' | 'instance' | 'turnDone' | 'cancelRequested' | 'takeOver'>): boolean =>
  !jobEnded(j) && !j.takeOver && !j.cancelRequested && !j.turnDone && !!(j.steerable || j.instance)

/** One event as a line of the log. */
export function eventText(e: JobEventView): string {
  switch (e.type) {
    case 'link': return `link: ${e.url}${e.label ? ` (${e.label})` : ''}`
    case 'tool': return e.text.startsWith('$ ') ? e.text : `tool: ${e.text}`
    case 'error': return `error: ${e.text}`
    default: return e.text
  }
}

/** A path as one shell word: left bare when it is plain, else in single quotes. */
export const shellWord = (s: string): string => (/^[A-Za-z0-9_@%+=:,./~-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)

/** The command that lands a repo job's commits as branch job/<id> in a checkout (no browser button writes to disk). */
export const fetchCommandFor = (id: string, checkout: string): string => `seeyourai job fetch ${id} --into ${checkout.trim() ? shellWord(checkout.trim()) : '<checkout>'}`

/** "3 commits" for the line above the command. */
export const commitsWords = (n: number): string => `${n} commit${n === 1 ? '' : 's'}`

/** When a clone last replied (ms): the newest line the clone itself wrote in its thread (not the owner's, not a side message to its original). Null = none yet. */
export function cloneLastReply(lines: readonly { direction: string; ts: string; side?: string }[]): number | null {
  let best: number | null = null
  for (const l of lines) {
    if (l.direction !== 'out' || l.side) continue
    const t = Date.parse(l.ts)
    if (!Number.isNaN(t) && (best === null || t > best)) best = t
  }
  return best
}

/** Where the dashboard reads a file a job brought back (same reach as its log); `download` asks for it as an attachment. */
export const jobFileUrl = (id: string, name: string, download = false): string =>
  `/api/jobs/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}${download ? '?download=1' : ''}`

/** The terminal as this page holds it: what came so far, and where to read on. */
export interface TerminalState {
  entries: TerminalEntry[]
  next: number
  earlier: boolean
  running: RunningTool[]
  mayStop: boolean
  /** The computer's clock minus this browser's (ms), so a wrong clock here does not change how long a command has run. */
  ahead: number
}

/** Entries the page keeps: over it the oldest go (the computer still has them). */
export const TERMINAL_SHOWN = 3_000

/** Add an answer of the terminal route to what the page holds. Null = the job started over on another computer: read it again from the end. */
export function addTerminalPage(had: TerminalState | null, page: TerminalPage, here: number): TerminalState | null {
  if (had && page.next < had.next) return null
  // Entries between the last read and this one were dropped for size: say so rather than join what does not belong together.
  const gap = !!had && page.next - page.entries.length > had.next
  // An answer that starts before what is held (two reads crossed) adds only its new part.
  const fresh = had && !gap ? page.entries.slice(Math.max(0, had.next - (page.next - page.entries.length))) : page.entries
  const all = had && !gap ? (fresh.length ? [...had.entries, ...fresh] : had.entries) : fresh
  const over = all.length > TERMINAL_SHOWN
  return {
    entries: over ? all.slice(-TERMINAL_SHOWN) : all, next: page.next, earlier: over || (had && !gap ? had.earlier : page.earlier),
    running: page.running, mayStop: page.mayStop, ahead: page.now - here,
  }
}

/** The command an entry's output belongs to, when another line stands between them (two ran at once); null when it is right above. */
export function outputOf(entries: readonly TerminalEntry[]): (string | null)[] {
  const cmds = new Map<string, string>()
  return entries.map((e, i) => {
    if (e.k === 'cmd') cmds.set(e.id, e.text)
    if (e.k !== 'done') return null
    const before = entries[i - 1]
    return before && 'id' in before && before.id === e.id ? null : cmds.get(e.id) ?? null
  })
}

/** A stop with no effect for this long can be asked for again: the worker checks in every 10 seconds, and a stop takes a few. */
export const STOP_RETRY_MS = 20_000

/** Is a stop asked for at `at` still on its way (`now` on the same clock)? */
export const stopPending = (at: number | null | undefined, now: number): boolean => typeof at === 'number' && now - at < STOP_RETRY_MS

/** What the line on top of the terminal says, and the command its button stops. */
export interface NowLine { text: string; span?: string; more?: number; stuck?: true; stop?: RunningTool }

/** What the job is doing now (`now` on the computer's clock): the command that has run longest, else another tool, else that it is between commands. */
export function nowLine(job: Pick<JobFull, 'status' | 'worker' | 'takeOver'>, running: readonly RunningTool[], now: number): NowLine {
  if (jobEnded(job)) return { text: 'Ended. This is what its terminal showed.' }
  if (job.status === 'queued' || job.status === 'claimed') return { text: 'Waiting to start.' }
  const byAge = [...running].sort((a, b) => a.at - b.at)
  const r = byAge.find(x => x.stop) ?? byAge[0]
  if (!r && job.takeOver && job.takeOver.state !== 'turn') return { text: 'Nothing is running.' }
  if (!r) return { text: 'No command is running: the agent is thinking or writing.' }
  const ran = Math.max(0, now - r.at)
  return { text: r.text, span: terminalSpan(ran), ...(running.length > 1 ? { more: running.length - 1 } : {}), ...(r.stop ? { stop: r } : {}), ...(r.stop && ran > QUIET_MS ? { stuck: true as const } : {}) }
}
