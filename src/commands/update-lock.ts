// `seeyourai update`, one run at a time: the home's lock (its record and output files) and the
// install's (a checkout's in its git dir; a release binary's beside it), shared by the CLI and
// the dashboard's Update button.

import { mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { pidAlive } from '../lib/system/proc.ts'
import { processStart } from '../lib/system/process-start.ts'
import { updateFiles } from './update-state.ts'

/**
 * The install's own lock, as two homes may run the same one: a checkout's in its git dir, a
 * release binary's (a file) beside it, `.<name>.update.lock`. null = neither.
 */
export function checkoutLockFile(dir: string): string | null {
  try {
    if (statSync(dir).isFile()) return join(dirname(dir), `.${basename(dir)}.update.lock`)
  } catch {
    return null
  }
  try {
    const r = Bun.spawnSync(['git', '--no-optional-locks', '-C', dir, 'rev-parse', '--absolute-git-dir'], { stdout: 'pipe', stderr: 'ignore' })
    const g = r.exitCode === 0 ? r.stdout.toString().trim() : ''
    return g ? join(g, 'seeyourai-update.lock') : null
  } catch {
    return null
  }
}

/**
 * Who holds an update lock. handoff: the dashboard took it for the run it is starting.
 * started: when the holder's process started, in seconds since the epoch (processStart), so a
 * pid reused after a reboot is not taken for it. at: when the holder last showed it is working
 * (it is refreshed between the run's steps).
 */
export interface UpdateLock { id: string; pid: number; at: string; handoff?: boolean; started?: number | null }

/**
 * A dashboard's hand-off the run never picked up stops counting after this long. The job takes
 * it over as the first thing it does, so this only has to cover the job being started.
 */
export const HANDOFF_MS = 5 * 60_000
/**
 * A holder whose process cannot be told from another that got its pid (its start time cannot be
 * read) counts only while it refreshed the lock this recently. One whose start time matches is
 * never judged stale for its age: two runs moving one checkout is worse than a stuck one.
 */
export const LOCK_MAX_MS = 30 * 60_000
/** How far two readings of one process's start time may differ: ps says whole seconds. */
export const START_SLACK_S = 2
/**
 * The same on Linux, wider: there the start time is btime (/proc/stat) plus ticks since boot, and
 * btime is the wall clock minus uptime, so it moves when the clock is stepped (NTP) or a VM
 * resumes from suspend; a live holder would then read as a recycled pid and lose its lock to a
 * second run. 60 s covers an NTP step. Its cost is the other direction, which fails safe: a pid
 * reused within 60 s of the holder's start (a reboot right after it started) keeps the lock
 * held, and the refusal names that pid. A step or suspend longer than 60 s still breaks a
 * live holder's lock.
 */
export const START_SLACK_LINUX_S = 60
export const startSlack = (platform: NodeJS.Platform = process.platform): number => (platform === 'linux' ? START_SLACK_LINUX_S : START_SLACK_S)

/** This process, as a lock holder. */
export function lockHolderMe(id: string, extra: Partial<UpdateLock> = {}): UpdateLock {
  return { id, pid: process.pid, at: new Date().toISOString(), started: processStart(process.pid), ...extra }
}

function parseLock(raw: string): UpdateLock | null {
  try {
    const l = JSON.parse(raw) as UpdateLock
    return l && typeof l.id === 'string' && Number.isInteger(l.pid) && typeof l.at === 'string' ? l : null
  } catch {
    return null
  }
}

/**
 * Is this holder still running? Its process is alive; a hand-off is younger than HANDOFF_MS; and
 * it is the same process (its start time matches), or, when that cannot be told, it refreshed
 * the lock within LOCK_MAX_MS.
 */
export function lockLive(
  l: UpdateLock,
  now = Date.now(),
  alive: (pid: number) => boolean = pidAlive,
  startOf: (pid: number) => number | null = pid => processStart(pid),
  slack: number = startSlack(),
): boolean {
  if (!alive(l.pid)) return false
  const age = now - Date.parse(l.at) // NaN (no time) counts as too old
  if (l.handoff && !(age <= HANDOFF_MS)) return false
  const s = typeof l.started === 'number' ? startOf(l.pid) : null
  if (s !== null) return Math.abs(s - (l.started as number)) <= slack // another process now has that pid, or it is the holder
  return age <= LOCK_MAX_MS
}

function holderAt(file: string, now = Date.now()): UpdateLock | null {
  try {
    const l = parseLock(readFileSync(file, 'utf8'))
    return l && lockLive(l, now) ? l : null
  } catch {
    return null
  }
}

const BUSY = Symbol('busy')

/**
 * Run `fn` holding `<file>.break`, itself taken with O_EXCL: every change to a lock other than
 * creating it (O_EXCL), its holder dropping or refreshing it — clearing a stale one, taking over a
 * hand-off — happens under it, so two runs that both judged a lock stale cannot both clear it and
 * remove a third's fresh lock between them. BUSY = another run holds it. One left by a run that
 * died holding it (older than 10 s: nothing holds it longer than a read and a write) is cleared
 * and taken.
 */
function underBreaker<T>(file: string, fn: () => T): T | typeof BUSY {
  const brk = `${file}.break`
  const take = (): boolean => {
    try {
      writeFileSync(brk, `${process.pid}\n`, { flag: 'wx' })
      return true
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      return false
    }
  }
  if (!take()) {
    let old = true
    try { old = Date.now() - statSync(brk).mtimeMs > 10_000 } catch { /* gone meanwhile */ }
    if (!old) return BUSY
    try { unlinkSync(brk) } catch { /* someone else did */ }
    if (!take()) return BUSY
  }
  try {
    return fn()
  } finally {
    try { unlinkSync(brk) } catch { /* fine */ }
  }
}

type LockTry = { ok: true } | { ok: false; holder: UpdateLock | null; why?: string }

/** Waits between attempts at a lock another run is changing: 50 ms doubling, about 1.5 s in all. */
const LOCK_TRIES = 6
/** What those waits sleep by. A test swaps in a fake one, so a lock that stays busy costs no time. */
export const lockBackoff = { sleep: (ms: number): void => Bun.sleepSync(ms) }
const backoff = (attempt: number) => lockBackoff.sleep(Math.min(50 * 2 ** attempt, 800))

/**
 * Take one lock file: created with O_EXCL, so of two runs started together exactly one gets it.
 * A lock whose holder is gone is cleared. `takeOver`: the id the dashboard handed this run.
 */
function acquireAt(file: string, me: UpdateLock, o: { takeOver?: string } = {}): LockTry {
  mkdirSync(dirname(file), { recursive: true })
  const body = JSON.stringify(me) + '\n'
  let busy = false
  for (let attempt = 0; attempt < LOCK_TRIES; attempt++) {
    if (attempt > 0 && busy) backoff(attempt - 1)
    busy = false
    try {
      writeFileSync(file, body, { flag: 'wx' })
      return { ok: true }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    let raw: string
    try {
      raw = readFileSync(file, 'utf8')
    } catch {
      continue // released meanwhile
    }
    const cur = parseLock(raw)
    if (cur && o.takeOver && cur.id === o.takeOver) {
      const took = underBreaker(file, () => {
        let now = ''
        try { now = readFileSync(file, 'utf8') } catch { return false }
        if (now !== raw) return false
        writeFileAtomicSync(file, body)
        return true
      })
      if (took === true) return { ok: true }
      busy = took === BUSY
      continue
    }
    if (cur && lockLive(cur)) return { ok: false, holder: cur }
    // Unreadable and fresh: someone is writing it this instant.
    if (!cur) {
      let age = Infinity
      try { age = Date.now() - statSync(file).mtimeMs } catch { continue }
      if (age < 5000) { busy = true; continue }
    }
    // Stale: clear it, only if it is still the one judged stale.
    const cleared = underBreaker(file, () => {
      let now: string
      try { now = readFileSync(file, 'utf8') } catch { return true }
      if (now !== raw) return true // replaced: look again
      unlinkSync(file)
      return true
    })
    busy = cleared === BUSY
  }
  // Not a live holder: the lock was being written or cleared by another run every time it was looked at.
  return { ok: false, holder: null, why: `another run was changing ${file} (or ${file}.break) each time it was tried; try again in a moment` }
}

function releaseAt(file: string, id: string): void {
  try {
    if (parseLock(readFileSync(file, 'utf8'))?.id === id) unlinkSync(file)
  } catch {
    // not there
  }
}

/** Refresh `at` in a lock `id` still holds: it is still working. */
function beatAt(file: string, id: string): void {
  try {
    const cur = parseLock(readFileSync(file, 'utf8'))
    if (cur?.id === id) writeFileAtomicSync(file, JSON.stringify({ ...cur, at: new Date().toISOString() }) + '\n')
  } catch {
    // gone: nothing to refresh
  }
}

/** The live holder of this home's update lock; null = nobody runs an update from this home. */
export function updateLockHolder(home: string, now = Date.now()): UpdateLock | null {
  return holderAt(updateFiles(home).lock, now)
}

/** Who holds the home's lock or the checkout's; null = neither is held. */
export function updateHolder(home: string, dir: string, now = Date.now()): UpdateLock | null {
  const c = checkoutLockFile(dir)
  return updateLockHolder(home, now) ?? (c ? holderAt(c, now) : null)
}

export type Locks =
  | { ok: true; release: () => void; beat: () => void }
  | { ok: false; holder: UpdateLock | null; file: string; why?: string }

/**
 * Take both locks for a run: the home's (its record and output files) and the checkout's (in its
 * git dir: two homes on one checkout must not move it together). Both or neither, also when
 * taking the second throws.
 */
export function takeUpdateLocks(home: string, dir: string, me: UpdateLock, o: { takeOver?: string } = {}): Locks {
  const files = [updateFiles(home).lock, checkoutLockFile(dir)].filter((f): f is string => !!f)
  const held: string[] = []
  const drop = () => { for (const h of held) releaseAt(h, me.id) }
  try {
    for (const f of files) {
      const r = acquireAt(f, me, o)
      if (!r.ok) {
        drop()
        return { ok: false, holder: r.holder, file: f, ...(r.why ? { why: r.why } : {}) }
      }
      held.push(f)
    }
  } catch (e) {
    drop()
    throw e
  }
  return { ok: true, release: drop, beat: () => { for (const h of held) beatAt(h, me.id) } }
}

/** Drop both locks if `id` holds them: a dashboard hand-off the run did not take over. */
export function releaseUpdateLocks(home: string, dir: string, id: string): void {
  releaseAt(updateFiles(home).lock, id)
  const c = checkoutLockFile(dir)
  if (c) releaseAt(c, id)
}
