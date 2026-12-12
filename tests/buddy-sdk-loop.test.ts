import { describe, expect, test } from 'bun:test'
import { BRAIN_QUIET_MS, CALM_CALL_EVERY, BRAIN_SLOW_MS, CALM_EVERY, IDLE_PAUSE_MS, brainTickPlan, loopPlan, type LoopInput } from '../packages/buddy-sdk/src/loop.ts'

const base: LoopInput = { disposed: false, hidden: false, offscreen: false, paused: false, calm: true, idleMs: 0, blinking: false, inCall: false }

describe('buddy render loop plan', () => {
  test('a calm, visible buddy draws slowly', () => {
    expect(loopPlan(base)).toEqual({ run: true, every: CALM_EVERY })
  })
  test('something moving draws every frame', () => {
    expect(loopPlan({ ...base, calm: false, idleMs: 0 })).toEqual({ run: true, every: 1 })
    expect(loopPlan({ ...base, calm: false, idleMs: IDLE_PAUSE_MS * 5 })).toEqual({ run: true, every: 1 })
  })
  test('hidden, offscreen, paused or disposed draws nothing, whatever it is doing', () => {
    for (const k of ['hidden', 'offscreen', 'paused', 'disposed'] as const) {
      expect(loopPlan({ ...base, calm: false, [k]: true })).toEqual({ run: false })
    }
  })
  test('calm for IDLE_PAUSE_MS stops it, one ms before does not', () => {
    expect(loopPlan({ ...base, idleMs: IDLE_PAUSE_MS - 1 }).run).toBe(true)
    expect(loopPlan({ ...base, idleMs: IDLE_PAUSE_MS }).run).toBe(false)
  })
  test('it finishes a blink before stopping', () => {
    expect(loopPlan({ ...base, idleMs: IDLE_PAUSE_MS, blinking: true }).run).toBe(true)
  })
})

describe('in a call', () => {
  test('a calm buddy never stops: about 10 fps after the idle time', () => {
    expect(loopPlan({ ...base, inCall: true, idleMs: IDLE_PAUSE_MS * 100 })).toEqual({ run: true, every: CALM_CALL_EVERY })
    expect(loopPlan({ ...base, inCall: true, idleMs: 0 })).toEqual({ run: true, every: CALM_EVERY })
  })
  test('speech (not calm) is full rate; hidden or offscreen still stops', () => {
    expect(loopPlan({ ...base, inCall: true, calm: false, idleMs: IDLE_PAUSE_MS * 5 })).toEqual({ run: true, every: 1 })
    expect(loopPlan({ ...base, inCall: true, hidden: true })).toEqual({ run: false })
    expect(loopPlan({ ...base, inCall: true, offscreen: true, idleMs: IDLE_PAUSE_MS })).toEqual({ run: false })
  })
})

describe('page brain ticker plan', () => {
  test('frames while it changes, a slow poll once quiet, nothing when hidden', () => {
    expect(brainTickPlan({ hidden: false, quietMs: 0 })).toBe('frame')
    expect(brainTickPlan({ hidden: false, quietMs: BRAIN_QUIET_MS - 1 })).toBe('frame')
    expect(brainTickPlan({ hidden: false, quietMs: BRAIN_QUIET_MS })).toBe(BRAIN_SLOW_MS)
    expect(brainTickPlan({ hidden: true, quietMs: 0 })).toBe('stop')
  })
})
