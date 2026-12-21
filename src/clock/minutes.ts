// Which minutes a tick fires, and the note of the last one fired.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** How far back a tick fires the minutes no tick reached (the one before ran long, or was not started). */
export const CATCH_UP_MINUTES = 10
/** The start of the minute `d` is in. */
export function minuteOf(d: Date): Date {
  return new Date(Math.floor(d.getTime() / 60_000) * 60_000)
}

/**
 * The minutes this tick fires, oldest first, the last one at the real time: those after `last` (the
 * minute the last tick fired), at most `cap` of them. None when this minute was fired already or a
 * newer one was (a late tick); only this one on the first tick, or when the clock went back by more than `cap` minutes. Pure.
 */
export function minutesToFire(last: number | null, now: Date, cap = CATCH_UP_MINUTES): Date[] {
  const current = minuteOf(now).getTime()
  if (last === null) return [now]
  // A little ahead is a tick that read its clock late and got the lock after a newer one fired: fire nothing.
  // Only a bigger jump back is the clock changing.
  if (last > current) return last - current < cap * 60_000 ? [] : [now]
  if (last === current) return []
  const out: Date[] = []
  for (let m = Math.max(last + 60_000, current - (cap - 1) * 60_000); m < current; m += 60_000) out.push(new Date(m))
  return [...out, now]
}

/** Held while a tick fires schedules: an OS file lock, so a tick that crashes or is killed lets go of it. */
export function tickLockPath(home: string): string {
  return join(home, '.watchdog', 'tick.lock')
}

/** The last minute a tick fired (epoch ms). */
function firedMinutePath(home: string): string {
  return join(home, '.watchdog', 'tick-minute')
}

export function lastFiredMinute(home: string): number | null {
  try {
    const n = Number(readFileSync(firedMinutePath(home), 'utf8').trim())
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

export function noteFiredMinute(home: string, now: Date): void {
  mkdirSync(join(home, '.watchdog'), { recursive: true })
  writeFileSync(firedMinutePath(home), `${minuteOf(now).getTime()}\n`)
}
