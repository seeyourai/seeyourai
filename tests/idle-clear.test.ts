import { describe, expect, test } from 'bun:test'
import { decideClear } from '../src/commands/idle-clear.ts'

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
