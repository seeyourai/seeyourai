import { describe, expect, test } from 'bun:test'
import { decideClear, idleFacts, type ClearDecision } from '../src/commands/idle-clear.ts'

const IDLE_PANE = '⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents'
const BUSY_PANE = '✻ Crunched for 2m 43s\n⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt · ← for ag…'
const PROMPT_PANE = 'Do you want to proceed?\n❯ 1. Yes\n  2. No\nEnter to confirm'

const HOUR = 60 * 60 * 1000

describe('decideClear', () => {
  test('disabled when threshold is 0', () => {
    expect(decideClear({ pane: IDLE_PANE, idleMs: 99 * HOUR, thresholdMs: 0 }))
      .toEqual({ clear: false, reason: 'disabled' })
  })

  test('never clears while a turn is running', () => {
    expect(decideClear({ pane: BUSY_PANE, idleMs: 99 * HOUR, thresholdMs: HOUR }))
      .toEqual({ clear: false, reason: 'busy' })
  })

  // The important one: /clear typed into a numbered permission dialog would
  // ANSWER it, on an agent running --dangerously-skip-permissions.
  test('never clears while blocked on a prompt', () => {
    expect(decideClear({ pane: PROMPT_PANE, idleMs: 99 * HOUR, thresholdMs: HOUR }))
      .toEqual({ clear: false, reason: 'blocked' })
  })

  test('does not clear before the threshold', () => {
    expect(decideClear({ pane: IDLE_PANE, idleMs: 30 * 60 * 1000, thresholdMs: HOUR }))
      .toEqual({ clear: false, reason: 'not-idle-yet' })
  })

  test('clears when genuinely idle past the threshold', () => {
    expect(decideClear({ pane: IDLE_PANE, idleMs: 2 * HOUR, thresholdMs: HOUR }))
      .toEqual({ clear: true, reason: 'idle' })
  })

  test('an unreadable pane is treated as busy, not idle', () => {
    expect(decideClear({ pane: null, idleMs: 99 * HOUR, thresholdMs: HOUR }))
      .toEqual({ clear: false, reason: 'busy' })
  })
})

describe('a session already cleared is not cleared again', () => {
  const MIN = 60_000

  test('no turn since the last clear: already-clear, not idle', () => {
    expect(decideClear({ pane: IDLE_PANE, idleMs: 2 * HOUR, thresholdMs: HOUR, turnSinceClear: false }))
      .toEqual({ clear: false, reason: 'already-clear' })
  })

  test('the pane guards still come first', () => {
    expect(decideClear({ pane: PROMPT_PANE, idleMs: 2 * HOUR, thresholdMs: HOUR, turnSinceClear: false }).reason).toBe('blocked')
    expect(decideClear({ pane: BUSY_PANE, idleMs: 2 * HOUR, thresholdMs: HOUR, turnSinceClear: false }).reason).toBe('busy')
  })

  test('idleFacts: a turn newer than the clear is something to clear', () => {
    expect(idleFacts({ now: 100 * MIN, markerMs: 10 * MIN, lastTurnMs: 20 * MIN, clearedMs: 5 * MIN }))
      .toEqual({ idleMs: 80 * MIN, turnSinceClear: true })
  })

  test('idleFacts: nothing since the clear', () => {
    expect(idleFacts({ now: 100 * MIN, markerMs: 30 * MIN, lastTurnMs: 20 * MIN, clearedMs: 30 * MIN }))
      .toEqual({ idleMs: 70 * MIN, turnSinceClear: false })
  })

  test('idleFacts: a turn the minute screen missed still restarts the idle window', () => {
    expect(idleFacts({ now: 100 * MIN, markerMs: 10 * MIN, lastTurnMs: 90 * MIN, clearedMs: null }).idleMs).toBe(10 * MIN)
  })

  test('idleFacts: no clear yet, or an unreadable transcript, clears as before', () => {
    expect(idleFacts({ now: 100 * MIN, markerMs: 10 * MIN, lastTurnMs: 20 * MIN, clearedMs: null }).turnSinceClear).toBe(true)
    expect(idleFacts({ now: 100 * MIN, markerMs: 10 * MIN, lastTurnMs: null, clearedMs: 50 * MIN })).toEqual({ idleMs: 90 * MIN, turnSinceClear: true })
  })

  // A day of minute ticks on a bot nobody talks to, the way idleClear runs them: the clear
  // touches the marker and records itself. It used to be cleared every 30 minutes, all day.
  function quietDay(turns: number[], o: { remember: boolean }): number[] {
    const threshold = 30 * MIN
    let markerMs = 0
    let clearedMs: number | null = null
    const clears: number[] = []
    for (let now = MIN; now <= 24 * 60 * MIN; now += MIN) {
      const lastTurnMs = turns.filter(t => t <= now).at(-1) ?? null
      let d: ClearDecision = decideClear({ pane: IDLE_PANE, idleMs: now - markerMs, thresholdMs: threshold })
      if (d.clear) d = decideClear({ pane: IDLE_PANE, thresholdMs: threshold, ...idleFacts({ now, markerMs, lastTurnMs, clearedMs: o.remember ? clearedMs : null }) })
      if (!d.clear) continue
      clears.push(now / MIN)
      markerMs = now
      clearedMs = now
    }
    return clears
  }

  test('one clear per quiet spell, not one every threshold', () => {
    expect(quietDay([0], { remember: false }).length).toBe(48) // the old metronome
    expect(quietDay([0], { remember: true })).toEqual([30])
  })

  test('a later turn earns exactly one more clear, a threshold after it', () => {
    expect(quietDay([0, 600 * MIN], { remember: true })).toEqual([30, 630])
  })
})
