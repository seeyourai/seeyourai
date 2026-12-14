// The quiet line under a clone's thread: thinking only with a signal, last active, starting, ended, computer not connected. Clocks are injected.
import { describe, expect, test } from 'bun:test'
import { cloneLiveLine, THINKING_MAX_MS } from '../src/ui/clone-live.ts'

const NOW = Date.parse('2026-01-01T12:00:00Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const running = { state: 'running' as const, created: NOW - 60_000 }

describe('cloneLiveLine', () => {
  test('starting before its first output', () => {
    expect(cloneLiveLine({ clone: running, lines: [], now: NOW })).toBe('starting…')
  })
  test('thinking while a message to it is unanswered', () => {
    expect(cloneLiveLine({ clone: running, lines: [{ direction: 'in', ts: ago(30_000) }], now: NOW })).toBe('thinking…')
    expect(cloneLiveLine({ clone: running, lines: [{ direction: 'out', ts: ago(600_000) }, { direction: 'in', ts: ago(5_000) }], now: NOW })).toBe('thinking…')
  })
  test('last active when it has spoken last, never thinking without a signal', () => {
    expect(cloneLiveLine({ clone: running, lines: [{ direction: 'in', ts: ago(900_000) }, { direction: 'out', ts: ago(5 * 60_000) }], now: NOW })).toBe('last active 5m ago')
  })
  test('an old unanswered message is not claimed as thinking', () => {
    const r = cloneLiveLine({ clone: running, lines: [{ direction: 'out', ts: ago(3 * 3_600_000) }, { direction: 'in', ts: ago(THINKING_MAX_MS + 1) }], now: NOW })
    expect(r).toBe('last active 3h ago')
  })
  test('no output for a long time says so', () => {
    expect(cloneLiveLine({ clone: { ...running, created: NOW - 2 * 3_600_000 }, lines: [], now: NOW })).toBe('no output yet, started 2h ago')
  })
  test('ended has no line (the page shows its ended note)', () => {
    expect(cloneLiveLine({ clone: { state: 'ended', created: 0, endReason: 'done' }, lines: [], now: NOW })).toBeNull()
  })
  test('a clone on a worker that has just answered is not still working; a tool call after the reply is', () => {
    const at = (lastActivityAt: number) => cloneLiveLine({ clone: { ...running, on: 'demo-linux', working: true, lastActivityAt }, lines: [{ direction: 'in', ts: ago(90_000) }, { direction: 'out', ts: ago(60_000) }], now: NOW })
    expect(at(NOW - 62_000)).toBe('last active 1m ago')
    expect(at(NOW - 20_000)).toBe('working…')
  })
  test('a computer that is not connected', () => {
    const clone = { ...running, on: 'demo-linux' }
    expect(cloneLiveLine({ clone, lines: [{ direction: 'in', ts: ago(1000) }], now: NOW, computer: { connected: false, lastSeen: NOW - 120_000 } })).toBe('demo-linux is not connected (last seen 2m ago).')
    expect(cloneLiveLine({ clone, lines: [{ direction: 'in', ts: ago(1000) }], now: NOW, computer: { connected: true, lastSeen: NOW } })).toBe('thinking…')
    expect(cloneLiveLine({ clone, lines: [], now: NOW, computer: null })).toBe('starting…')
  })
  test('blocked by a plan limit, with the reset when it is in the future', () => {
    const lines = [{ direction: 'in' as const, ts: ago(30_000) }]
    expect(cloneLiveLine({ clone: { ...running, planLimit: {} }, lines, now: NOW })).toBe('blocked by a plan limit')
    expect(cloneLiveLine({ clone: { ...running, planLimit: { resetsAt: NOW + 3_600_000 } }, lines, now: NOW })).toMatch(/^blocked by a plan limit, resets /)
    expect(cloneLiveLine({ clone: { ...running, planLimit: { resetsAt: NOW - 1 } }, lines, now: NOW })).toBe('blocked by a plan limit')
  })
})
