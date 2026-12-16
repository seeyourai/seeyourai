// The Usage page's Details fold: its default, what is remembered, and which sections have nothing to show.
import { describe, expect, test } from 'bun:test'
import { cardsEmpty, DETAILS_KEY, detailsOpen, jobsEmpty, kindsEmpty, rememberDetails, sessionsEmpty, whereEmpty } from '../src/ui/usage-details.ts'

const mem = (init: Record<string, string> = {}) => { const m = { ...init }; return { m, getItem: (k: string) => m[k] ?? null, setItem: (k: string, v: string) => { m[k] = v } } }
const report = (over: Record<string, unknown> = {}) => ({ unattributed: { costUsd: 0, byAgent: {} }, groups: [], outliers: [], ...over })

describe('usage Details fold', () => {
  test('starts closed on a phone and open on a wide screen when nothing is remembered', () => {
    expect(detailsOpen(mem(), false)).toBe(false)
    expect(detailsOpen(mem(), true)).toBe(true)
    expect(detailsOpen(null, true)).toBe(true)
  })
  test('a remembered choice wins over the width, both ways', () => {
    expect(detailsOpen(mem({ [DETAILS_KEY]: '1' }), false)).toBe(true)
    expect(detailsOpen(mem({ [DETAILS_KEY]: '0' }), true)).toBe(false)
  })
  test('remembering survives a store that refuses', () => {
    const bad = { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') } }
    expect(detailsOpen(bad, true)).toBe(true)
    expect(() => rememberDetails(bad, true)).not.toThrow()
    const s = mem(); rememberDetails(s, true); expect(s.m[DETAILS_KEY]).toBe('1')
    rememberDetails(s, false); expect(s.m[DETAILS_KEY]).toBe('0')
  })
  test('an empty section is one with no rows', () => {
    expect(whereEmpty(report())).toBe(true)
    expect(sessionsEmpty(report({ sessions: [] }))).toBe(true)
    expect(kindsEmpty(report({ kinds: [] }))).toBe(true)
    expect(kindsEmpty(report({ kinds: [{ kind: 'bug', label: 'Bug fix', costUsd: 1, share: 1, lines: 1, split: { main: 1, subagents: 0, clones: 0, jobs: 0 } }] }))).toBe(false)
    expect(jobsEmpty({ computers: [] })).toBe(true)
    expect(jobsEmpty({ computers: [{}] })).toBe(false)
  })
  test('cost per card is empty only with no groups, no outliers and no unattributed cost', () => {
    expect(cardsEmpty(report(), report())).toBe(true)
    expect(cardsEmpty(report({ unattributed: { costUsd: 2, byAgent: {} } }), report())).toBe(false)
    expect(cardsEmpty(report(), report({ groups: [{ key: 'helperbot', cards: 1, meanUsd: 1, medianUsd: 1, p90Usd: 1, totalUsd: 1, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } }] }))).toBe(false)
  })
})
