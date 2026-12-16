// The dream log: state.json's shape, a damaged file reading as "no record", readUpTo as the start of a
// dream, and the tick writing it. Temp homes, invented agents.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { nextDreamState, parseDreamState } from '../src/lib/bot/dream-log.ts'
import { appendDreamLog, dreamDir, dreamLogPath, dreamStatePath, readDreamState, writeDreamState } from '../src/lib/bot/dream-log-file.ts'
import { mkdtempSync } from './tmp'

const T0 = Date.parse('2026-12-15T03:17:00Z')

describe('the dream state', () => {
  test('round trip through the file', () => {
    const home = mkdtempSync('dream-log-')
    const s = nextDreamState(null, { startedAt: T0, finishedAt: T0 + 60_000, outcome: 'ok', cursors: { 'web:main': { ts: '2026-12-15T02:58:41.000Z', id: 'm-1' }, mail: { file: '1765760000000-a1b2.json' } } })
    expect(writeDreamState(home, 'helperbot', s)).toBe(true)
    expect(readDreamState(home, 'helperbot')).toEqual(s)
    expect(readdirSync(dreamDir(home, 'helperbot'))).toEqual(['state.json']) // no temp file left behind
  })

  test('readUpTo is the start of the dream, not its end', () => {
    const s = nextDreamState(null, { startedAt: T0, finishedAt: T0 + 7 * 60_000, outcome: 'ok' })
    expect(s.readUpTo).toBe('2026-12-15T03:17:00.000Z')
    expect(s.lastDream.finishedAt).toBe('2026-12-15T03:24:00.000Z')
  })

  test('cursors carry over to the next state unless moved', () => {
    const a = nextDreamState(null, { startedAt: T0, outcome: 'ok', cursors: { telegram: { ts: '2026-12-14T22:00:00.000Z' }, jobs: { ts: '2026-12-14T19:00:00.000Z', id: 'j-1' } } })
    const b = nextDreamState(a, { startedAt: T0 + 86_400_000, outcome: 'ok', cursors: { telegram: { ts: '2026-12-15T01:00:00.000Z' } } })
    expect(b.cursors.jobs).toEqual(a.cursors.jobs)
    expect(b.cursors.telegram?.ts).toBe('2026-12-15T01:00:00.000Z')
  })

  test('a damaged state.json is no record', () => {
    const home = mkdtempSync('dream-log-')
    mkdirSync(dreamDir(home, 'helperbot'), { recursive: true })
    for (const bad of ['', '{not json', '[]', 'null', '{"version":2}', '{"version":1}', '{"version":1,"lastDream":{"startedAt":"nope","outcome":"ok"},"readUpTo":"2026-12-15T03:17:00Z"}',
      '{"version":1,"lastDream":{"startedAt":"2026-12-15T03:17:00Z","outcome":"great"},"readUpTo":"2026-12-15T03:17:00Z"}',
      '{"version":1,"lastDream":{"startedAt":"2026-12-15T03:17:00Z","outcome":"ok"},"readUpTo":"2026-12-15T03:17:00Z","cursors":{"mail":5}}']) {
      writeFileSync(dreamStatePath(home, 'helperbot'), bad)
      expect(readDreamState(home, 'helperbot')).toBeNull()
    }
    expect(parseDreamState(undefined)).toBeNull()
    expect(readDreamState(home, 'no-such-agent')).toBeNull()
  })

  test('log lines append, one per dream', () => {
    const home = mkdtempSync('dream-log-')
    appendDreamLog(home, 'helperbot', { startedAt: '2026-12-14T03:00:00.000Z', outcome: 'ok' })
    appendDreamLog(home, 'helperbot', { startedAt: '2026-12-15T03:00:00.000Z', outcome: 'deferred', gaps: ['board 2026-12-10..2026-12-12'] })
    const lines = readFileSync(dreamLogPath(home, 'helperbot'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    expect(lines.map(l => l.outcome)).toEqual(['ok', 'deferred'])
    expect(lines[1].gaps).toEqual(['board 2026-12-10..2026-12-12'])
  })
})
