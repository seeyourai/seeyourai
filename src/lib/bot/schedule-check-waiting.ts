// A schedule whose `when:` check is waiting for the owner's OK does not run at all. Saying so in one line of
// `seeyourai schedules` was not enough: an agent told its owner an alarm was set that had never run. So:
//
// - the tick notes each version of a waiting check (the approval hash) the first time it sees it, and the agent
//   is told at once, once per version: saved, but NOT running until the owner approves (noteWaitingCheck),
// - `agent brain-check` warns when an enabled one has waited more than WAITED_TOO_LONG_MS (waitingCheckFindings),
// - Home lists them under "Waiting on you" with the command in full and an Approve button (gatherWaitingChecks).
//
// What is kept here is only when a version was first seen and whether the agent was told. It is NOT an approval
// and never decides whether a check runs: that is schedule-check-approval.ts alone. It lives in the scheduler's own
// folder under the seeyourai home, beside fired.json, not in the agent's folder.

import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { writeFileAtomicSync } from '../core/atomic-write.ts'
import { checkApprovalStatus, checkCommandHash } from './schedule-check-approval.ts'
import { isPaused, parseWhen, scheduleBody, whenTimeoutSec } from './schedule-file.ts'
import { schedulerDir } from './schedule-runs.ts'

/** brain-check warns once an enabled schedule's check has waited longer than this. */
export const WAITED_TOO_LONG_MS = 3 * 3_600_000

export interface WaitingSeen {
  /** The approval hash of the version first seen waiting (checkCommandHash). */
  hash: string
  /** When the tick first saw this version waiting, epoch ms. */
  since: number
  /** When the agent was told, epoch ms. Absent: not told yet (the tick tries again next minute). */
  told?: number
}

const seenFile = (home: string, agent: string) => join(schedulerDir(home, agent), 'checks-waiting.json')

export function readWaitingSeen(home: string, agent: string): Record<string, WaitingSeen> {
  try {
    const raw = JSON.parse(readFileSync(seenFile(home, agent), 'utf8')) as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Record<string, WaitingSeen> = {}
    for (const [k, v] of Object.entries(raw)) {
      const x = v as WaitingSeen | null
      if (x && typeof x === 'object' && typeof x.hash === 'string' && Number.isFinite(x.since)) {
        out[k] = { hash: x.hash, since: x.since, ...(Number.isFinite(x.told) ? { told: x.told } : {}) }
      }
    }
    return out
  } catch {
    return {}
  }
}

function writeWaitingSeen(home: string, agent: string, map: Record<string, WaitingSeen>): void {
  mkdirSync(schedulerDir(home, agent), { recursive: true, mode: 0o700 })
  writeFileAtomicSync(seenFile(home, agent), JSON.stringify(map, null, 1) + '\n', { mode: 0o600 })
}

/** What the agent is told, once per version of the check. Plain, and says what to tell the owner. */
export function waitingCheckNotice(agent: string, schedule: string): string {
  return [
    `Your schedule "${schedule}" is saved, but it is NOT running: its when: check waits for the owner's OK, and nothing in it runs until they approve that exact command.`,
    `Do not tell the owner it is set. Tell them it needs their OK first: on the dashboard's Home, under Waiting on you, or at their own terminal with: seeyourai schedule approve ${agent} ${schedule}`,
    'You cannot approve it yourself. If you change the when: line again, it waits for a new OK.',
  ].join('\n')
}

export interface NoteResult {
  /** This version is waiting and the agent has not been told yet. */
  tell: boolean
  hash: string
  since: number
}

/**
 * The tick, for one enabled schedule with a `when:` check. Records the first time this version was seen waiting;
 * answers `tell` until markTold says it was told. An approved or declined check is forgotten here (null).
 */
export function noteWaitingCheck(home: string, agent: string, schedule: string, command: string, timeoutSec: number, now: number): NoteResult | null {
  const map = readWaitingSeen(home, agent)
  if (checkApprovalStatus(home, agent, schedule, command, timeoutSec) !== 'pending') {
    if (map[schedule]) {
      delete map[schedule]
      writeWaitingSeen(home, agent, map)
    }
    return null
  }
  const hash = checkCommandHash(command, timeoutSec)
  const e = map[schedule]
  if (e && e.hash === hash) return { tell: e.told === undefined, hash, since: e.since }
  map[schedule] = { hash, since: now }
  writeWaitingSeen(home, agent, map)
  return { tell: true, hash, since: now }
}

/** The agent was told about this version (by the tick, or by the dashboard's own notice when it saved the file). */
export function markWaitingTold(home: string, agent: string, schedule: string, hash: string, now: number): void {
  const map = readWaitingSeen(home, agent)
  const e = map[schedule]
  map[schedule] = e && e.hash === hash ? { ...e, told: now } : { hash, since: now, told: now }
  writeWaitingSeen(home, agent, map)
}

/** Drop what is kept for schedules that are no longer there (removed, renamed). */
export function forgetGoneWaiting(home: string, agent: string, present: ReadonlySet<string>): void {
  const map = readWaitingSeen(home, agent)
  const gone = Object.keys(map).filter(k => !present.has(k))
  if (!gone.length) return
  for (const k of gone) delete map[k]
  writeWaitingSeen(home, agent, map)
}

export interface WaitingCheck {
  agent: string
  schedule: string
  /** The prompt's first line: what the schedule is for. */
  purpose: string
  /** The exact command the owner approves, never cut. */
  command: string
  timeoutSec: number
  hash: string
  /** Since when it has waited, epoch ms: when the tick first saw this version, else the file's last change. */
  since: number
}

const firstLine = (body: string): string => body.split('\n').map(l => l.replace(/^#+\s*/, '').trim()).find(Boolean) ?? ''

/** One agent's enabled schedules whose check waits for the owner's OK, as they are on disk now. */
export function waitingChecksOf(home: string, agent: string, botDir: string): WaitingCheck[] {
  const dir = join(botDir, 'schedules')
  let files: string[]
  try {
    files = readdirSync(dir).filter(f => f.endsWith('.md')).sort()
  } catch {
    return []
  }
  const seen = readWaitingSeen(home, agent)
  const out: WaitingCheck[] = []
  for (const f of files) {
    const path = join(dir, f)
    let text: string
    try { text = readFileSync(path, 'utf8') } catch { continue }
    if (isPaused(text)) continue
    const command = parseWhen(text)
    if (!command) continue
    const schedule = basename(f, '.md')
    const timeoutSec = whenTimeoutSec(text)
    if (checkApprovalStatus(home, agent, schedule, command, timeoutSec) !== 'pending') continue
    const hash = checkCommandHash(command, timeoutSec)
    const s = seen[schedule]
    let since = s && s.hash === hash ? s.since : NaN
    if (!Number.isFinite(since)) {
      try { since = statSync(path).mtimeMs } catch { since = Date.now() }
    }
    out.push({ agent, schedule, purpose: firstLine(scheduleBody(text)), command, timeoutSec, hash, since })
  }
  return out
}

/** For brain-check: the enabled ones that have waited longer than WAITED_TOO_LONG_MS. */
export function longWaitingChecks(home: string, agent: string, botDir: string, now: number): WaitingCheck[] {
  return waitingChecksOf(home, agent, botDir).filter(w => now - w.since > WAITED_TOO_LONG_MS)
}

/** "3 hours" / "2 days": how long, in words. */
export function waitedWords(ms: number): string {
  const h = Math.max(1, Math.floor(ms / 3_600_000))
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'}`
  const d = Math.floor(h / 24)
  return `${d} days`
}
