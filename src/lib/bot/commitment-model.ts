// Commitments (docs/design/commitments-and-goals.md, part 1): a card labelled `commitment` with a `due:` date, for
// something the owner said they would do, or the agent promised. This file is the pure half, with no file and no
// DOM in it, so the dashboard page shares it: the label, the date rules, the date in plain words, and the
// `source:` line. The card writes are lib/bot/board-commit.ts; who may make one is lib/bot/commitment-owner.ts.
//
// Extra keys on the card (Backlog.md ignores keys it does not know, and so does an older seeyourai):
//   due: 2030-03-14                 a plain local date (the start of that day), or '2030-03-14 09:00' (local time)
//   source: 'web chat main, message a1b2c3d4, 2030-03-07 14:02'   where and when the owner said it
//   nudges: []                      written by the harness: each nudge, and `quiet <stamp>` once the owner said stop asking

/** The label every commitment card carries. Only `board commit` puts it on a card. */
export const COMMITMENT_LABEL = 'commitment'
/** The label a dropped commitment keeps (with status Done): a real outcome, not a delete. */
export const DROPPED_LABEL = 'dropped'
/** The `nudges:` entry that means "stop asking": the card stays open. */
export const QUIET_ENTRY = 'quiet'

const has = (labels: readonly string[] | undefined, l: string) => (labels ?? []).some(x => x.trim().toLowerCase() === l)
export const isCommitment = (t: { labels?: readonly string[] }): boolean => has(t.labels, COMMITMENT_LABEL)
export const isDropped = (t: { labels?: readonly string[] }): boolean => has(t.labels, DROPPED_LABEL)
export const isQuiet = (t: { nudges?: readonly string[] }): boolean => (t.nudges ?? []).some(n => n.trim().split(/\s+/)[0] === QUIET_ENTRY)

// ---------------------------------------------------------------- dates

/** What to write, said in every refusal of a date. */
export const DUE_HELP = 'write a date as YYYY-MM-DD (2030-03-14, the start of that day) or a local time as "YYYY-MM-DD HH:MM" (2030-03-14 09:00)'

const p2 = (n: number) => String(n).padStart(2, '0')
const dayText = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`

export interface Due {
  /** As written on the card: `2030-03-14` or `2030-03-14 09:00`. */
  text: string
  /** The moment it is due, in this computer's time zone. A date alone is the start of that day. */
  at: Date
  /** A date alone, with no time. */
  dateOnly: boolean
}

/**
 * A due date as the card holds it, or why not. Takes a plain local date (`2030-03-14`), a local time
 * (`2030-03-14 09:00` or `2030-03-14T09:00`, seconds allowed) or a full time with a zone (`2030-03-14T09:00:00Z`,
 * `…+02:00`), which is written as this computer's local time. A day that does not exist (2030-02-30) is refused;
 * nothing else (words like "friday", a bare time) is guessed.
 */
export function parseDue(raw: string): Due | { error: string } {
  const s = String(raw ?? '').trim()
  const bad = { error: `"${s.slice(0, 40)}" is not a date: ${DUE_HELP}` }
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (m) {
    const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    if (at.getFullYear() !== Number(m[1]) || at.getMonth() !== Number(m[2]) - 1 || at.getDate() !== Number(m[3])) return bad
    return { text: s, at, dateOnly: true }
  }
  m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s)
  if (!m) return bad
  const [y, mo, d, h, mi, sec] = [1, 2, 3, 4, 5, 6].map(i => Number(m![i] ?? 0)) as [number, number, number, number, number, number]
  if (h > 23 || mi > 59 || sec > 59) return bad
  const local = new Date(y, mo - 1, d, h, mi, sec)
  if (local.getFullYear() !== y || local.getMonth() !== mo - 1 || local.getDate() !== d) return bad
  let at = local
  if (m[7]) {
    // A zone was given: check the day exists, then take the instant it names.
    at = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${p2(sec)}${m[7] === 'Z' ? 'Z' : m[7].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')}`)
    if (Number.isNaN(at.getTime())) return bad
  }
  return { text: `${dayText(at)} ${p2(at.getHours())}:${p2(at.getMinutes())}`, at, dateOnly: false }
}

/** A due date that is already behind `now` (a date alone counts until that day ends): refused for a new or moved date. */
export function dueIsPast(due: Due, now: Date): boolean {
  if (due.dateOnly) return dayText(due.at) < dayText(now)
  return due.at.getTime() < now.getTime()
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Whole calendar days from `now`'s day to `at`'s day (local), whatever the hour. */
function dayDiff(at: Date, now: Date): number {
  const a = Date.UTC(at.getFullYear(), at.getMonth(), at.getDate())
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((a - b) / 86_400_000)
}

export interface DueWords {
  /** "due Friday", "due tomorrow", "3 days overdue", "due 14 Mar". */
  text: string
  /** Past due: shown in the warning tone. */
  overdue: boolean
}

/** A due date in plain words, as the card shows it; null when there is none or it cannot be read. Pure: `now` is passed in. */
export function dueWords(raw: string | undefined, now: Date): DueWords | null {
  if (!raw) return null
  const due = parseDue(raw)
  if ('error' in due) return null
  const days = dayDiff(due.at, now)
  const time = due.dateOnly ? '' : ` at ${p2(due.at.getHours())}:${p2(due.at.getMinutes())}`
  if (days < 0) return { text: days === -1 ? '1 day overdue' : `${-days} days overdue`, overdue: true }
  if (days === 0) return !due.dateOnly && due.at.getTime() < now.getTime() ? { text: `overdue since ${time.slice(4)} today`, overdue: true } : { text: `due today${time}`, overdue: false }
  if (days === 1) return { text: `due tomorrow${time}`, overdue: false }
  if (days < 7) return { text: `due ${DAY_NAMES[due.at.getDay()]}${time}`, overdue: false }
  const year = due.at.getFullYear() !== now.getFullYear() ? ` ${due.at.getFullYear()}` : ''
  return { text: `due ${due.at.getDate()} ${MONTHS[due.at.getMonth()]}${year}${time}`, overdue: false }
}

/** The local date `days` calendar days from now, as the date field takes it (YYYY-MM-DD). Calendar days, not 24-hour steps, so a clock change cannot skip or repeat a day. */
export function dayFrom(now: number, days: number): string {
  const n = new Date(now)
  const d = new Date(n.getFullYear(), n.getMonth(), n.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The earliest date Later may pick (today: a date can be moved sooner too), and where it starts: a week on from today or the card's own date, whichever is later. */
export function laterRange(task: { due?: string }, now: number): { min: string; start: string } {
  const today = dayFrom(now, 0)
  const due = /^\d{4}-\d{2}-\d{2}/.exec(task.due ?? '')?.[0]
  const from = due && due > today ? new Date(Number(due.slice(0, 4)), Number(due.slice(5, 7)) - 1, Number(due.slice(8, 10))).getTime() : now
  return { min: today, start: dayFrom(from, 7) }
}

// ---------------------------------------------------------------- where it was said

/** A message the owner check accepted: which thread of the web chat, its id, and when it was written. */
export interface SourceRef { thread: string; id: string; ts: Date }

const REF_PART = /^[A-Za-z0-9_-]{1,64}$/

/** The `source:` line of a card made from that message: where and when, in words, with the ids the harness reads back. */
export function sourceLine(r: SourceRef): string {
  return `web chat ${r.thread}, message ${r.id}, ${dayText(r.ts)} ${p2(r.ts.getHours())}:${p2(r.ts.getMinutes())}`
}

/** The thread and message id a `source:` line names (`web:<thread>:<id>`), or null when it names none. */
export function sourceKey(source: string | undefined): string | null {
  const m = /^web chat ([^,\s]+), message ([^,\s]+),/.exec(source ?? '')
  return m && REF_PART.test(m[1]!) && REF_PART.test(m[2]!) ? `web:${m[1]}:${m[2]}` : null
}

/** When a `source:` line says it was said (`2030-03-07 14:02`), or null: what the card's page shows, without the ids. */
export const saidAt = (source: string | undefined): string | null => /^web chat [^,]+, message [^,]+, (\d{4}-\d{2}-\d{2} \d{2}:\d{2})$/.exec(source ?? '')?.[1] ?? null

/** A step as compared for "the same step twice": its words, lower case, with spacing and punctuation gone. */
export const stepKey = (title: string): string => title.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** The owner's words as the card quotes them: one line, control characters gone, at most 200 characters. */
export function quoteOf(text: string, max = 200): string {
  const one = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return one.length <= max ? one : `${one.slice(0, max - 1).trimEnd()}…`
}
