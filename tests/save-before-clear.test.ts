import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { SAVE_PROMPT, SAVE_TURN_MAX_MS, saveBeforeClearOn, savePending, saveRanLong, saveStep } from '../src/session/save-before-clear.ts'
import { idleFacts } from '../src/session/idle-clear.ts'

const base = { enabled: true, hasMemory: true, claudeCode: true, pending: false, paneFree: true, now: 1_000_000, savedMs: null as number | null }
const MIN = 60_000

describe('saveStep', () => {
  test('no save yet: save first', () => expect(saveStep(base)).toBe('save'))
  test('saved and the turn finished: clear', () => expect(saveStep({ ...base, pending: true, savedMs: 1 })).toBe('clear'))
  test('save turn running: wait', () => expect(saveStep({ ...base, pending: true, savedMs: 1, paneFree: false })).toBe('wait'))
  test('running over 10 minutes: ran long, and the clear goes ahead once the pane is free', () => {
    expect(saveRanLong(1_000_000 - SAVE_TURN_MAX_MS - 1, 1_000_000)).toBe(true)
    expect(saveRanLong(1_000_000 - 5 * MIN, 1_000_000)).toBe(false)
    expect(saveStep({ ...base, pending: true, savedMs: 1 })).toBe('clear')
  })
  test('no memory folder: clear as today', () => expect(saveStep({ ...base, hasMemory: false })).toBe('clear'))
  test('key 0: clear as today', () => expect(saveStep({ ...base, enabled: false })).toBe('clear'))
  test('not Claude Code: clear as today', () => expect(saveStep({ ...base, claudeCode: false })).toBe('clear'))
})

describe('saveBeforeClearOn', () => {
  test('on without the key, on for 1, off for 0', () => {
    expect(saveBeforeClearOn(undefined)).toBe(true)
    expect(saveBeforeClearOn('')).toBe(true)
    expect(saveBeforeClearOn('1')).toBe(true)
    expect(saveBeforeClearOn('0')).toBe(false)
    expect(saveBeforeClearOn('off')).toBe(false)
  })
})

describe('savePending: the save turn does not reset idle', () => {
  test('a save after the last clear, marker not newer: pending', () => {
    expect(savePending({ savedMs: 100, clearedMs: 50, markerMs: 90 })).toBe(true)
    expect(savePending({ savedMs: 100, clearedMs: null, markerMs: 100 })).toBe(true)
  })
  test('real activity after the save, or a clear after it: not pending', () => {
    expect(savePending({ savedMs: 100, clearedMs: 50, markerMs: 101 })).toBe(false)
    expect(savePending({ savedMs: 100, clearedMs: 100, markerMs: 90 })).toBe(false)
    expect(savePending({ savedMs: null, clearedMs: null, markerMs: 1 })).toBe(false)
  })
  test('the save turn is ignored: idle stays measured from the marker, a turn since the clear still counts', () => {
    const f = idleFacts({ now: 10 * MIN * 10, markerMs: 0, lastTurnMs: null, clearedMs: 5 })
    expect(f.idleMs).toBe(100 * MIN)
    expect(f.turnSinceClear).toBe(true)
  })
})

test('the prompt asks for a memory write and nothing else', () => {
  expect(SAVE_PROMPT).toContain('nothing to save')
  expect(SAVE_PROMPT).toContain('send no messages')
  const d = mkdtempSync('/tmp/save-before-clear-')
  mkdirSync(join(d, 'memory'))
  expect(existsSync(join(d, 'memory'))).toBe(true)
})
