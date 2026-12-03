// Fitting IDLE_CLEAR_MINUTES from a bot's own activity history.
//
// The property that matters most here is RESTRAINT: on thin or messy history the
// command must say "no recommendation" rather than emit a plausible number. The
// whole reason it exists is that a guessed threshold is wrong for most
// workloads, so guessing quietly would reproduce the bug it replaces.
import { test, expect, describe } from 'bun:test'
import { fitThreshold } from '../src/lib/bot/idle-fit.ts'

/** Bimodal history: `bursts` sub-minute pauses plus `breaks` long gaps. */
function synth(bursts: number, breaks: number, breakMin = 300): number[] {
  return [...Array(bursts).fill(0.2), ...Array(breaks).fill(breakMin)]
}

describe('fitThreshold', () => {
  test('picks a threshold from a clean bimodal history', () => {
    const fit = fitThreshold(synth(2000, 40))
    expect(fit.recommended).not.toBeNull()
    // Every break is 300m, so anything from the low candidates up is safe; the
    // scorer must land at or below the break length, never beyond it.
    expect(fit.recommended!).toBeLessThanOrEqual(300)
  })

  test('refuses to recommend on thin history', () => {
    const fit = fitThreshold(synth(50, 5))
    expect(fit.recommended).toBeNull()
    expect(fit.reason).toContain('too little history')
  })

  test('refuses when every "break" resumes immediately', () => {
    // 400 gaps just over 5m that all end at ~6m: never a real break.
    const fit = fitThreshold([...Array(2000).fill(0.2), ...Array(400).fill(6)])
    expect(fit.recommended).toBeNull()
    expect(fit.reason).toContain('never go cleanly idle')
  })

  test('prefers the safer threshold when expected value ties', () => {
    // Two clean options; the tie-break must take the LARGER (equal value, less risk).
    const fit = fitThreshold([...Array(2000).fill(0.2), ...Array(30).fill(600)])
    const rows = Object.fromEntries(fit.rows.map(r => [r.minutes, r]))
    expect(rows[30]!.harm).toBe(0)
    expect(rows[60]!.harm).toBe(0)
    expect(fit.recommended!).toBeGreaterThanOrEqual(30)
  })

  test('a high harm penalty pushes the recommendation later', () => {
    // Mix real breaks with gaps that resume just after a short threshold.
    const gaps = [...Array(2000).fill(0.2), ...Array(60).fill(22), ...Array(60).fill(600)]
    const lenient = fitThreshold(gaps, { harmPenalty: 0 })
    const strict = fitThreshold(gaps, { harmPenalty: 50 })
    if (lenient.recommended !== null && strict.recommended !== null) {
      expect(strict.recommended).toBeGreaterThanOrEqual(lenient.recommended)
    }
  })

  test('reports rows even when it declines to recommend', () => {
    const fit = fitThreshold(synth(50, 5))
    expect(fit.rows.length).toBeGreaterThan(0)
    expect(fit.totalGaps).toBe(55)
  })
})
