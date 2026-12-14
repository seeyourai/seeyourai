// `--by session` (lib/bot/board-usage-report.ts sessionUsages, board-usage.ts sessionsOf). Invented data only.

import { describe, expect, test } from 'bun:test'
import { buildReport, scopeRefs } from '../src/lib/bot/board-usage-report.ts'
import { sessionIdOf, sessionsOf, type UsageLine } from '../src/lib/bot/board-usage.ts'
import { reportText } from '../src/commands/board-usage-text.ts'

const D = (day: number, h = 0) => new Date(Date.UTC(2026, 11, day, h)).toISOString()
const NOW = Date.UTC(2026, 11, 13, 12)
const tok = (n: number) => ({ input: n, output: 0, cacheRead: 0, cacheWrite: 0 })
const line = (over: Partial<UsageLine>): UsageLine => ({ key: 'turns:helperbot:s1:1:', card: '', agent: 'helperbot', kind: 'turns', at: D(10), model: null, tokens: tok(1), costUsd: 1, where: { kind: 'session', host: 'demo-host' }, ...over })

const LINES: UsageLine[] = [
  line({ key: 'turns:helperbot:s1:1:T-1', card: 'T-1', at: D(10), costUsd: 3 }),
  line({ key: 'turns:helperbot:s1:2:T-2', card: 'T-2', at: D(12), costUsd: 1 }),
  line({ key: 'turns:helperbot:s1:3:unattributed', card: '', at: D(12, 6), costUsd: 1 }),
  line({ key: 'turns:helperbot:s1:sub:a1:2:T-2', card: 'T-2', at: D(12), costUsd: 0.5, source: 'subagent' }),
  line({ key: 'turns:helperbot:s2:1:T-1', card: 'T-1', at: D(11), costUsd: 0.25, source: 'clone', where: { kind: 'clone', host: 'demo-host', clone: 'i-3f9a1c2b' } }),
  line({ key: 'job:j-aaa111', card: 'T-1', kind: 'job', at: D(11, 2), costUsd: 2, where: { kind: 'job', host: 'demo-linux', worker: 'demo-linux' } }),
  line({ key: 'turns:otherbot:s9:1:O-1', card: 'O-1', agent: 'otherbot', at: D(12), costUsd: 9 }),
]
const report = (ls = LINES, since?: string) => buildReport(ls, () => [], { by: 'session', since, now: NOW, host: 'demo-host' })

describe('--by session', () => {
  test('one row per session, clone and job, dearest first', () => {
    const r = report()
    expect(r.sessions.map(s => `${s.agent}:${s.id}`)).toEqual(['otherbot:s9', 'helperbot:s1', 'helperbot:j-aaa111', 'helperbot:i-3f9a1c2b'])
    expect(r.sessions.find(s => s.id === 'i-3f9a1c2b')!.where.kind).toBe('clone')
    expect(r.sessions.find(s => s.id === 'j-aaa111')!.where).toMatchObject({ kind: 'job', host: 'demo-linux' })
    expect(r.groups).toEqual([])
  })
  test('started, last active, total, per day', () => {
    const s = report().sessions.find(x => x.id === 's1')!
    expect(s.started).toBe(D(10))
    expect(s.lastActive).toBe(D(12, 6))
    expect(s.costUsd).toBe(5.5)
    expect(s.costPerDayUsd).toBe(2.444444) // 5.5 over 2.25 days
    expect(s.slices).toBe(4)
  })
  test('a session inside one day counts as one day', () => {
    const s = report().sessions.find(x => x.id === 'j-aaa111')!
    expect(s.costPerDayUsd).toBe(2)
  })
  test('cards with their share, and the not-on-one-card remainder', () => {
    const s = report().sessions.find(x => x.id === 's1')!
    expect(s.cards).toEqual([{ card: 'T-1', costUsd: 3, share: 0.545455 }, { card: 'T-2', costUsd: 1.5, share: 0.272727 }])
    expect(s.offCardUsd).toBe(1)
  })
  test('sub-agent cost is part of the parent session, and shown as its share', () => {
    const s = report().sessions.find(x => x.id === 's1')!
    expect(s.subagentUsd).toBe(0.5)
    expect(report().sessions.filter(x => x.id.startsWith('a1'))).toEqual([])
  })
  test('a session with no cost anywhere has null cost, never $0', () => {
    const s = report([line({ key: 'turns:helperbot:s5:1:', costUsd: null })]).sessions[0]!
    expect(s.costUsd).toBeNull()
    expect(s.costPerDayUsd).toBeNull()
  })
  test('--since leaves out old slices', () => {
    const s = report(LINES, '2d').sessions.find(x => x.id === 's1')!
    expect(s.started).toBe(D(12))
    expect(s.costUsd).toBe(2.5)
  })
  test('other groupings carry no sessions', () => {
    expect(buildReport(LINES, () => [], { by: 'agent', now: NOW }).sessions).toEqual([])
  })
  test('text names the session, its cards and the remainder', () => {
    const t = reportText(report())
    expect(t).toContain('helperbot · s1')
    expect(t).toContain('T-1: $3.00 (55%)')
    expect(t).toContain('not on one card: $1.00')
    expect(t).toContain('incl. sub-agents $0.50')
  })
})

describe('session ids and the card side', () => {
  test('sessionIdOf reads the key, the clone id, the job id', () => {
    expect(sessionIdOf(LINES[0]!)).toBe('s1')
    expect(sessionIdOf(LINES[3]!)).toBe('s1')
    expect(sessionIdOf(LINES[4]!)).toBe('i-3f9a1c2b')
    expect(sessionIdOf(LINES[5]!)).toBe('j-aaa111')
  })
  test('a card lists the sessions that worked on it, dearest first', () => {
    const t1 = LINES.filter(l => l.card === 'T-1')
    expect(sessionsOf(t1, 'demo-host').map(s => [s.id, s.costUsd])).toEqual([['s1', 3], ['j-aaa111', 2], ['i-3f9a1c2b', 0.25]])
  })
})

describe('visibility', () => {
  const refs = [{ name: 'helperbot', dir: '/x/helperbot' }, { name: 'otherbot', dir: '/x/otherbot' }] as never
  test('the owner sees every agent; an agent sees its own board', () => {
    expect(scopeRefs({ refs }, () => ['helperbot', 'otherbot']).map(r => r.name)).toEqual(['helperbot', 'otherbot'])
    expect(scopeRefs({ refs, asAgent: 'helperbot' }, r => [r.name]).map(r => r.name)).toEqual(['helperbot'])
  })
})
