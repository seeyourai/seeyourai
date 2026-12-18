// `seeyourai update`, the run record: where a home keeps the update's files, the last run's
// state (the dashboard's page reads it), and one history line per run.

import { readFileSync } from 'node:fs'
import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import type { Outcome } from './update-apply.ts'
import { short } from './update-plan.ts'

/** Where a home keeps the update's history, the last run's state, its output, and the lock. */
export function updateFiles(home: string): { dir: string; history: string; state: string; output: string; child: string; lock: string } {
  const dir = join(home, '.watchdog')
  return { dir, history: join(dir, 'update.log'), state: join(dir, 'update-last.json'), output: join(dir, 'update-run.log'), child: join(dir, 'update-child.log'), lock: join(dir, 'update.lock') }
}

export interface UpdateState {
  id: string
  pid: number
  state: 'running' | 'done'
  startedAt: string
  finishedAt?: string
  from?: 'cli' | 'dashboard'
  /** The checkout it updated: a home's dashboard shows only the runs of the checkout it runs. */
  dir?: string
  /** How the dashboard started it: its own launchd / systemd job, or a detached process. */
  how?: string
  oldSha?: string
  newSha?: string
  /** A binary install's: the version it was, and the one it is updated to (it has no commits). */
  oldVersion?: string
  newVersion?: string
  target?: string
  outcome?: Outcome | 'blocked' | 'up-to-date'
  reason?: string
  restored?: boolean
  todo?: string
  /** After an update: whether a tick came once the dashboard was back (absent = not checked). */
  schedules?: 'running' | 'not-running'
  /** While it runs: the commands that put the checkout back, should the run be ended part way (killed). */
  restore?: string
}

export function readUpdateState(home: string): UpdateState | null {
  try {
    const s = JSON.parse(readFileSync(updateFiles(home).state, 'utf8')) as UpdateState
    return s && typeof s.id === 'string' ? s : null
  } catch {
    return null
  }
}

export async function writeUpdateState(home: string, s: UpdateState): Promise<void> {
  const f = updateFiles(home)
  await mkdir(f.dir, { recursive: true })
  await writeFileAtomic(f.state, JSON.stringify(s, null, 2) + '\n')
}

/** One line per run: time, old, new, result. */
export async function appendUpdateHistory(home: string, s: UpdateState): Promise<void> {
  const f = updateFiles(home)
  await mkdir(f.dir, { recursive: true })
  const line = [new Date().toISOString(), `old=${s.oldSha ? short(s.oldSha) : '-'}`, `new=${s.newSha ? short(s.newSha) : '-'}`, `result=${s.outcome ?? '?'}`, ...(s.reason ? [`reason=${JSON.stringify(s.reason)}`] : []), ...(s.schedules ? [`schedules=${s.schedules}`] : [])].join(' ')
  await appendFile(f.history, line + '\n')
}

export const RUN_ID_RE = /^[A-Za-z0-9-]{1,64}$/
export const SHA_RE = /^[0-9a-f]{7,64}$/

/** The moment the last successful update put new code in place. Bots started before it run the old code. */
const codeUpdatedFile = (home: string): string => join(updateFiles(home).dir, 'code-updated-at')

export async function markCodeUpdated(home: string, at: number): Promise<void> {
  await mkdir(updateFiles(home).dir, { recursive: true })
  await writeFileAtomic(codeUpdatedFile(home), `${at}\n`)
}

export function readCodeUpdatedMs(home: string): number | null {
  try {
    const n = Number(readFileSync(codeUpdatedFile(home), 'utf8').trim())
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

/** A running bot is stale when its session began before the last update: it still runs the code it started with. */
export function runsOldCode(o: { startedMs: number | null; updatedMs: number | null }): boolean {
  return o.startedMs !== null && o.updatedMs !== null && o.startedMs < o.updatedMs
}
