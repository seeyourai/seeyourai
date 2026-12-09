// The calendar's address: Day, Week, Month, or List, and the date it is looking at.
// Pure, so a test can move the date without a browser. Week starts on Sunday.
// The list still reads "from now"; its address only moves the title and the arrows.

import { localDateKey, parseLocalDate } from '../lib/bot/schedule-when.ts'

export type CalView = 'day' | 'week' | 'month' | 'list'

const VIEWS = new Set<CalView>(['day', 'week', 'month', 'list'])
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function parseScheduleQuery(search: string, now = new Date()): { view: CalView; date: string } {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const raw = q.get('view')
  const view: CalView = raw && VIEWS.has(raw as CalView) ? (raw as CalView) : 'week'
  const date = parseLocalDate(q.get('date') ?? '') ? q.get('date')!.trim() : localDateKey(now)
  return { view, date }
}

/** `base` is `/schedules` or a bot's Schedules tab. View and date replace any already there. */
export function scheduleAddress(base: string, view: CalView, date: string): string {
  const [path, existing] = base.split('?')
  const q = new URLSearchParams(existing ?? '')
  q.set('view', view)
  q.set('date', date)
  return `${path}?${q}`
}

function addDays(date: string, n: number): string {
  const p = parseLocalDate(date)!
  return localDateKey(new Date(p.year, p.month - 1, p.day + n))
}

/** Sunday of the week that contains `date`. */
export function weekStart(date: string): string {
  const p = parseLocalDate(date)!
  return addDays(date, -p.date.getDay())
}

export function shiftDate(view: CalView, date: string, dir: -1 | 1): string {
  const p = parseLocalDate(date)!
  if (view === 'month') {
    const d = new Date(p.year, p.month - 1 + dir, 1)
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
    return localDateKey(new Date(d.getFullYear(), d.getMonth(), Math.min(p.day, last)))
  }
  return addDays(date, dir * (view === 'day' ? 1 : 7))
}

/** What the calendar asks the daemon for. List is not fetched from here. */
export function viewRange(view: CalView, date: string): { from: string; days: number } {
  if (view === 'day') return { from: date, days: 1 }
  if (view === 'month') {
    const p = parseLocalDate(date)!
    const from = localDateKey(new Date(p.year, p.month - 1, 1))
    return { from, days: new Date(p.year, p.month, 0).getDate() }
  }
  return { from: weekStart(date), days: 7 }
}

function spanTitle(startKey: string, endKey: string): string {
  const s = parseLocalDate(startKey)!
  const e = parseLocalDate(endKey)!
  if (s.year === e.year && s.month === e.month) return `${SHORT[s.month - 1]} ${s.day} – ${e.day}, ${e.year}`
  if (s.year === e.year) return `${SHORT[s.month - 1]} ${s.day} – ${SHORT[e.month - 1]} ${e.day}, ${e.year}`
  return `${SHORT[s.month - 1]} ${s.day}, ${s.year} – ${SHORT[e.month - 1]} ${e.day}, ${e.year}`
}

export function viewTitle(view: CalView, date: string): string {
  const p = parseLocalDate(date)!
  if (view === 'month') return `${MONTHS[p.month - 1]} ${p.year}`
  if (view === 'day') return `${MONTHS[p.month - 1]} ${p.day}, ${p.year}`
  if (view === 'list') return spanTitle(date, addDays(date, 6))
  const start = weekStart(date)
  return spanTitle(start, addDays(start, 6))
}
