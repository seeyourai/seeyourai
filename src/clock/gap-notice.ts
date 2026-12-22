// When a computer was off, asleep or not ticking for a long time, the first tick after it keeps ONE record of it:
// from, to, the runs that were due and not run, and those caught up (commands/tick.ts collects them as it decides each
// schedule). Home shows the newest one, quietly, until it is dismissed or 24 hours have passed; Activity has one line.
// Nothing is sent anywhere. A laptop that sleeps every night shows nothing, unless a daily run was missed.
//
// File: <home>/.watchdog/gaps.json  { gaps: GapRecord[] (oldest first, at most 20), dismissed: id | null }

import { spawnSync } from 'node:child_process'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { GAP_MIN_MS, GAP_NOTICE_MS, MAX_STORED_GAPS, MAX_STORED_RUNS, worthSaying, type GapRecord, type GapRun } from './gap-text.ts'

const MIN = 60_000
/** The longest stretch of a gap that is looked at for due runs (older ones are long past caring). */
export const GAP_SCAN_MS = 7 * 24 * 3600_000

const file = (home: string) => join(home, '.watchdog', 'gaps.json')

interface Store { gaps: GapRecord[]; dismissed: number | null }

function read(home: string): Store {
  try {
    const raw = JSON.parse(readFileSync(file(home), 'utf8')) as Partial<Store>
    const gaps = (Array.isArray(raw.gaps) ? raw.gaps : []).filter(g => g && typeof g.id === 'number' && typeof g.from === 'number' && typeof g.to === 'number' && Array.isArray(g.skipped))
    return { gaps, dismissed: typeof raw.dismissed === 'number' ? raw.dismissed : null }
  } catch {
    return { gaps: [], dismissed: null }
  }
}

function write(home: string, s: Store): void {
  mkdirSync(join(home, '.watchdog'), { recursive: true })
  writeFileAtomicSync(file(home), JSON.stringify(s) + '\n', { mode: 0o600 })
}

/** A gap without the runs of the agents `hidden` says yes to (the Steward's, for a caller it never answers); null when it has no others. */
export function gapWithout(g: GapRecord, hidden: (agent: string) => boolean): GapRecord | null {
  const its = g.skipped.filter(r => hidden(r.agent))
  if (!its.length) return g
  const skippedNames = g.skippedNames - its.length
  return skippedNames > 0 ? { ...g, skipped: g.skipped.filter(r => !its.includes(r)), skippedRuns: g.skippedRuns - its.reduce((n, r) => n + r.count, 0), skippedNames } : null
}

/** Keeps the runs one tick finds skipped and caught up, across every agent. */
export interface GapCollector {
  /** Runs of `name` that were due in the gap and not run (their slots, epoch ms). `often`: it runs more than once a day. */
  skip(agent: string, name: string, slots: readonly number[], often?: boolean): void
  /** A run that was due in the gap was run late. */
  caughtUp(): void
  result(): { skipped: GapRun[]; skippedRuns: number; skippedNames: number; late: number; missed: number }
}

export function createGapCollector(): GapCollector {
  const runs = new Map<string, GapRun>()
  let late = 0
  let missed = 0
  return {
    skip(agent, name, slots, often = false) {
      if (!slots.length) return
      if (!often) missed += slots.length
      const key = `${agent}\u0000${name}`
      const first = Math.min(...slots)
      const had = runs.get(key)
      if (had) { had.count += slots.length; had.first = Math.min(had.first, first) } else runs.set(key, { agent, name, count: slots.length, first })
    },
    caughtUp() { late++ },
    result() {
      const all = [...runs.values()].sort((a, b) => a.first - b.first || a.agent.localeCompare(b.agent) || a.name.localeCompare(b.name))
      return { skipped: all.slice(0, MAX_STORED_RUNS), skippedRuns: all.reduce((n, r) => n + r.count, 0), skippedNames: all.length, late, missed }
    },
  }
}

/**
 * The minutes in the gap (after `gapFrom`, before `firstFired`, the first minute this tick runs anyway) that `due`
 * says a schedule fired. At most GAP_SCAN_MS back. Epoch ms, oldest first.
 */
export function gapSlots(due: (d: Date) => boolean, gapFrom: number, firstFired: number): number[] {
  const end = Math.floor(firstFired / MIN) * MIN
  const out: number[] = []
  for (let t = Math.max(gapFrom + MIN, end - GAP_SCAN_MS); t < end; t += MIN) if (due(new Date(t))) out.push(t)
  return out
}

/** Does it run more than once a day? Looked at from one of its slots: anything in the 22 hours before (22, so a clock change does not matter). */
export function runsOften(due: (d: Date) => boolean, slot: number): boolean {
  for (let p = slot - MIN; p > slot - 22 * 60 * MIN; p -= MIN) if (due(new Date(p))) return true
  return false
}

/** When the OS booted (epoch ms), or null when it cannot be told cheaply. */
export function bootTimeMs(now = Date.now()): number | null {
  try {
    if (process.platform === 'darwin') {
      const r = spawnSync('sysctl', ['-n', 'kern.boottime'], { encoding: 'utf8', timeout: 2000 })
      const sec = /sec\s*=\s*(\d+)/.exec(r.stdout ?? '')?.[1]
      return sec ? Number(sec) * 1000 : null
    }
    if (process.platform === 'linux') {
      const up = Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0])
      return Number.isFinite(up) ? now - up * 1000 : null
    }
  } catch { /* not known */ }
  return null
}

/**
 * Keeps the record of a gap that began after the tick at `from` and ended at `to`. Nothing when it was shorter than 30
 * minutes, or when this gap (same `from`) is kept already, so two ticks that start together make one. Never throws.
 * Returns the record kept, or null.
 */
export function recordGap(home: string, o: { from: number; to: number; bootAt: number | null; collected: ReturnType<GapCollector['result']> }): GapRecord | null {
  try {
    if (o.to - o.from < GAP_MIN_MS) return null
    const s = read(home)
    if (s.gaps.some(g => g.id === o.from)) return null
    const cause = o.bootAt !== null && o.bootAt > o.from && o.bootAt <= o.to ? 'off' : 'not-running'
    const rec: GapRecord = { id: o.from, from: o.from, to: o.to, cause, ...o.collected }
    write(home, { gaps: [...s.gaps, rec].sort((a, b) => a.id - b.id).slice(-MAX_STORED_GAPS), dismissed: s.dismissed })
    return rec
  } catch {
    return null
  }
}

/** Every gap worth a line, newest first (Activity). */
export function skippedGaps(home: string): GapRecord[] {
  return read(home).gaps.filter(worthSaying).sort((a, b) => b.id - a.id)
}

/** The notice for Home: the newest gap, if it is worth a line (worthSaying), is not dismissed and it ended under 24 hours ago. */
export function gapNotice(home: string, now: number): GapRecord | null {
  const s = read(home)
  const newest = s.gaps.reduce<GapRecord | null>((a, g) => (!a || g.id > a.id ? g : a), null)
  if (!newest || !worthSaying(newest)) return null
  if (s.dismissed !== null && s.dismissed >= newest.id) return null
  if (now - newest.to > GAP_NOTICE_MS || now < newest.to - GAP_NOTICE_MS) return null
  return newest
}

/** Hides the notice for gap `id` (and every older one). A newer gap shows again. */
export function dismissGap(home: string, id: number): void {
  const s = read(home)
  write(home, { gaps: s.gaps, dismissed: Math.max(id, s.dismissed ?? 0) })
}
