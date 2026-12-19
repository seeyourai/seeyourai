// Commitments (docs/design/commitments-and-goals.md, part 1): a card labelled `commitment` with a `due:` date, for
// something the owner said they would do, or the agent promised. This file is the pure half, with no file and no
// DOM in it, so the dashboard page shares it: the label, the date rules, the date in plain words, and the
// `source:` line. The card writes are lib/bot/board-commit.ts; who may make one is lib/bot/commitment-owner.ts.
//
// Extra keys on the card (Backlog.md ignores keys it does not know, and so does an older seeyourai):
//   due: 2030-03-14                 a plain date (the start of that day), or '2030-03-14 09:00', on the alert clock (ALERT_TIMEZONE)
//   source: 'web chat main, message a1b2c3d4, 2030-03-07 14:02'   where and when the owner said it
//   nudges: []                      written by the harness: each ask, `held <stamp>`, and `quiet <stamp>` once the owner said stop asking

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

/** This process's own time zone: the default where no alert clock is known (the dashboard's page, without one). */
export const localZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

const formats = new Map<string, Intl.DateTimeFormat>()
/** The wall clock in `timeZone` at `d`: [year, month (1-12), day, hour, minute, second]. */
function wall(d: Date | number, timeZone: string): [number, number, number, number, number, number] {
  let f = formats.get(timeZone)
  if (!f) formats.set(timeZone, (f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })))
  const parts = f.formatToParts(d)
  const g = (k: string) => Number(parts.find(x => x.type === k)?.value ?? 0)
  return [g('year'), g('month'), g('day'), g('hour') % 24, g('minute'), g('second')]
}

/** The day of `d` in `timeZone`, as YYYY-MM-DD. */
export function dayKey(d: Date | number, timeZone: string): string {
  const [y, m, dd] = wall(d, timeZone)
  return `${y}-${p2(m)}-${p2(dd)}`
}

/** Calendar days from `a`'s day to `b`'s, in `timeZone` (a clock change does not move a day). */
export function daysBetween(a: Date, b: Date, timeZone: string): number {
  const [ya, ma, da] = wall(a, timeZone)
  const [yb, mb, db] = wall(b, timeZone)
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000)
}

/** How far ahead of UTC `timeZone`'s wall clock is at `t`, in ms. */
function zoneOffsetMs(t: number, timeZone: string): number {
  const [y, m, d, h, mi, s] = wall(t, timeZone)
  return Date.UTC(y, m - 1, d, h, mi, s) - Math.floor(t / 1000) * 1000
}

/** The instant a wall time in `timeZone` names (a time a clock change skips is moved by the change). */
export function zonedInstant(y: number, mo: number, d: number, h: number, mi: number, sec: number, timeZone: string): Date {
  const w = Date.UTC(y, mo - 1, d, h, mi, sec)
  return new Date(w - zoneOffsetMs(w - zoneOffsetMs(w, timeZone), timeZone))
}

/**
 * The first second of a day in `timeZone`. Where a clock change skips midnight it is when the day begins (01:00, say),
 * never a moment of the day before.
 */
export function startOfDay(y: number, mo: number, d: number, timeZone: string): Date {
  const want = `${y}-${p2(mo)}-${p2(d)}`
  const t = zonedInstant(y, mo, d, 0, 0, 0, timeZone).getTime()
  if (dayKey(t, timeZone) === want && dayKey(t - 1000, timeZone) < want) return new Date(t)
  // Every zone is within 15 hours of UTC: the day starts between these, found by halving to the second.
  let lo = Date.UTC(y, mo - 1, d) - 15 * 3_600_000
  let hi = Date.UTC(y, mo - 1, d) + 15 * 3_600_000
  while (hi - lo > 1000) {
    const mid = lo + Math.floor((hi - lo) / 2000) * 1000
    if (dayKey(mid, timeZone) < want) lo = mid
    else hi = mid
  }
  return new Date(hi)
}

export interface Due {
  /** As the card holds it, on the alert clock: `2030-03-14` or `2030-03-14 09:00`. */
  text: string
  /** The moment it is due. A date alone is the start of that day. */
  at: Date
  /** A date alone, with no time. */
  dateOnly: boolean
}

/**
 * A due date, or why not, on the clock of `timeZone`: the alert clock (ALERT_TIMEZONE) wherever the harness decides,
 * the process's own only where none is known (the dashboard's page). Takes a plain date (`2030-03-14`, the start of
 * that day there), a local time (`2030-03-14 09:00` or `2030-03-14T09:00`, seconds allowed: that wall time there) or
 * a time with a zone (`2030-03-14T09:00:00Z`, `…+02:00`: that instant, written as the wall time there). A day that
 * does not exist (2030-02-30) is refused; nothing else (words like "friday", a bare time) is guessed.
 */
export function parseDue(raw: string, timeZone: string = localZone()): Due | { error: string } {
  const s = String(raw ?? '').trim()
  const bad = { error: `"${s.slice(0, 40)}" is not a date: ${DUE_HELP}` }
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(s)
  if (!m) return bad
  const [y, mo, d, h, mi, sec] = [1, 2, 3, 4, 5, 6].map(i => Number(m[i] ?? 0)) as [number, number, number, number, number, number]
  const day = new Date(Date.UTC(y, mo - 1, d))
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d || h > 23 || mi > 59 || sec > 59) return bad
  if (m[4] === undefined) return { text: s, at: startOfDay(y, mo, d, timeZone), dateOnly: true }
  let at: Date
  if (m[7]) {
    at = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${p2(sec)}${m[7] === 'Z' ? 'Z' : m[7].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')}`)
    if (Number.isNaN(at.getTime())) return bad
  } else at = zonedInstant(y, mo, d, h, mi, sec, timeZone)
  const [wy, wm, wd, wh, wmi] = wall(at, timeZone)
  return { text: `${wy}-${p2(wm)}-${p2(wd)} ${p2(wh)}:${p2(wmi)}`, at, dateOnly: false }
}

/** A due date that is already behind `now` in `timeZone` (a date alone counts until that day ends): refused for a new or moved date. */
export function dueIsPast(due: Due, now: Date, timeZone: string = localZone()): boolean {
  if (due.dateOnly) return due.text < dayKey(now, timeZone)
  return due.at.getTime() < now.getTime()
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A day's name, month and year from its YYYY-MM-DD. */
const dayOf = (key: string) => {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number]
  return { y, m, d, name: DAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]! }
}

export interface DueWords {
  /** "due Friday", "due tomorrow", "3 days overdue", "due 14 Mar". */
  text: string
  /** Past due: shown in the warning tone. */
  overdue: boolean
}

/** A due date in plain words, on the clock of `timeZone`; null when there is none or it cannot be read. Pure: `now` is passed in. */
export function dueWords(raw: string | undefined, now: Date, timeZone: string = localZone()): DueWords | null {
  if (!raw) return null
  const due = parseDue(raw, timeZone)
  if ('error' in due) return null
  const key = due.text.slice(0, 10)
  const days = -daysBetween(due.at, now, timeZone)
  const time = due.dateOnly ? '' : ` at ${due.text.slice(11)}`
  if (days < 0) return { text: days === -1 ? '1 day overdue' : `${-days} days overdue`, overdue: true }
  if (days === 0) return !due.dateOnly && due.at.getTime() < now.getTime() ? { text: `overdue since ${time.slice(4)} today`, overdue: true } : { text: `due today${time}`, overdue: false }
  if (days === 1) return { text: `due tomorrow${time}`, overdue: false }
  const k = dayOf(key)
  if (days < 7) return { text: `due ${k.name}${time}`, overdue: false }
  const year = String(k.y) !== dayKey(now, timeZone).slice(0, 4) ? ` ${k.y}` : ''
  return { text: `due ${k.d} ${MONTHS[k.m - 1]}${year}${time}`, overdue: false }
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
  const t = r.ts
  return `web chat ${r.thread}, message ${r.id}, ${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())} ${p2(t.getHours())}:${p2(t.getMinutes())}`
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

// ---------------------------------------------------------------- the harness's record of each ask (part 2)

/** The first ask for a due date, or the one "still open?" a week later. */
export type NudgeKind = 'first' | 'again'

/** One `asked …` entry of `nudges:`: when (an instant, written in UTC), for which due date, and which ask. Only real asks are written. */
export interface NudgeEntry { at: Date; due: string; kind: NudgeKind }

/** The entry as `nudges:` holds it: `asked 2030-03-14T09:00:00.000Z for 2030-03-14 first`. A due time's space is written as T. */
export const nudgeEntry = (e: NudgeEntry): string => `asked ${e.at.toISOString()} for ${e.due.replace(' ', 'T')} ${e.kind}`

/** An `asked …` entry read back, or null for any other entry (`quiet …`, `held …`, a hand-written line). */
export function parseNudge(raw: string): NudgeEntry | null {
  const m = /^asked (\S+) for (\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?) (first|again)$/.exec(raw.trim())
  if (!m) return null
  const at = new Date(m[1]!)
  if (Number.isNaN(at.getTime())) return null
  return { at, due: m[2]!.replace('T', ' '), kind: m[3] as NudgeKind }
}

/** Every `asked …` entry of a card, in the order written. */
export const nudgesOf = (t: { nudges?: readonly string[] }): NudgeEntry[] => (t.nudges ?? []).map(parseNudge).filter((e): e is NudgeEntry => e !== null)

/** The `held …` entry: the harness said once, in a note on the card, why it does not ask about it. */
export const HELD_ENTRY = 'held'
export const isHeld = (t: { nudges?: readonly string[] }): boolean => (t.nudges ?? []).some(n => n.trim().split(/\s+/)[0] === HELD_ENTRY)

/** When it was last asked about, or null. */
export const lastAsked = (t: { nudges?: readonly string[] }): Date | null => nudgesOf(t).at(-1)?.at ?? null

/** "asked Friday", "asked today", "asked 3 Dec": when it was asked, in plain words, on the clock of `timeZone`. */
export function askedWordsAt(at: Date, now: Date, timeZone: string = localZone()): string {
  const days = daysBetween(at, now, timeZone)
  if (days <= 0) return 'asked today'
  if (days === 1) return 'asked yesterday'
  const k = dayOf(dayKey(at, timeZone))
  if (days < 7) return `asked ${k.name}`
  return `asked ${k.d} ${MONTHS[k.m - 1]}`
}

/**
 * Who owes a commitment: `you` (the owner: assigned to human, owner or me), `agent` (assigned to anyone else), or
 * `nobody` (no assignee). One with nobody assigned is never asked about and never taken for the agent's promise.
 */
export type Owes = 'you' | 'agent' | 'nobody'
export function owesOf(t: { assignee: readonly string[] }): Owes {
  const names = t.assignee.map(a => a.trim().replace(/^@/, '').toLowerCase()).filter(Boolean)
  if (names.some(a => ['human', 'owner', 'me'].includes(a))) return 'you'
  return names.length ? 'agent' : 'nobody'
}

/** What Home's "You said you'd…" line shows of one card. */
export interface SaidItem {
  bot: string; id: string; title: string; due: string
  /** ISO time of the last ask, when there was one. */
  asked?: string
  /** The due check does not ask about it (its owner check failed, or nobody is assigned); its card says why. */
  held?: true
}

/**
 * The owner's open commitments on these boards (assigned to the owner, or to nobody, not finished), by due date,
 * soonest (so the overdue) first; a date that cannot be read goes last. Pure: what GET /api/board/waiting adds as
 * `commitments`. A card the due check holds, or that nobody owes, is marked `held` (Home says "not being asked about").
 */
export function ownerCommitments(boards: readonly { bot: string; board: { statuses: string[]; tasks: readonly { id: string; title: string; status: string; assignee: readonly string[]; labels: readonly string[]; due?: string; nudges?: string[] }[] } }[], timeZone?: string): SaidItem[] {
  const done = (s: string, all: string[]) => s.trim().toLowerCase() === 'done' || (all.length > 1 && s === all[all.length - 1])
  const at = (due: string) => { const d = parseDue(due, timeZone); return 'error' in d ? Infinity : d.at.getTime() }
  return boards.flatMap(({ bot, board }) => board.tasks
    .filter(t => isCommitment(t) && t.due && owesOf(t) !== 'agent' && !done(t.status, board.statuses))
    .map(t => { const a = lastAsked(t); return { bot, id: t.id, title: t.title, due: t.due!, ...(a ? { asked: a.toISOString() } : {}), ...(isHeld(t) || owesOf(t) === 'nobody' ? { held: true as const } : {}) } }))
    .sort((a, b) => at(a.due) - at(b.due) || a.bot.localeCompare(b.bot) || a.id.localeCompare(b.id, undefined, { numeric: true }))
}

/** The owner's words as the card quotes them: one line, control characters gone, at most 200 characters. */
export function quoteOf(text: string, max = 200): string {
  const one = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return one.length <= max ? one : `${one.slice(0, max - 1).trimEnd()}…`
}
