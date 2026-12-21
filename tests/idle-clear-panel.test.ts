import { describe, expect, test } from 'bun:test'
import { idleSummary } from '../src/session/idle-defaults.ts'

describe('the Clear when idle line', () => {
  test('the default', () => {
    expect(idleSummary('30', '')).toBe('Clear when idle: 30 min (compact instead when over 100k tokens, saves notes first)')
  })
  test('hours, and a set compact size', () => {
    expect(idleSummary('120', '200000')).toBe('Clear when idle: 2 hours (compact instead when over 200k tokens, saves notes first)')
  })
  test('off: not set, or 0', () => {
    expect(idleSummary(undefined, undefined)).toBe('Clear when idle: off')
    expect(idleSummary('0', '')).toBe('Clear when idle: off')
  })
})

describe('idleSummary: saves notes first', () => {
  test('says so when on (the default) and not when 0', () => {
    expect(idleSummary('30', '', undefined)).toContain('saves notes first')
    expect(idleSummary('30', '', '1')).toContain('saves notes first')
    expect(idleSummary('30', '', '0')).not.toContain('saves notes first')
  })
})
