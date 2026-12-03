// The failed-guess throttle: per IP, shared across secrets, doubling.

import { describe, expect, test } from 'bun:test'
import { parseCookies } from '../src/commands/auth-routes.ts'
import { createThrottle, lockoutMs, THROTTLE_BASE_LOCKOUT_MS, THROTTLE_FORGET_MS, THROTTLE_MAX_LOCKOUT_MS } from '../src/lib/access/throttle.ts'

describe('throttle — per IP, shared across secrets, doubling', () => {
  const quiet = () => createThrottle({ log: () => {} })
  test('5 failures → 15 min; each further lockout doubles; capped at 24 h', () => {
    expect(lockoutMs(1)).toBe(15 * 60_000)
    expect(lockoutMs(2)).toBe(30 * 60_000)
    expect(lockoutMs(3)).toBe(60 * 60_000)
    expect(lockoutMs(7)).toBe(16 * 3600_000) // 15·64 min
    expect(lockoutMs(8)).toBe(THROTTLE_MAX_LOCKOUT_MS) // 15·128 min > 24 h
    expect(lockoutMs(1000)).toBe(THROTTLE_MAX_LOCKOUT_MS)

    const t = quiet()
    let now = 1_000_000
    const lockOnce = () => {
      for (let i = 0; i < 4; i++) expect(t.fail('10.0.0.9', 'admin', now).locked).toBe(false)
      const r = t.fail('10.0.0.9', 'admin', now)
      expect(r.locked).toBe(true)
      return r.locked ? r.retryAfterSec : 0
    }
    expect(lockOnce()).toBe(15 * 60)
    expect(t.check('10.0.0.9', now + 60_000).locked).toBe(true)
    now += 15 * 60_000 + 1
    expect(t.check('10.0.0.9', now).locked).toBe(false)
    expect(lockOnce()).toBe(30 * 60)
    now += 30 * 60_000 + 1
    expect(lockOnce()).toBe(60 * 60)
  })

  test('the counter is per IP (and folds ::ffff:)', () => {
    const t = quiet()
    for (let i = 0; i < 5; i++) t.fail('192.0.2.40', 'admin', 0)
    expect(t.check('192.0.2.40', 1).locked).toBe(true)
    expect(t.check('::ffff:192.0.2.40', 1).locked).toBe(true)
    expect(t.check('192.0.2.41', 1).locked).toBe(false)
  })

  test('device and password failures share ONE budget', () => {
    const t = quiet()
    t.fail('ip', 'admin', 0); t.fail('ip', 'admin', 0); t.fail('ip', 'device', 0); t.fail('ip', 'device', 0)
    expect(t.check('ip', 0).locked).toBe(false)
    expect(t.fail('ip', 'device', 0).locked).toBe(true)
  })

  test('a right device secret clears only its own misses: it cannot launder guesses at the password', () => {
    const t = quiet()
    for (let i = 0; i < 3; i++) t.fail('ip', 'admin', 0)
    t.fail('ip', 'device', 0)
    t.succeed('ip', 'device')
    expect(t.failuresFor('ip')).toBe(3)
    t.fail('ip', 'admin', 0)
    t.succeed('ip', 'device')
    expect(t.fail('ip', 'admin', 0).locked).toBe(true)
  })

  test('the right secret clears its own misses', () => {
    const t = quiet()
    for (let i = 0; i < 4; i++) t.fail('ip', 'device', 0)
    t.succeed('ip', 'device')
    expect(t.failuresFor('ip')).toBe(0)
    for (let i = 0; i < 4; i++) expect(t.fail('ip', 'device', 0).locked).toBe(false)
  })

  test('an admin success clears everything, lockout level included', () => {
    const t = quiet()
    for (let i = 0; i < 5; i++) t.fail('ip', 'admin', 0)
    const later = THROTTLE_BASE_LOCKOUT_MS + 1
    t.fail('ip', 'device', later)
    t.succeed('ip', 'admin')
    expect(t.failuresFor('ip')).toBe(0)
    for (let i = 0; i < 4; i++) t.fail('ip', 'admin', later)
    const r = t.fail('ip', 'admin', later)
    expect(r.locked && r.retryAfterSec).toBe(15 * 60) // back to the first rung
  })

  test('a quiet day forgets the record (no escalation for a once-a-week mistype)', () => {
    const t = quiet()
    for (let i = 0; i < 5; i++) t.fail('ip', 'admin', 0)
    const after = THROTTLE_BASE_LOCKOUT_MS + THROTTLE_FORGET_MS + 10
    for (let i = 0; i < 4; i++) t.fail('ip', 'admin', after)
    const r = t.fail('ip', 'admin', after)
    expect(r.locked && r.retryAfterSec).toBe(15 * 60)
  })

  test('lockouts are logged with the IP only', () => {
    const lines: string[] = []
    const t = createThrottle({ log: l => lines.push(l) })
    for (let i = 0; i < 5; i++) t.fail('192.0.2.40', 'device', 0)
    expect(lines.length).toBe(1)
    expect(lines[0]).toContain('192.0.2.40')
    expect(lines[0]).not.toContain('device')
  })
})

// ------------------------------------------------------------------ cookies

test('parseCookies survives a malformed escape instead of throwing', () => {
  expect(parseCookies('a=%E0%A4%A; other=x')).toEqual({ a: '%E0%A4%A', other: 'x' })
})
