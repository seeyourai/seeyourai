// The advice layer is pure, so every branch that decides whether a bot spends
// on opus is testable without touching the network or the keychain.

import { test, expect, describe } from 'bun:test'
import { planAdvice, resetsIn } from '../src/lib/claude/plan-advice.ts'
import type { PlanLimitsResult, ScopedLimit } from '../src/lib/claude/plan-limits.ts'

function scoped(over: Partial<ScopedLimit> = {}): ScopedLimit {
  return {
    kind: 'weekly_all',
    group: 'weekly',
    pct: 10,
    severity: 'normal',
    resetsAt: null,
    model: null,
    active: true,
    ...over,
  }
}

function limits(over: Partial<Extract<PlanLimitsResult, { ok: true }>> = {}): PlanLimitsResult {
  const fiveHour = { pct: 5, resetsAt: null }
  const sevenDay = { pct: 10, resetsAt: null }
  return {
    ok: true,
    fiveHour,
    sevenDay,
    limits: [scoped({ kind: 'session', group: 'session', pct: fiveHour.pct }), scoped({ pct: sevenDay.pct })],
    tightest: scoped({ pct: sevenDay.pct }),
    extraUsage: { enabled: false, pct: 0, usedCredits: 0, monthlyLimit: 100 },
    plan: 'max',
    fetchedAt: new Date().toISOString(),
    ageSeconds: 0,
    source: 'live',
    stale: false,
    ...over,
  } as PlanLimitsResult
}

describe('silence is the default', () => {
  test('says nothing when there is headroom', () => {
    const a = planAdvice(limits())
    expect(a.speak).toBe(false)
    expect(a.text).toBe('')
    expect(a.level).toBe('headroom')
  })

  test('a failed read never nags on a per-turn hook', () => {
    const a = planAdvice({ ok: false, error: 'token expired' })
    expect(a.speak).toBe(false)
    expect(a.level).toBe('unknown')
  })

  test('...but session start still reports the failure once', () => {
    const a = planAdvice({ ok: false, error: 'token expired' }, { always: true })
    expect(a.speak).toBe(true)
    expect(a.text).toContain('token expired')
  })

  test('always overrides the quiet threshold', () => {
    const a = planAdvice(limits(), { always: true })
    expect(a.speak).toBe(true)
    expect(a.text).toContain('headroom')
  })
})

describe('escalation', () => {
  test('speaks once the tightest window crosses the threshold', () => {
    const a = planAdvice(limits({ sevenDay: { pct: 72, resetsAt: null }, tightest: scoped({ pct: 72 }) }))
    expect(a.speak).toBe(true)
    expect(a.level).toBe('watch')
    expect(a.pct).toBe(72)
  })

  test('tight steers sub-agents cheap', () => {
    const a = planAdvice(limits({ tightest: scoped({ pct: 85 }) }))
    expect(a.level).toBe('tight')
    expect(a.text).toContain('cheap')
  })

  test('critical warns that extra usage being off means work STOPS', () => {
    const a = planAdvice(limits({ tightest: scoped({ pct: 97 }) }))
    expect(a.level).toBe('critical')
    expect(a.text).toContain('Extra usage is OFF')
  })

  test('extra usage enabled drops the stops-outright warning', () => {
    const a = planAdvice(
      limits({ tightest: scoped({ pct: 97 }), extraUsage: { enabled: true, pct: 3, usedCredits: 3, monthlyLimit: 100 } }),
    )
    expect(a.level).toBe('critical')
    expect(a.text).not.toContain('Extra usage is OFF')
  })

  test("the API's own severity is a floor, so a low pct can still be a warning", () => {
    const a = planAdvice(limits({ tightest: scoped({ pct: 12, severity: 'warning' }) }))
    expect(a.level).toBe('watch')
  })
})

describe('per-model windows — the steer the header trick cannot produce', () => {
  test('names a model whose own weekly cap is tight while overall has room', () => {
    const a = planAdvice(
      limits({
        sevenDay: { pct: 40, resetsAt: null },
        tightest: scoped({ pct: 40 }),
        limits: [scoped({ pct: 40 }), scoped({ kind: 'weekly_scoped', model: 'Fable', pct: 93, active: false })],
      }),
    )
    // Overall is below the quiet threshold, but the model-scoped pressure is
    // exactly the actionable case — it must not be silently swallowed.
    expect(a.speak).toBe(true)
    expect(a.text).toContain('Fable (93%)')
    expect(a.text).toContain('prefer a model')
  })

  test('a scoped window with room is not flagged', () => {
    const a = planAdvice(
      limits({
        limits: [scoped({ pct: 10 }), scoped({ kind: 'weekly_scoped', model: 'Fable', pct: 12, active: false })],
      }),
    )
    expect(a.speak).toBe(false)
  })

  test('scoped windows are always listed in the numbers when we do speak', () => {
    const a = planAdvice(
      limits({
        limits: [scoped({ pct: 10 }), scoped({ kind: 'weekly_scoped', model: 'Opus', pct: 30, active: false })],
      }),
      { always: true },
    )
    expect(a.text).toContain('7d Opus 30%')
  })
})

describe('stale cache', () => {
  test('stale numbers still speak, with their age attached', () => {
    const a = planAdvice(limits({ tightest: scoped({ pct: 88 }), stale: true, ageSeconds: 3600, source: 'cache' }))
    expect(a.speak).toBe(true)
    expect(a.text).toContain('[60m old]')
  })

  test('a barely-expired cache does NOT get an age marker — that would be noise', () => {
    const a = planAdvice(limits({ tightest: scoped({ pct: 88 }), stale: true, ageSeconds: 240, source: 'cache' }))
    expect(a.speak).toBe(true)
    expect(a.text).not.toContain('old]')
  })

  test('a caller can opt out of stale', () => {
    const a = planAdvice(limits({ tightest: scoped({ pct: 88 }), stale: true, ageSeconds: 3600 }), {
      speakWhenStale: false,
    })
    expect(a.speak).toBe(false)
  })
})

describe('resetsIn', () => {
  const now = Date.parse('2026-01-22T12:00:00Z')
  test('renders hours and minutes', () => {
    expect(resetsIn('2026-01-22T15:30:00Z', now)).toBe('resets in 3h 30m')
  })
  test('drops a zero minutes component', () => {
    expect(resetsIn('2026-01-22T15:00:00Z', now)).toBe('resets in 3h')
  })
  test('minutes only under an hour', () => {
    expect(resetsIn('2026-01-22T12:20:00Z', now)).toBe('resets in 20m')
  })
  test('past windows read as resetting now, never negative', () => {
    expect(resetsIn('2026-01-22T11:00:00Z', now)).toBe('resets now')
  })
  test('null and garbage are survivable', () => {
    expect(resetsIn(null, now)).toBeNull()
    expect(resetsIn('not-a-date', now)).toBeNull()
  })
})
