// A reconcile that is already under way must not be fired again, unless its marker is old
// enough that the run that wrote it is presumed dead (15 minutes).

import { describe, expect, test } from 'bun:test'
import { isInProgressFresh } from '../src/commands/reconcile-check.ts'

describe('reconcileCheck staleness dedupe (isInProgressFresh)', () => {
  test('fresh in-progress marker (just now) blocks re-fire', () => {
    const now = Date.now()
    expect(isInProgressFresh(now, now)).toBe(true)
  })

  test('marker just under 15 minutes old is still fresh', () => {
    const now = Date.now()
    const mtime = now - 14 * 60 * 1000
    expect(isInProgressFresh(mtime, now)).toBe(true)
  })

  test('marker over 15 minutes old is stale -> allows re-fire', () => {
    const now = Date.now()
    const mtime = now - 16 * 60 * 1000
    expect(isInProgressFresh(mtime, now)).toBe(false)
  })
})
