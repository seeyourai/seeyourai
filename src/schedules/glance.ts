// An agent's own schedules at a glance: name, when in words, one line of purpose, when it last fired, and
// whether a run was missed (the next slot after the last fire has long passed, e.g. across a move or a
// stopped scheduler). Told to the agent at session start (`internal schedules-context`) and reported by
// `agent brain-check`. Pure but for the reads; `now` is injected.

import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { triggerOf } from '../calendar/index.ts'
import { isPaused, parseCronFrontmatter, scheduleBody } from './file.ts'
import { readChecks } from './check.ts'
import { lastRuns, schedulerDir, type RunState } from './runs.ts'

/** A slot passed this long ago without a fire counts as missed (a tick that is a little late is not). */
export const MISSED_GRACE_MS = 30 * 60_000
/** Lines shown at session start, the "and N more" line included. */
export const MAX_GLANCE_LINES = 15

export interface GlanceEntry {
  name: string
  cron: string
  words: string
  purpose: string
  /** Epoch ms of the last fire, or null when none is recorded. */
  lastFired: number | null
  /** The slot that was due and never fired, when missed. */
  missedSlot: number | null
}

const NOT_A_RUN = new Set<RunState>(['missed', 'lost', 'failed'])

const firedFile = (home: string, agent: string) => join(schedulerDir(home, agent), 'fired.json')

function readFired(home: string, agent: string): Record<string, number> {
  try {
    const raw = JSON.parse(readFileSync(firedFile(home, agent), 'utf8')) as Record<string, unknown>
    const out: Record<string, number> = {}
    for (const [k, v] of Object.entries(raw ?? {})) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
    return out
  } catch {
    return {}
  }
}

/** The `cron:` line each schedule last fired under: a time changed since then was not due before the change. */
const firedCronFile = (home: string, agent: string) => join(schedulerDir(home, agent), 'fired-cron.json')

function readFiredCron(home: string, agent: string): Record<string, string> {
  try {
    const raw = JSON.parse(readFileSync(firedCronFile(home, agent), 'utf8')) as Record<string, unknown>
    return Object.fromEntries(Object.entries(raw ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string'))
  } catch {
    return {}
  }
}

/** When the tick last handed this schedule over (epoch ms), or null. */
export function lastFiredAt(home: string, agent: string, name: string): number | null {
  return readFired(home, agent)[name] ?? null
}

/** The tick calls this when it hands a schedule over: the scheduler's own record of the last fire, and of
 *  the `cron:` line it fired under. Never throws. */
export function recordFired(home: string, agent: string, name: string, at: number, cron?: string | null): void {
  try {
    const all = readFired(home, agent)
    all[name] = at
    mkdirSync(schedulerDir(home, agent), { recursive: true, mode: 0o700 })
    writeFileAtomicSync(firedFile(home, agent), JSON.stringify(all, null, 1) + '\n', { mode: 0o600 })
    const crons = readFiredCron(home, agent)
    const line = cron?.trim()
    if (crons[name] === line) return
    if (line) crons[name] = line
    else delete crons[name]
    writeFileAtomicSync(firedCronFile(home, agent), JSON.stringify(crons, null, 1) + '\n', { mode: 0o600 })
  } catch {
    // a record that cannot be written must never stop a schedule
  }
}

/** The first line of a schedule's instructions, plain and short. */
export function purposeOf(text: string): string {
  for (const raw of scheduleBody(text).split(/\r?\n/)) {
    const line = raw.replace(/^[#>*\-\s]+/, '').trim()
    if (line) return line.length > 80 ? line.slice(0, 77) + '...' : line
  }
  return '(no instructions)'
}

const changedAt = (path: string): number => { try { return statSync(path).mtimeMs } catch { return 0 } }

/** Every schedule file with a `cron:` line (paused ones too, but not flagged missed). */
export function scheduleGlance(o: { home: string; agent: string; botDir: string; now: number }): GlanceEntry[] {
  const dir = join(o.botDir, 'schedules')
  let files: string[]
  try {
    files = readdirSync(dir).filter(f => f.endsWith('.md')).sort()
  } catch {
    return []
  }
  const fired = readFired(o.home, o.agent)
  const firedCron = readFiredCron(o.home, o.agent)
  let runs = new Map<string, { queuedAt: number; state: RunState }>()
  try { runs = lastRuns(schedulerDir(o.home, o.agent)) } catch { /* shown as none */ }
  // A `when:` check that ran and found nothing is a slot that was served: no run follows it, so only the check record shows it.
  const served = new Map<string, number>()
  try {
    for (const c of readChecks(o.home, o.agent)) {
      if (c.state === 'nothing' || c.state === 'fired') served.set(c.schedule, Math.max(served.get(c.schedule) ?? 0, c.due))
    }
  } catch { /* shown as none */ }
  const out: GlanceEntry[] = []
  for (const f of files) {
    let text: string
    try { text = readFileSync(join(dir, f), 'utf8') } catch { continue }
    const cron = parseCronFrontmatter(text)?.trim()
    if (!cron) continue
    const name = f.slice(0, -3)
    // A followed run that never arrived or failed (a manual one too) covers nothing; the scheduler's own fire record still does.
    const run = runs.get(name)
    const times = [fired[name], served.get(name), run && !NOT_A_RUN.has(run.state) ? run.queuedAt : undefined].filter((t): t is number => typeof t === 'number')
    const lastFired = times.length ? Math.max(...times) : null
    let missedSlot: number | null = null
    if (lastFired !== null && !isPaused(text)) {
      // Its time was changed since it fired: a slot of the new time before the change was never due. Only then does the file's
      // date count, since a moved or restored folder has new dates and may still have missed a run.
      const changed = firedCron[name] !== undefined && firedCron[name] !== cron
      const slot = triggerOf({ cron }).next(new Date(changed ? Math.max(lastFired, changedAt(join(dir, f))) : lastFired), 1)[0]
      if (slot && o.now - slot.getTime() > MISSED_GRACE_MS) missedSlot = slot.getTime()
    }
    out.push({ name, cron, words: triggerOf({ cron }).words(), purpose: purposeOf(text), lastFired, missedSlot })
  }
  return out
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** The text told at session start; '' when the agent has no schedules. At most MAX_GLANCE_LINES lines. */
export function formatGlance(entries: readonly GlanceEntry[]): string {
  if (!entries.length) return ''
  // Missed ones first: they are what the agent should act on.
  const sorted = [...entries].sort((a, b) => Number(b.missedSlot !== null) - Number(a.missedSlot !== null))
  const room = MAX_GLANCE_LINES - 1
  const shown = sorted.length > room ? sorted.slice(0, room - 1) : sorted
  const lines = ['Your schedules (schedules/*.md):']
  for (const e of shown) {
    const last = e.lastFired === null ? 'last fired: not recorded' : `last fired ${day(e.lastFired)}`
    const miss = e.missedSlot !== null ? ` MISSED (was due ${day(e.missedSlot)})` : ''
    lines.push(`- ${e.name}: ${e.words}; ${e.purpose}; ${last}${miss}`)
  }
  if (shown.length < sorted.length) lines.push(`- and ${sorted.length - shown.length} more (seeyourai schedules)`)
  return lines.join('\n')
}

/** The hook body: prints the glance, never throws. */
export function glanceText(o: { home: string; agent: string; botDir: string; now?: number }): string {
  try {
    return formatGlance(scheduleGlance({ ...o, now: o.now ?? Date.now() }))
  } catch {
    return ''
  }
}
