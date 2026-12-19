import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decideClear } from '../src/commands/idle-clear.ts'
import { paneTypable } from '../src/lib/bot/pane-free.ts'
import { decideRestart } from '../src/lib/bot/restart-after-update.ts'
import { clockNow, endTurn, openTurn, turnOpenNow } from '../src/lib/claude/turn.ts'
import { CLAUDE_CODE_SCREENS as S } from './fixtures/claude-code-screens.ts'

describe('paneTypable asks the turn hooks', () => {
  test('an open turn makes an empty box busy, even when the screen shows no turn', () => {
    expect(paneTypable(S.idle)).toBe('free')
    expect(paneTypable(S.idle, { turnOpen: true })).toBe('busy')
  })
  test('an open turn is no reason to wait when busyOk', () => {
    expect(paneTypable(S.idle, { turnOpen: true, busyOk: true })).toBe('free')
  })
  test('a permission prompt stays blocked whatever the hooks say', () => {
    for (const turnOpen of [true, undefined, false]) expect(paneTypable(S.toolPermission, { turnOpen })).toBe('blocked')
  })
  test('unknown or closed: the screen decides as before', () => {
    expect(paneTypable(S.idle, { turnOpen: false })).toBe('free')
    expect(paneTypable(S.busyFooter)).toBe('busy')
    expect(paneTypable(S.busyFooter, { turnOpen: false })).toBe('busy')
  })
  test('idle-clear and the restart hold while a turn is open, not on a prompt', () => {
    expect(decideClear({ pane: S.idle, idleMs: 1e9, thresholdMs: 1, turnOpen: true })).toEqual({ clear: false, reason: 'busy' })
    expect(decideClear({ pane: S.toolPermission, idleMs: 1e9, thresholdMs: 1, turnOpen: true })).toEqual({ clear: false, reason: 'blocked' })
    const p = { version: '1', askedAt: 0, readyAt: 0 }
    expect(decideRestart(p, S.idle, 10 * 60_000, false, true, true)).toBe('busy')
    expect(decideRestart(p, S.idle, 10 * 60_000, false, true)).toBe('restart')
  })
})

describe('turnOpenNow', () => {
  test('true for a fresh open turn, unknown for none or a stale one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'turn-'))
    try {
      expect(turnOpenNow(dir)).toBeUndefined()
      openTurn(dir, {})
      expect(turnOpenNow(dir)).toBe(true)
      const later = { wall: Date.now() + 20 * 60_000, mono: clockNow().mono + 20 * 60_000 }
      expect(turnOpenNow(dir, later)).toBeUndefined()
      endTurn(dir)
      expect(turnOpenNow(dir)).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
