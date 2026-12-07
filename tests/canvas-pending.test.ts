// A tap on a canvas Button, until the bot answers: starts, blocks repeats, ends on a change or after a minute.
// Pure rules with the clock passed in; no sleeping.

import { describe, expect, test } from 'bun:test'

const P = (await import('../src/ui/canvas/pending.ts')) as typeof import('../src/ui/canvas/pending.ts')
const { startPending, pendingPhase, canTap, pendingLine, PENDING_MS } = P

const T0 = Date.parse('2026-12-05T10:00:00.000Z')
const tap = startPending(T0, 3, 1, 'confirm', 'Confirm the dentist')

describe('a tap waits for the bot', () => {
  test('no tap: nothing waits and a tap goes through', () => {
    expect(pendingPhase(null, 3, 1, T0)).toBe('idle')
    expect(canTap(null, 3, 1, T0)).toBe(true)
    expect(pendingLine('idle', null, 'helperbot')).toBeNull()
  })
  test('a tap starts the wait and blocks a repeat', () => {
    expect(pendingPhase(tap, 3, 1, T0)).toBe('waiting')
    expect(pendingPhase(tap, 3, 1, T0 + PENDING_MS - 1)).toBe('waiting')
    expect(canTap(tap, 3, 1, T0 + 3_000)).toBe(false)
  })
  test('a changed canvas (newer rev, or a new epoch) ends it', () => {
    expect(pendingPhase(tap, 4, 1, T0 + 1_000)).toBe('idle')
    expect(pendingPhase(tap, 3, 2, T0 + 1_000)).toBe('idle')
    expect(canTap(tap, 4, 1, T0 + 1_000)).toBe(true)
  })
  test('after a minute with no change it says so and lets the person tap again', () => {
    expect(pendingPhase(tap, 3, 1, T0 + PENDING_MS)).toBe('timed-out')
    expect(canTap(tap, 3, 1, T0 + PENDING_MS)).toBe(true)
  })
})

describe('the words', () => {
  test('waiting names the Button\'s text and the bot', () => {
    expect(pendingLine('waiting', tap, 'helperbot')).toBe('Sent: "Confirm the dentist" · waiting for helperbot…')
  })
  test('a Button whose text is not known is not named by its event', () => {
    expect(pendingLine('waiting', startPending(T0, 3, 1, 'x', null), 'helperbot')).toBe('Sent your tap · waiting for helperbot…')
  })
  test('timed out', () => {
    expect(pendingLine('timed-out', tap, 'helperbot')).toBe('No answer yet. You can tap again.')
  })
})
