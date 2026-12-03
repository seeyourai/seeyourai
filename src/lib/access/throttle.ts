// FAILED-GUESS THROTTLE for every shared secret the daemon checks. ONE counter per SOURCE IP
// across all secrets: with one per secret, a device would get five tries at each.
//
//   - 5 failures → locked out for 15 minutes; each further lockout doubles it, up to 24 hours.
//   - while locked out nothing is checked.
//   - a SUCCESS clears only the failures FOR THE SECRET THAT WAS PROVED: proving your own
//     access request must not launder guesses at the password. An ADMIN success (password,
//     recovery code, enrollment code) clears the whole record.
//   - a record with no failure for 24 hours and no lockout is forgotten.
//
// In memory only: a guesser cannot restart the daemon, and a bug here cannot lock the operator
// out for good.

const THROTTLE_MAX_FAILURES = 5
export const THROTTLE_BASE_LOCKOUT_MS = 15 * 60 * 1000
export const THROTTLE_MAX_LOCKOUT_MS = 24 * 60 * 60 * 1000
/** A record idle this long (no failure, no live lockout) is dropped. */
export const THROTTLE_FORGET_MS = 24 * 60 * 60 * 1000

/**
 * What was being guessed. 'admin' = password / recovery code / enrollment code;
 * 'device' = a device-approval request's secret (lib/access/device-requests).
 */
export type SecretKind = 'admin' | 'device'

type Rec = {
  /** Live failures per secret since the last lockout (or success for that secret). */
  failures: Map<SecretKind, number>
  /** How many lockouts this IP has earned — sets the next lockout's length. */
  level: number
  /** Locked out until this time (0 = not locked). */
  until: number
  lastFailureAt: number
}

export type ThrottleCheck = { locked: false } | { locked: true; retryAfterSec: number }

export interface Throttle {
  /** Is this IP locked out right now? Check BEFORE verifying anything. */
  check(ip: string | null | undefined, now?: number): ThrottleCheck
  /** Record one wrong answer. Returns the lockout it triggered, if any. */
  fail(ip: string | null | undefined, kind: SecretKind, now?: number): ThrottleCheck
  /** Record a right answer (see the rules above for what it clears). */
  succeed(ip: string | null | undefined, kind: SecretKind): void
  /** Test/inspection only. */
  failuresFor(ip: string | null | undefined): number
}

/** One key per caller. IPv4-mapped IPv6 is folded so "::ffff:1.2.3.4" and "1.2.3.4" share a counter. */
function throttleKey(ip: string | null | undefined): string {
  const s = (ip ?? '').trim().toLowerCase()
  if (!s) return '<unknown>'
  return s.startsWith('::ffff:') ? s.slice('::ffff:'.length) : s
}

export function lockoutMs(level: number): number {
  // level 1 → 15 min, 2 → 30, 3 → 60 … capped. Guard the shift against a huge level.
  const n = Math.max(1, Math.min(level, 32))
  return Math.min(THROTTLE_BASE_LOCKOUT_MS * 2 ** (n - 1), THROTTLE_MAX_LOCKOUT_MS)
}

export function createThrottle(opts: { log?: (line: string) => void } = {}): Throttle {
  const recs = new Map<string, Rec>()
  const log = opts.log ?? ((line: string) => process.stderr.write(line + '\n'))

  const live = (key: string, now: number): Rec | null => {
    const r = recs.get(key)
    if (!r) return null
    if (r.until <= now && now - r.lastFailureAt > THROTTLE_FORGET_MS) {
      recs.delete(key)
      return null
    }
    return r
  }
  const prune = (now: number) => {
    if (recs.size < 1000) return
    for (const k of [...recs.keys()]) live(k, now)
  }
  const total = (r: Rec) => [...r.failures.values()].reduce((a, b) => a + b, 0)

  return {
    check(ip, now = Date.now()) {
      const r = live(throttleKey(ip), now)
      if (!r || r.until <= now) return { locked: false }
      return { locked: true, retryAfterSec: Math.max(1, Math.ceil((r.until - now) / 1000)) }
    },
    fail(ip, kind, now = Date.now()) {
      prune(now)
      const key = throttleKey(ip)
      let r = live(key, now)
      if (!r) {
        r = { failures: new Map(), level: 0, until: 0, lastFailureAt: now }
        recs.set(key, r)
      }
      // A failure recorded while still locked out should not happen (callers
      // check first); if it does, it extends nothing.
      if (r.until > now) return { locked: true, retryAfterSec: Math.ceil((r.until - now) / 1000) }
      r.lastFailureAt = now
      r.failures.set(kind, (r.failures.get(kind) ?? 0) + 1)
      if (total(r) < THROTTLE_MAX_FAILURES) return { locked: false }
      r.level++
      const ms = lockoutMs(r.level)
      r.until = now + ms
      r.failures.clear()
      // IP only — never which secret, never what was typed.
      log(`daemon: LOCKOUT ${key} for ${Math.round(ms / 60000)} min after ${THROTTLE_MAX_FAILURES} wrong secrets (lockout #${r.level})`)
      return { locked: true, retryAfterSec: Math.ceil(ms / 1000) }
    },
    succeed(ip, kind) {
      const key = throttleKey(ip)
      const r = recs.get(key)
      if (!r) return
      if (kind === 'admin') { recs.delete(key); return }
      r.failures.delete(kind)
    },
    failuresFor(ip) {
      const r = recs.get(throttleKey(ip))
      return r ? total(r) : 0
    },
  }
}
