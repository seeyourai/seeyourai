// Plain date helpers on the computer's local clock: day keys, day names, and a moment printed for a person.
// Pure: no file access, so the dashboard's browser code uses it too.

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const pad = (n: number) => String(n).padStart(2, '0')
const DATE_YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** Whether year-month-day and the clock are a real calendar moment (no February 30, no 24:00). */
export function validCalendarDate(year: number, month: number, day: number, hour: number, minute: number, second: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return false
  const u = new Date(Date.UTC(year, month - 1, day, hour, minute, second, 0))
  return u.getUTCFullYear() === year && u.getUTCMonth() === month - 1 && u.getUTCDate() === day
}

/** Local `YYYY-MM-DD` for a `Date`. */
export function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Parse a `YYYY-MM-DD` calendar date in local time; null if malformed or impossible (e.g. Feb 30). */
export function parseLocalDate(raw: string): { year: number; month: number; day: number; date: Date } | null {
  const m = DATE_YMD_RE.exec(raw.trim())
  if (!m) return null
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3])
  if (!validCalendarDate(year, month, day, 0, 0, 0)) return null
  const date = new Date(year, month - 1, day, 0, 0, 0, 0)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? { year, month, day, date }
    : null
}

/** The time with its zone, e.g. "2026-12-12 14:05 EST". */
export function localTime(ms: number, tz?: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { ...(tz ? { timeZone: tz } : {}), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }).formatToParts(new Date(ms))
  const g = (t: string) => parts.find(p => p.type === t)?.value ?? ''
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')} ${g('timeZoneName')}`
}

/** This computer's IANA zone, e.g. "America/New_York"; what the dashboard sends so a phone elsewhere can say which clock a schedule uses. */
export function computerZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

/** The local minute a run was due, as its header line says it: `2026-01-07 09:00`. */
export function tickStamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
