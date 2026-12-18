// Cron matching; src/commands/cron-match.ts is the CLI.
//
// 5 fields: minute hour day-of-month month day-of-week. Supports *, lists (1,2,3), ranges
// (1-5) and steps (*/5, 0-30/10). Local wall-clock time.

function parseField(field: string, lo: number, hi: number): Set<number> {
  const out = new Set<number>()
  for (const partRaw of field.split(',')) {
    let part = partRaw
    let step = 1
    if (part.includes('/')) {
      const [p, stepStr] = part.split('/')
      part = p!
      step = parseInt(stepStr!, 10)
    }
    let start: number
    let end: number
    if (part === '' || part === '*') {
      start = lo
      end = hi
    } else if (part.includes('-')) {
      const [a, b] = part.split('-')
      start = parseInt(a!, 10)
      end = parseInt(b!, 10)
    } else {
      start = end = parseInt(part, 10)
    }
    for (let v = start; v <= end; v += step) out.add(v)
  }
  return out
}

interface ParsedCron {
  m: Set<number>
  h: Set<number>
  d: Set<number>
  mo: Set<number>
  w: Set<number>
  domRestricted: boolean
  dowRestricted: boolean
}

// Parsing is the expensive part, and nextRuns/runsBetween re-check the SAME expression
// against thousands of minutes: a once-a-year date would cost ~500k parses. Unbounded is
// fine, there is one entry per schedule.
const parseCache = new Map<string, ParsedCron | null>()

function parseCronExpr(expr: string): ParsedCron | null {
  const cached = parseCache.get(expr)
  if (cached !== undefined) return cached

  const fields = expr.trim().split(/\s+/)
  if (fields.length !== 5) {
    parseCache.set(expr, null)
    return null
  }
  const [minute, hour, dom, month, dow] = fields as [string, string, string, string, string]

  const w = parseField(dow, 0, 7)
  if (w.has(7)) w.add(0)

  const parsed: ParsedCron = {
    m: parseField(minute, 0, 59),
    h: parseField(hour, 0, 23),
    d: parseField(dom, 1, 31),
    mo: parseField(month, 1, 12),
    w,
    domRestricted: dom !== '*',
    dowRestricted: dow !== '*',
  }
  parseCache.set(expr, parsed)
  return parsed
}

// Date#getDay() is 0=Sunday..6=Saturday, as in cron.
export function cronMatches(expr: string, date: Date): boolean {
  const p = parseCronExpr(expr)
  if (!p) return false

  const cronDow = date.getDay()

  if (!p.m.has(date.getMinutes())) return false
  if (!p.h.has(date.getHours())) return false
  if (!p.mo.has(date.getMonth() + 1)) return false

  // Standard cron semantics: when both DOM and DOW are restricted, match if
  // EITHER matches; otherwise apply whichever is restricted.
  if (p.domRestricted && p.dowRestricted) return p.d.has(date.getDate()) || p.w.has(cronDow)
  if (p.domRestricted) return p.d.has(date.getDate())
  if (p.dowRestricted) return p.w.has(cronDow)
  return true
}

/**
 * Does this cron fire again and again? False when it does not parse, or is pinned to one day of one
 * month (a once-a-year date). Everything else, including weekly and monthly, recurs.
 */
export function cronRecurs(expr: string): boolean {
  const p = parseCronExpr(expr)
  if (!p || !p.m.size || !p.h.size || !p.d.size || !p.mo.size || !p.w.size) return false
  const onePinnedDay = p.mo.size === 1 && p.domRestricted && !p.dowRestricted && p.d.size === 1
  return !onePinnedDay
}

// --- human-readable helpers (for the dashboard) -----------------------------

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const pad2 = (n: number | string) => String(n).padStart(2, '0')

function describeDow(dow: string): string {
  if (dow === '1-5') return 'weekdays'
  if (dow === '0,6' || dow === '6,0' || dow === '6,7') return 'weekends'
  const range = dow.match(/^(\d)-(\d)$/)
  if (range) {
    const a = Number(range[1]) % 7
    const b = Number(range[2]) % 7
    return `${DAY_NAMES[a]}–${DAY_NAMES[b]}`
  }
  const names = dow
    .split(',')
    .map(d => (/^\d$/.test(d) ? `${DAY_NAMES[Number(d) % 7]}s` : null))
  if (names.every(n => n !== null)) return (names as string[]).join(', ')
  return `days-of-week ${dow}`
}

function describeDom(dom: string): string {
  if (/^\d+$/.test(dom)) return `day ${dom} of the month`
  return `days ${dom} of the month`
}

// Plain English for the common cadences; the raw fields for anything else, rather than
// a wrong description.
export function describeCron(expr: string): string {
  const fields = expr.trim().split(/\s+/)
  if (fields.length !== 5) return expr
  const [mi, ho, dom, mon, dow] = fields as [string, string, string, string, string]

  let time: string
  const stepMin = mi.match(/^\*\/(\d+)$/)
  if (mi === '*' && ho === '*') {
    time = 'every minute'
  } else if (stepMin && ho === '*') {
    time = `every ${stepMin[1]} minutes`
  } else if (/^\d+$/.test(mi) && ho === '*') {
    time = `hourly at :${pad2(mi)}`
  } else if (/^\d+$/.test(mi) && /^\d+$/.test(ho)) {
    time = `at ${pad2(ho)}:${pad2(mi)}`
  } else {
    time = `minute ${mi}, hour ${ho}`
  }

  const recurring = time.startsWith('every') || time.startsWith('hourly')

  let day: string
  if (dom === '*' && dow === '*') day = recurring ? '' : 'daily'
  else if (dow !== '*' && dom === '*') day = describeDow(dow)
  else if (dom !== '*' && dow === '*') day = describeDom(dom)
  else day = `${describeDom(dom)} or ${describeDow(dow)}`

  let out: string
  if (recurring) out = day ? `${time}, ${day}` : time
  else if (day === 'daily') out = `${time} daily`
  else out = `${time} on ${day}`

  if (mon !== '*') out += `, in month(s) ${mon}`
  return out
}

// The next `count` fire times at/after `from`, fewer if the horizon comes first.
export function nextRuns(expr: string, from: Date, count: number, horizonDays = 366): Date[] {
  const out: Date[] = []
  const d = new Date(from.getTime())
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() + 1) // strictly after `from`
  const deadline = from.getTime() + horizonDays * 86_400_000
  while (out.length < count && d.getTime() <= deadline) {
    if (cronMatches(expr, d)) out.push(new Date(d.getTime()))
    d.setMinutes(d.getMinutes() + 1)
  }
  return out
}

// All fire times in [from, until), at most `cap`, to bound high-frequency expressions.
export function runsBetween(expr: string, from: Date, until: Date, cap = 500): Date[] {
  const out: Date[] = []
  const d = new Date(from.getTime())
  d.setSeconds(0, 0)
  while (d.getTime() < until.getTime() && out.length < cap) {
    if (d.getTime() >= from.getTime() && cronMatches(expr, d)) out.push(new Date(d.getTime()))
    d.setMinutes(d.getMinutes() + 1)
  }
  return out
}
