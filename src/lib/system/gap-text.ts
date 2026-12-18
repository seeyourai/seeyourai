// "This computer was off from 12:32 AM to 6:39 AM (6 h). 4 runs were skipped: ...": the one line about a long gap
// with no tick (gap-notice.ts keeps the record). Pure and with no imports, so the dashboard page and the server
// say it the same way. Times are shown in the zone of whoever runs this.

/** One schedule's runs that were due in the gap and not run: `count` of them, the first at `first` (epoch ms). */
export interface GapRun { agent: string; name: string; count: number; first: number }

/**
 * A stretch of 30 minutes or more with no tick, found by the first tick after it. `cause`: `off` when the OS booted
 * inside it (the computer was off or restarted), else `not-running` (asleep, or seeyourai was not running: not told apart).
 */
export interface GapRecord {
  /** The last minute a tick fired before the gap (epoch ms); also its id. */
  id: number
  from: number
  to: number
  cause: 'off' | 'not-running'
  /** The skipped runs, one entry per schedule, at most MAX_STORED_RUNS of them. */
  skipped: GapRun[]
  /** Every skipped run, however many entries were kept. */
  skippedRuns: number
  /** How many schedules have a skipped run (>= skipped.length). */
  skippedNames: number
  /** Runs that were due in the gap and were caught up (run late). */
  late: number
  /** Skipped runs of a schedule that runs daily or less often, or once: the ones somebody misses. */
  missed: number
}

/**
 * Worth a line? After a restart (`off`): when anything was skipped or run late. Otherwise (asleep, or stopped) only when a
 * daily-or-slower or one-time run was missed: an hourly one skipped overnight is every night of a laptop that sleeps.
 */
export function worthSaying(g: GapRecord): boolean {
  return g.cause === 'off' ? g.skippedRuns > 0 || g.late > 0 : g.missed > 0
}

export const GAP_MIN_MS = 30 * 60_000
/** A notice is gone by itself this long after the gap ended. */
export const GAP_NOTICE_MS = 24 * 3600_000
export const MAX_NAMED = 5
export const MAX_STORED_RUNS = 20
export const MAX_STORED_GAPS = 20

const clock = (ms: number): string => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const day = (ms: number): string => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const sameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString()

/** "45 min", "1 h 20 min", "6 h", "3 days". */
export function gapLength(ms: number): string {
  const min = Math.round(ms / 60_000)
  if (min < 60) return `${min} min`
  if (min < 120) return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : '1 h'
  const h = Math.round(min / 60)
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`
}

/** "12:32 AM to 6:39 AM", with the day on each side when the gap crosses midnight. */
export function gapSpan(from: number, to: number): string {
  return sameDay(from, to) ? `${clock(from)} to ${clock(to)}` : `${day(from)}, ${clock(from)} to ${day(to)}, ${clock(to)}`
}

const names: Record<string, string> = { 'built-in-dreaming': 'dreaming' }

function runText(r: GapRun): string {
  return `${r.agent} ${names[r.name] ?? r.name} (${r.count === 1 ? clock(r.first) : `${r.count} times`})`
}

/** The whole line. The list shows MAX_NAMED schedules, then "and N more". */
export function gapText(g: GapRecord): string {
  const span = gapSpan(g.from, g.to)
  const len = gapLength(g.to - g.from)
  const lead = g.cause === 'off' ? `This computer was off from ${span} (${len}).` : `Schedules were not running on this computer from ${span} (${len}).`
  const parts = [lead]
  if (g.skippedRuns > 0) {
    const shown = g.skipped.slice(0, MAX_NAMED).map(runText)
    const more = Math.max(0, g.skippedNames - shown.length)
    const list = more ? `${shown.join(', ')} and ${more} more` : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : shown[0]!
    parts.push(`${g.skippedRuns} ${g.skippedRuns === 1 ? 'run was' : 'runs were'} skipped: ${list}.`)
  }
  if (g.late > 0) parts.push(g.skippedRuns > 0 ? `${g.late} ${g.late === 1 ? 'was' : 'were'} run late.` : `${g.late} ${g.late === 1 ? 'run was' : 'runs were'} run late, none skipped.`)
  return parts.join(' ')
}
