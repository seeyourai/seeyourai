import { describe, expect, test } from 'bun:test'
import { idleSummary } from '../src/lib/bot/idle-defaults.ts'

describe('the Clear when idle line', () => {
  test('the default', () => {
    expect(idleSummary('30', '')).toBe('Clear when idle: 30 min (compact instead when over 100k tokens)')
  })
  test('hours, and a set compact size', () => {
    expect(idleSummary('120', '200000')).toBe('Clear when idle: 2 hours (compact instead when over 200k tokens)')
  })
  test('off: not set, or 0', () => {
    expect(idleSummary(undefined, undefined)).toBe('Clear when idle: off')
    expect(idleSummary('0', '')).toBe('Clear when idle: off')
  })
})
