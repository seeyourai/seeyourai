import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendEntries, baselineRun, compare, formatCompare, ledgerPath, readLedger, recordAndCompare, type LedgerEntry } from '../evals/ledger.ts'
import { judgeLoad, measureFixture } from '../evals/start-load/load.ts'
import { LOAD_WARN_BYTES } from '../src/lib/bot/memory-checks.ts'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'evals-ledger-')); dirs.push(d); return d }

const entry = (over: Partial<LedgerEntry>): LedgerEntry => ({ date: '2026-01-01T00:00:00.000Z', sha: 'aaaaaaaaaa', suite: 'demo', case: 'c1', model: 'haiku', passRate: 1, runs: 3, tokens: 100, costUsd: null, ...over })

test('ledger path: EVALS_LEDGER, then SEEYOURAI_HOME, then ~/.seeyourai', () => {
  expect(ledgerPath({ EVALS_LEDGER: '/x/l.jsonl', SEEYOURAI_HOME: '/h' })).toBe('/x/l.jsonl')
  expect(ledgerPath({ SEEYOURAI_HOME: '/h' })).toBe('/h/evals/ledger.jsonl')
  expect(ledgerPath({ HOME: '/u' })).toBe('/u/.seeyourai/evals/ledger.jsonl')
})

test('append and read: one JSON line per entry, a torn line is skipped', () => {
  const path = join(tmp(), 'deep', 'ledger.jsonl')
  appendEntries(path, [entry({ case: 'a' }), entry({ case: 'b' })])
  appendEntries(path, [entry({ case: 'c' })])
  expect(readFileSync(path, 'utf8').trim().split('\n')).toHaveLength(3)
  Bun.write(path, readFileSync(path, 'utf8') + '{"torn\n')
  expect(readLedger(path).map(e => e.case)).toEqual(['a', 'b', 'c'])
  expect(readLedger(join(tmp(), 'missing.jsonl'))).toEqual([])
})

test('baselineRun: last is the newest run of the suite, a sha prefix picks its newest run', () => {
  const l = [
    entry({ date: '2026-01-01T00:00:00Z', sha: 'aaaa111111', case: 'x' }),
    entry({ date: '2026-01-02T00:00:00Z', sha: 'bbbb222222', case: 'x' }),
    entry({ date: '2026-01-02T00:00:00Z', sha: 'bbbb222222', case: 'y' }),
    entry({ date: '2026-01-03T00:00:00Z', sha: 'cccc333333', suite: 'other' }),
  ]
  expect(baselineRun(l, 'last', 'demo').map(e => e.case)).toEqual(['x', 'y'])
  expect(baselineRun(l, 'aaaa', 'demo')).toHaveLength(1)
  expect(baselineRun(l, 'zzzz', 'demo')).toEqual([])
  expect(baselineRun(l, 'a', 'demo')).toEqual([]) // too short to name a commit
})

test('compare: a drop of 1/3 or more is a regression, smaller drops and gains are not', () => {
  const before = [entry({ case: 'a', passRate: 1 }), entry({ case: 'b', passRate: 1 }), entry({ case: 'c', passRate: 0.5 }), entry({ case: 'd', model: 'sonnet', passRate: 1 })]
  const now = [entry({ case: 'a', passRate: 2 / 3 }), entry({ case: 'b', passRate: 0.8 }), entry({ case: 'c', passRate: 1 }), entry({ case: 'd', model: 'haiku', passRate: 0 }), entry({ case: 'e', passRate: 0 })]
  const rows = compare(now, before)
  expect(rows.map(r => r.regressed)).toEqual([true, false, false, false, false])
  expect(rows[4]!.delta).toBeNull() // no earlier line for that case or model: new, not a drop
  expect(formatCompare(rows, 'last', before.length)).toContain('REGRESSION')
  expect(formatCompare(rows, 'last', 0)).toContain('nothing to compare')
})

test('recordAndCompare: compares with what was recorded before, then records; exit 1 on a drop', () => {
  const path = join(tmp(), 'ledger.jsonl')
  const env = { EVALS_LEDGER: path }
  const out: string[] = []
  const log = (s: string) => out.push(s)
  expect(recordAndCompare([entry({ passRate: 1 })], ['--record'], 'demo', log, env)).toBe(0)
  // --compare last must not see this run itself: compare first, record after.
  expect(recordAndCompare([entry({ date: '2026-01-02T00:00:00Z', passRate: 0 })], ['--compare', 'last', '--record'], 'demo', log, env)).toBe(1)
  expect(readLedger(path)).toHaveLength(2)
  expect(recordAndCompare([entry({ date: '2026-01-03T00:00:00Z', passRate: 0 })], ['--compare', 'last'], 'demo', log, env)).toBe(0) // 0 -> 0
  expect(readLedger(path)).toHaveLength(2) // no --record: nothing written
})

test('judgeLoad: under the warning size and within 5% of the baseline', () => {
  expect(judgeLoad(1000, 1000).pass).toBe(true)
  expect(judgeLoad(1050, 1000).pass).toBe(true)
  expect(judgeLoad(1051, 1000).pass).toBe(false)
  expect(judgeLoad(949, 1000).pass).toBe(false)
  expect(judgeLoad(1000, undefined).pass).toBe(false)
  expect(judgeLoad(LOAD_WARN_BYTES + 1, LOAD_WARN_BYTES + 1).pass).toBe(false)
})

test('start-load fixtures measure with the framework code: rules, indexes and skill descriptions are counted', async () => {
  const repo = join(import.meta.dir, '..')
  const m = await measureFixture(join(repo, 'evals/start-load/fixtures/typical'), 'typical', repo)
  const rels = m.parts.map(p => p.rel)
  expect(rels).toContain('CLAUDE.md')
  expect(rels).toContain('memory/index-service.md')
  expect(rels).toContain('.claude/rules/safety.md')
  expect(rels.some(r => r.includes('release-notes') && r.endsWith('description'))).toBe(true)
  expect(m.bytes).toBeLessThan(LOAD_WARN_BYTES)
  const baseline = JSON.parse(readFileSync(join(repo, 'evals/start-load/baseline.json'), 'utf8')) as Record<string, number>
  expect(judgeLoad(m.bytes, baseline.typical).pass).toBe(true)
})
