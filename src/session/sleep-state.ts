// Sleeping agents, on disk: the state record, the wake request, and the pure decisions made
// from them. docs/USING.md#sleep-when-idle has the whole picture.
//
//   <BOT_DIR>/.watchdog/idle-state.json   {"state": SleepState, "at": ms, "activeUntil"?: ms}
//   <BOT_DIR>/.watchdog/wake-request      why, one line: someone asked for it to wake
//   <BOT_DIR>/.watchdog/sleep-watcher     the pid of a watchdog that can put it to sleep
//
// idle-state.json is the contract the channel servers (channels/delivery-gate.ts) and the app
// API read: a missing, unreadable or unknown record is `awake`, so a failure here never makes a
// bot deaf.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { SLEEP_STATES, type SleepState } from './sleep-rules.ts'
import { lookAt } from '../screen/look.ts'

export type { SleepState }

export interface SleepRecord {
  state: SleepState
  /** When it entered this state (ms). */
  at: number
  /** The last activity seen when the tick decided to sleep (ms): anything newer wakes it. */
  activeUntil?: number
  /** Why it woke, for the log and the dashboard. */
  why?: string
  /** The agent asked to sleep itself mid-turn: the watchdog waits for the turn to end instead of calling the sleep off. */
  afterTurn?: boolean
}

const stateDirOf = (botDir: string) => join(botDir, '.watchdog')
export const idleStateFile = (botDir: string): string => join(stateDirOf(botDir), 'idle-state.json')
const wakeFile = (botDir: string) => join(stateDirOf(botDir), 'wake-request')
const watcherFile = (botDir: string) => join(stateDirOf(botDir), 'sleep-watcher')

/** Just the state of a record's text: `awake` for anything that is not a known one. */
export function parseSleepState(text: string | null): SleepState {
  return parseSleepRecord(text).state
}

export function parseSleepRecord(text: string | null): SleepRecord {
  const awake: SleepRecord = { state: 'awake', at: 0 }
  if (!text) return awake
  try {
    const o = JSON.parse(text) as Partial<SleepRecord> & { since?: unknown }
    if (!o || typeof o !== 'object' || !SLEEP_STATES.includes(o.state as SleepState)) return awake
    const at = typeof o.at === 'number' ? o.at : typeof o.since === 'string' ? Date.parse(o.since) || 0 : 0
    return {
      state: o.state as SleepState,
      at,
      ...(typeof o.activeUntil === 'number' ? { activeUntil: o.activeUntil } : {}),
      ...(typeof o.why === 'string' ? { why: o.why } : {}),
      ...(o.afterTurn === true ? { afterTurn: true } : {}),
    }
  } catch {
    return awake
  }
}

export function readSleepRecord(botDir: string): SleepRecord {
  try {
    return parseSleepRecord(readFileSync(idleStateFile(botDir), 'utf8'))
  } catch {
    return { state: 'awake', at: 0 }
  }
}

export const sleepStateOf = (botDir: string): SleepState => readSleepRecord(botDir).state

export async function readSleepState(botDir: string): Promise<SleepState> {
  return sleepStateOf(botDir)
}

/** Awake is written as no record at all: what every reader already takes as awake. */
export function writeSleepState(botDir: string, rec: SleepRecord): void {
  if (rec.state === 'awake') {
    rmSync(idleStateFile(botDir), { force: true })
    return
  }
  mkdirSync(stateDirOf(botDir), { recursive: true })
  writeFileAtomicSync(idleStateFile(botDir), `${JSON.stringify({ ...rec, since: new Date(rec.at).toISOString() })}\n`)
}

/** Ask a sleeping agent to wake. Harmless on an awake one: the watchdog clears it at launch. */
export function requestWake(botDir: string, why: string): void {
  try {
    mkdirSync(stateDirOf(botDir), { recursive: true })
    writeFileSync(wakeFile(botDir), `${why.replace(/\s+/g, ' ').slice(0, 200)}\n`)
  } catch { /* no folder: nothing to wake */ }
}

/** The pending wake request, removed as it is read; null = none. */
export function takeWakeRequest(botDir: string): string | null {
  try {
    const why = readFileSync(wakeFile(botDir), 'utf8').trim() || 'asked to wake'
    rmSync(wakeFile(botDir), { force: true })
    return why
  } catch {
    return null
  }
}

export function clearWakeRequest(botDir: string): void {
  rmSync(wakeFile(botDir), { force: true })
}

export const hasWakeRequest = (botDir: string): boolean => existsSync(wakeFile(botDir))

/** A watchdog that knows how to sleep says so, with its pid. One that does not (older code) never wrote it. */
export function markSleepWatcher(botDir: string, pid = process.pid): void {
  try {
    mkdirSync(stateDirOf(botDir), { recursive: true })
    writeFileSync(watcherFile(botDir), `${pid}\n`)
  } catch { /* best effort: without it the agent just never sleeps */ }
}

const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Is a watchdog that can put this agent to sleep running? Never sleep under one that cannot. */
export function sleepWatcherAlive(botDir: string, alive: (pid: number) => boolean = pidAlive): boolean {
  try {
    const pid = Number(readFileSync(watcherFile(botDir), 'utf8').trim())
    return Number.isInteger(pid) && pid > 0 && alive(pid)
  } catch {
    return false
  }
}

// ------------------------------------------------------------------ pure decisions

export type SleepDecision =
  | { sleep: true; activeUntil: number }
  | { sleep: false; reason: 'disabled' | 'refused' | 'not-awake' | 'busy' | 'blocked' | 'background' | 'subagents' | 'terminal-open' | 'not-idle-yet' | 'work-waiting' | 'no-watcher' }

/**
 * Should the tick put this agent to sleep now? Same pane guards as idle-clear (never while a turn
 * runs or a prompt is open); idle is measured from the newest of every activity signal given.
 */
export function decideSleep(o: {
  thresholdMs: number
  refused: boolean
  state: SleepState
  pane: string | null
  now: number
  /** Every "something happened" time known (ms; null = unknown). */
  activity: readonly (number | null | undefined)[]
  /** Mail in the inbox, a schedule waiting, a run in flight, a wake asked for. */
  workWaiting: boolean
  watcher: boolean
}): SleepDecision {
  if (!(o.thresholdMs > 0)) return { sleep: false, reason: 'disabled' }
  if (o.refused) return { sleep: false, reason: 'refused' }
  if (o.state !== 'awake') return { sleep: false, reason: 'not-awake' }
  const free = lookAt(o.pane).free
  if (free !== 'free') return { sleep: false, reason: free }
  const activeUntil = Math.max(0, ...o.activity.map(a => (typeof a === 'number' && Number.isFinite(a) ? a : 0)))
  if (o.now - activeUntil < o.thresholdMs) return { sleep: false, reason: 'not-idle-yet' }
  if (o.workWaiting) return { sleep: false, reason: 'work-waiting' }
  if (!o.watcher) return { sleep: false, reason: 'no-watcher' }
  return { sleep: true, activeUntil }
}

/**
 * Why an asleep agent should wake now, or null. Mail and web lines are looked at, not only wake
 * requests, so a message that came in by any path (another computer's mail, the app API, a write
 * that raced the sleep) wakes it.
 */
export function wakeReasonOf(o: {
  request: string | null
  inboxCount: number
  /** The newest inbound web line (ms), or null. */
  newestWebInMs: number | null
  /** Activity up to this time was seen before it slept; newer is news. */
  activeUntil: number
  waitingSchedules: number
}): string | null {
  if (o.request) return o.request
  if (o.inboxCount > 0) return `${o.inboxCount} mail${o.inboxCount === 1 ? '' : 's'} came in`
  if (o.newestWebInMs !== null && o.newestWebInMs > o.activeUntil) return 'a web chat message came in'
  if (o.waitingSchedules > 0) return 'a schedule is due'
  return null
}
