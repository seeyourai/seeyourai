// The start-load suite: no model. Usage: bun evals/start-load/measure.ts [--update-baseline] [--record] [--compare <sha|last>]
// Exits 1 when a fixture fails (over the warning size, or off its baseline by more than 5%) or a recorded case regressed.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gitSha, recordAndCompare, type LedgerEntry } from '../ledger.ts'
import { judgeLoad, measureFixture } from './load.ts'

const here = dirname(new URL(import.meta.url).pathname)
const repo = join(here, '..', '..')
const baselinePath = join(here, 'baseline.json')
const baseline: Record<string, number> = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : {}
const update = process.argv.includes('--update-baseline')

const fixtures = readdirSync(join(here, 'fixtures')).sort()
const entries: LedgerEntry[] = []
const date = new Date().toISOString()
const sha = gitSha(repo)
const next: Record<string, number> = {}
let failed = 0
console.log('fixture | bytes | tokens | baseline | verdict')
for (const name of fixtures) {
  const m = await measureFixture(join(here, 'fixtures', name), name, repo)
  next[name] = m.bytes
  const v = update ? { pass: true, reasons: [] } : judgeLoad(m.bytes, baseline[name])
  if (!v.pass) failed++
  console.log([name, m.bytes, m.tokens, baseline[name] ?? '-', v.pass ? 'pass' : `FAIL: ${v.reasons.join('; ')}`].join(' | '))
  entries.push({ date, sha, suite: 'start-load', case: name, model: 'none', passRate: v.pass ? 1 : 0, runs: 1, tokens: m.tokens, costUsd: null })
}
if (update) {
  writeFileSync(baselinePath, JSON.stringify(next, null, 2) + '\n')
  console.log(`baseline written: ${baselinePath}`)
}
const code = recordAndCompare(entries, process.argv, 'start-load')
process.exitCode = failed ? 1 : code
