// Averages and outliers over the usage ledger (lib/bot/board-usage-report.ts), `board usage`, and its scope. Invented data only.

import { describe, expect, test } from 'bun:test'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBoard } from '../src/commands/board-cli.ts'
import { changeBoard } from '../src/lib/bot/board.ts'
import { appendUsage, type UsageLine } from '../src/lib/bot/board-usage.ts'
import { buildReport, percentile, scopeRefs, sinceMs } from '../src/lib/bot/board-usage-report.ts'
import { mkdtemp } from './tmp'

const NOW = Date.UTC(2026, 11, 13, 12, 0)
const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
const line = (card: string, cost: number | null, over: Partial<UsageLine> = {}): UsageLine => ({
  key: `job:${card}:${cost}:${over.agent ?? ''}:${over.model ?? ''}:${over.at ?? ''}`, card, agent: 'helperbot', kind: 'job', at: new Date(NOW - 3_600_000).toISOString(), model: 'claude-sonnet-4-6', tokens: { ...zero, input: 100 }, costUsd: cost, ...over,
})
const labels = (m: Record<string, string[]>) => (c: string) => m[c] ?? []

describe('percentiles', () => {
  test('linear interpolation on fixed data', () => {
    expect(percentile([1, 2, 3, 4, 5], 0.5)).toBe(3)
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5)
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBeCloseTo(9.1, 10)
    expect(percentile([7], 0.9)).toBe(7)
    expect(percentile([], 0.9)).toBe(0)
  })
  test('since', () => {
    expect(sinceMs('7d')).toBe(7 * 86_400_000)
    expect(sinceMs('90m')).toBe(90 * 60_000)
    expect(() => sinceMs('soon')).toThrow()
  })
})

describe('groups', () => {
  test('by label: mean, median, p90, total; a card with two labels counts under each; none is unlabeled', () => {
    const ls = [line('T-1', 1), line('T-2', 2), line('T-3', 3), line('T-4', 10), line('T-5', 4)]
    const r = buildReport(ls, labels({ 'T-1': ['docs'], 'T-2': ['docs'], 'T-3': ['docs', 'bug'], 'T-4': ['bug'] }), { now: NOW })
    const g = Object.fromEntries(r.groups.map(x => [x.key, x]))
    expect(g.docs).toMatchObject({ cards: 3, meanUsd: 2, medianUsd: 2, totalUsd: 6 })
    expect(g.docs!.p90Usd).toBeCloseTo(2.8, 6)
    expect(g.bug).toMatchObject({ cards: 2, totalUsd: 13, medianUsd: 6.5 })
    expect(g.unlabeled).toMatchObject({ cards: 1, totalUsd: 4 })
  })
  test('by agent and by model split a card by who and what spent on it; a card with no cost is not counted', () => {
    const ls = [line('T-1', 1), line('T-1', 2, { agent: 'gardenbot', model: 'claude-opus-4-8' }), line('T-2', null)]
    const a = buildReport(ls, labels({}), { by: 'agent', now: NOW })
    expect(a.groups.map(g => [g.key, g.cards, g.totalUsd])).toEqual([['gardenbot', 1, 2], ['helperbot', 1, 1]])
    const m = buildReport(ls, labels({}), { by: 'model', now: NOW })
    expect(m.groups.map(g => g.key).sort()).toEqual(['claude-opus-4-8', 'claude-sonnet-4-6'])
  })
  test('since drops older slices', () => {
    const ls = [line('T-1', 1), line('T-2', 5, { at: new Date(NOW - 10 * 86_400_000).toISOString() })]
    expect(buildReport(ls, labels({}), { since: '7d', now: NOW }).groups[0]).toMatchObject({ cards: 1, totalUsd: 1 })
  })
  test('unattributed turns are their own line, per agent, and on no card', () => {
    const ls = [line('', 1.5, { agent: 'helperbot', kind: 'turns' }), line('', 0.5, { agent: 'gardenbot', kind: 'turns' }), line('T-1', 1)]
    const r = buildReport(ls, labels({}), { now: NOW })
    expect(r.unattributed).toMatchObject({ costUsd: 2, byAgent: { helperbot: 1.5, gardenbot: 0.5 } })
    expect(r.groups).toHaveLength(1)
  })
})

describe('outliers', () => {
  const cards = (n: number, top: number) => [...Array.from({ length: n - 1 }, (_, i) => line(`T-${i + 1}`, 0.3 + i * 0.01)), line('T-BIG', top)]
  const docs = (xs: UsageLine[]) => labels(Object.fromEntries(xs.map(l => [l.card, ['docs']])))
  test('10 cards, one far above p90 and over $0.50: flagged with its ratio to the median', () => {
    const ls = cards(10, 4.8)
    const r = buildReport(ls, docs(ls), { now: NOW })
    expect(r.outliers).toHaveLength(1)
    expect(r.outliers[0]).toMatchObject({ id: 'T-BIG', agent: 'helperbot', label: 'docs', costUsd: 4.8 })
    expect(r.outliers[0]!.xMedian).toBeGreaterThan(10)
  })
  test('9 cards: nothing flagged', () => {
    const ls = cards(9, 4.8)
    expect(buildReport(ls, docs(ls), { now: NOW }).outliers).toEqual([])
  })
  test('10 cards but the top is $0.50 or less: nothing flagged', () => {
    const ls = cards(10, 0.5)
    expect(buildReport(ls, docs(ls), { now: NOW }).outliers).toEqual([])
  })
  test('a card with two labels is judged in each label group', () => {
    const ls = cards(10, 4.8)
    const both = labels({ ...Object.fromEntries(ls.map(l => [l.card, ['docs']])), 'T-BIG': ['docs', 'bug'] })
    expect(buildReport(ls, both, { now: NOW }).outliers.map(o => o.label)).toEqual(['docs'])
  })
})

describe('who may read what', () => {
  const refs = [{ name: 'helperbot', dir: '/a' }, { name: 'gardenbot', dir: '/b' }]
  const open = () => [] as string[]
  test('the owner reads every board, an agent only its own, a steward every one', () => {
    expect(scopeRefs({ refs }, open).map(r => r.name)).toEqual(['helperbot', 'gardenbot'])
    expect(scopeRefs({ refs, asAgent: 'gardenbot' }, open).map(r => r.name)).toEqual(['gardenbot'])
    expect(scopeRefs({ refs, asAgent: 'gardenbot', steward: true }, open).map(r => r.name)).toEqual(['helperbot', 'gardenbot'])
  })
  test('an agent not on its own board\'s list reads nothing', () => {
    expect(scopeRefs({ refs, asAgent: 'gardenbot' }, r => (r.name === 'gardenbot' ? ['helperbot'] : [])).map(r => r.name)).toEqual([])
  })
})

describe('board usage on the command line', () => {
  test('--by label --json, then --outliers text', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-usage-report-'))
    try {
      const botDir = join(home, 'folders', 'helperbot')
      await mkdir(botDir, { recursive: true })
      await mkdir(join(home, 'bots'), { recursive: true })
      await Bun.write(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
      await changeBoard(botDir, { action: 'add', title: 'Fix the login page', labels: ['bug'] }, new Date(NOW))
      await appendUsage(botDir, line('TASK-1', 0.42))
      const deps = { home, env: {}, cwd: home, now: () => new Date(NOW), turns: { root: join(home, 'none') } }
      const j = await runBoard(['usage', '--by', 'label', '--json'], deps)
      expect(j.code).toBe(0)
      expect(JSON.parse(j.text)).toMatchObject({ by: 'label', groups: [{ key: 'bug', cards: 1, totalUsd: 0.42 }], outliers: [] })
      const t = await runBoard(['usage', '--outliers'], deps)
      expect(t.text).toContain('No outliers')
      expect((await runBoard(['usage', '--by', 'colour'], deps)).code).toBe(1)
    } finally { await rm(home, { recursive: true, force: true }) }
  })
})
