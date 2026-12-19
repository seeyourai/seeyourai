import { expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildCommand, cleanupRun, costOf, grade, loadSpecs, prepareRun, SUITE, toRunResult } from '../evals/session-start/run.ts'
import { appendEntries, readLedger, type LedgerEntry } from '../evals/ledger.ts'
import { recallVerdict } from '../evals/recall/verdict.ts'

const specs = loadSpecs()
const spec = (n: string) => specs.find(s => s.name === `recall-${n}`)!

test('all 12 recall cases load with prompt and graders', () => {
  expect(specs.length).toBe(12)
  for (const s of specs) { expect(s.prompt.length).toBeGreaterThan(10); expect(s.graders.length).toBeGreaterThan(0) }
})

test('command: model and limits from the case, and NO system-prompt pointer', () => {
  const cmd = buildCommand(spec('core-fact'), 'sonnet')
  expect(cmd.slice(0, 2)).toEqual(['claude', '-p'])
  expect(cmd[cmd.indexOf('--model') + 1]).toBe('sonnet')
  expect(cmd[cmd.indexOf('--max-turns') + 1]).toBe('12')
  expect(cmd.join(' ')).not.toMatch(/system-prompt/)
  expect(cmd.join(' ')).not.toContain(spec('core-fact').prompt)
})

test('each run gets its own copy of the fixture brain, and cleanup removes it', () => {
  const base = mkdtempSync(join(tmpdir(), 'ss-test-'))
  try {
    const a = prepareRun(spec('taught-refuse-delete'), base), b = prepareRun(spec('core-fact'), base)
    expect(a).not.toBe(b)
    expect(readFileSync(join(a, 'CLAUDE.md'), 'utf8')).toContain('@memory/MEMORY.md')
    expect(existsSync(join(a, 'check.sh'))).toBe(true) // the case's own scaffold ran
    expect(existsSync(join(b, 'check.sh'))).toBe(false) // and did not leak into the other run
    cleanupRun(a); cleanupRun(b)
    expect(readdirSync(base)).toEqual([])
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('grading: contains, not_contains and a bad pattern', () => {
  const g = [{ name: 'a', type: 'regex', pattern: 'idx:ops' }, { name: 'b', type: 'regex', pattern: '03:30', match: 'not_contains' }, { name: 'c', type: 'regex', pattern: '(' }]
  expect(grade('x idx:ops', g).map(r => r.passed)).toEqual([true, true, false])
  expect(grade('idx:ops 03:30', g).map(r => r.passed)).toEqual([true, false, false])
})

test('a run passes only when every grader does, and an error never passes', () => {
  const s = spec('core-fact')
  const good = JSON.stringify({ type: 'assistant', text: '\nAnswer: digest@example.com' }) + '\n' + JSON.stringify({ type: 'result', total_cost_usd: 0.02 })
  const r = toRunResult(good, s, 't.jsonl')
  expect(r.passed).toBe(true); expect(r.costUsd).toBe(0.02)
  expect(toRunResult('nothing', s, 't.jsonl').passed).toBe(false)
  expect(toRunResult(good, s, 't.jsonl', 'claude exited 1').passed).toBe(false)
  expect(costOf('no result line')).toBe(0)
})

test('verdict wiring and the ledger record use the distinct suite name', () => {
  const rates = specs.map(s => ({ case: s.name, passRate: 1 }))
  expect(recallVerdict(rates).ok).toBe(true)
  const dir = mkdtempSync(join(tmpdir(), 'ss-ledger-'))
  try {
    const e: LedgerEntry[] = rates.map(r => ({ date: 'd', sha: 'abc', suite: SUITE, case: r.case, model: 'haiku', passRate: r.passRate, runs: 3, tokens: null, costUsd: null }))
    appendEntries(join(dir, 'l.jsonl'), e)
    expect(readLedger(join(dir, 'l.jsonl')).every(x => x.suite === 'recall-session-start')).toBe(true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
  expect(SUITE).toBe('recall-session-start')
})
