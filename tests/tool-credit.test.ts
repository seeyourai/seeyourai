// A tool that is installed but out of credit is greyed out and skipped (SYA-468). Unknown is not empty. All invented.
import { describe, expect, test } from 'bun:test'
import { lowCreditReason, outOfCreditReason } from '../src/lib/ai-setup/credit.ts'
import { creditOf, lowCreditOf } from '../src/commands/job-routes.ts'
import { pickPlacement, type PlacementCandidate } from '../src/lib/jobs/placement.ts'
import type { AiSetup } from '../src/lib/ai-setup/types.ts'

const NOW = Date.parse('2026-12-11T12:00:00Z')
const win = (remainingPct: number, resetsAt: string | null = null, group = '') =>
  ({ group, window: 'Monthly', windowLabel: 'Monthly', pct: 100 - remainingPct, remainingPct, resetsAt })
const setup = (tools: { id: AiSetup['tools'][number]['id']; usage: ReturnType<typeof win>[] | null }[], readAt = new Date(NOW - 60_000).toISOString()): AiSetup => ({
  computer: 'demo-linux', readAt,
  tools: tools.map(t => ({ id: t.id, installed: { version: '1.0.0' }, signedIn: 'unknown' as const, usage: t.usage, models: [] })),
})
const local = (o: Partial<PlacementCandidate> = {}): PlacementCandidate => ({ computer: 'local', local: true, available: true, harnesses: ['claude'], busy: 0, ...o })
const worker = (o: Partial<PlacementCandidate> = {}): PlacementCandidate => ({ computer: 'demo-linux', available: true, harnesses: ['claude', 'grok'], busy: 0, ...o })

describe('outOfCreditReason', () => {
  test('nothing left, no reset time: out of credit', () => expect(outOfCreditReason([win(0)], NOW)).toBe('out of credit'))
  test('nothing left, reset known: says when it is back', () => {
    expect(outOfCreditReason([win(0, '2026-12-15T22:34:00Z')], NOW)).toMatch(/^limit reached, back Dec \d+ \d\d:\d\d$/)
  })
  test('unknown is not empty: no reading, no windows, an old reading', () => {
    expect(outOfCreditReason(null, NOW)).toBeNull()
    expect(outOfCreditReason([], NOW)).toBeNull()
    expect(outOfCreditReason([win(0)], NOW, new Date(NOW - 3_600_000).toISOString())).toBeNull()
  })
  test('back in credit: credit left, or the window has already reset', () => {
    expect(outOfCreditReason([win(40)], NOW)).toBeNull()
    expect(outOfCreditReason([win(0, '2026-12-10T00:00:00Z')], NOW)).toBeNull()
  })
  test('one model\'s own cap is not the whole tool; every window spent is', () => {
    expect(outOfCreditReason([win(0, null, 'Gemini Pro'), win(70, null, 'Flash')], NOW)).toBeNull()
    expect(outOfCreditReason([win(0, null, 'Gemini Pro'), win(0, null, 'Flash')], NOW)).toBe('out of credit')
    expect(outOfCreditReason([win(0), win(80, null, 'Opus')], NOW)).toBe('out of credit')
  })
})

describe('creditOf (a computer\'s report)', () => {
  test('names the spent tool by job harness; an unmetered or unknown one is left out; an uninstalled one too', () => {
    const s = setup([{ id: 'grok', usage: [win(0)] }, { id: 'codex', usage: null }, { id: 'claude-code', usage: [win(50)] }])
    expect(creditOf(s, NOW)).toEqual({ grok: 'out of credit' })
    expect(creditOf(undefined, NOW)).toEqual({})
    s.tools[0]!.installed = null
    expect(creditOf(s, NOW)).toEqual({})
  })
})

describe('placement skips a tool with no credit', () => {
  test('automatic placement goes to the computer whose tool has credit', () => {
    const p = pickPlacement({ harness: 'grok' }, [local({ harnesses: ['claude', 'grok'] }), worker({ outOfCredit: { grok: 'out of credit' } }), worker({ computer: 'demo-mac' })])
    expect(p).toMatchObject({ ok: true, computer: 'demo-mac', harness: 'grok' })
  })
  test('out of credit everywhere: refused with the reason, not started', () => {
    const p = pickPlacement({ harness: 'grok' }, [local(), worker({ outOfCredit: { grok: 'limit reached, back Dec 15 22:34' } })])
    expect(p).toMatchObject({ ok: false })
    expect((p as { error: string }).error).toContain('Grok Build has no credit left')
    expect((p as { error: string }).error).toContain('limit reached, back Dec 15 22:34')
  })
  test('unknown is still available; back in credit is available again', () => {
    expect(pickPlacement({ harness: 'grok' }, [worker()])).toMatchObject({ ok: true, harness: 'grok' })
    const was = worker({ outOfCredit: { grok: 'out of credit' } })
    expect(pickPlacement({ harness: 'grok' }, [was]).ok).toBe(false)
    const { outOfCredit: _gone, ...back } = was
    expect(pickPlacement({ harness: 'grok' }, [back])).toMatchObject({ ok: true })
  })
  test('another tool on the same computer is not affected', () => {
    expect(pickPlacement({}, [worker({ outOfCredit: { grok: 'out of credit' } })])).toMatchObject({ ok: true, harness: 'claude' })
  })
})

describe('lowCreditReason', () => {
  test('under 10% left (not spent) is low; 10% and up, spent, and unknown are not', () => {
    expect(lowCreditReason([win(7)], NOW)).toBe('7% left')
    expect(lowCreditReason([win(10)], NOW)).toBeNull()
    expect(lowCreditReason([win(0)], NOW)).toBeNull() // that is out of credit
    expect(lowCreditReason(null, NOW)).toBeNull()
    expect(lowCreditReason([win(7)], NOW, new Date(NOW - 3_600_000).toISOString())).toBeNull() // an old reading says nothing
  })

  test('per computer, by tool; one model\'s own cap does not make the tool low', () => {
    expect(lowCreditOf(setup([{ id: 'codex', usage: [win(4)] }, { id: 'grok', usage: [win(50)] }, { id: 'antigravity', usage: [win(60), win(3, null, 'Pro')] }]), NOW)).toEqual({ codex: '4% left' })
  })
})
