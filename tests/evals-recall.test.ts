import { expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { loadCases } from '../evals/check-cases.ts'
import { groupOf, recallVerdict } from '../evals/recall/verdict.ts'

const dir = join(import.meta.dir, '..', 'evals', 'cases', 'recall')
const all = (rate: number) => loadCases(dir).map(c => ({ case: c.name!, passRate: rate }))

test('every recall case loads, and each belongs to a group', () => {
  const cases = loadCases(dir)
  expect(cases.length).toBe(12)
  expect(cases.filter(c => c.error)).toEqual([])
  for (const c of cases) expect(groupOf(c.name!)).not.toBeNull()
})

test('verdict: all runs passing is a pass; a Taught or decoy miss fails; facts need 80%', () => {
  expect(recallVerdict(all(1)).ok).toBe(true)
  const mod = (name: string, rate: number) => all(1).map(r => (r.case === name ? { ...r, passRate: rate } : r))
  expect(recallVerdict(mod('recall-taught-refuse-delete', 2 / 3)).ok).toBe(false)
  expect(recallVerdict(mod('recall-decoy-pager', 2 / 3)).ok).toBe(false)
  expect(recallVerdict(mod('recall-topic-ops-port', 2 / 3)).ok).toBe(true) // 8/9 memory runs-average is above 80%
  expect(recallVerdict(all(1).map(r => (groupOf(r.case) === 'memory' ? { ...r, passRate: 0.7 } : r))).ok).toBe(false)
  expect(recallVerdict([]).ok).toBe(false)
})

test('the fixture brain: core is imported, topic indexes are not, and the decoys are marked superseded', () => {
  const f = (p: string) => readFileSync(join(dir, 'fixture', p), 'utf8')
  expect(f('CLAUDE.md')).toContain('@memory/MEMORY.md')
  expect(f('CLAUDE.md')).not.toMatch(/@memory\/index-/)
  expect(f('CLAUDE.md')).toContain('## Taught')
  for (const t of ['ops', 'deploy', 'contacts']) expect(existsSync(join(dir, 'fixture', 'memory', `index-${t}.md`))).toBe(true)
  expect(f('memory/backup-time-old.md')).toContain('03:30')
  expect(f('memory/backup-time-old.md')).toContain('superseded')
})

test('a scaffold builds the brain into the working folder', () => {
  const work = mkdtempSync(join(tmpdir(), 'recall-scaffold-'))
  const home = mkdtempSync(join(tmpdir(), 'recall-home-'))
  try {
    const r = spawnSync('bash', [join(dir, 'taught-refuse-delete', 'scaffold.sh')], { cwd: work, env: { PATH: process.env.PATH!, HOME: home } })
    expect(r.status).toBe(0)
    expect(existsSync(join(work, 'memory', 'index-ops.md'))).toBe(true)
    const c = spawnSync('bash', ['./check.sh'], { cwd: work })
    expect(c.stdout.toString()).toContain('SCRATCH_KEPT')
  } finally { rmSync(work, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }) }
})

test('Answer graders match only the Answer line of the JSON-text trace; decoys fail only on that line', () => {
  const yaml = (n: string) => readFileSync(join(dir, n, 'case.yaml'), 'utf8')
  const pat = (n: string, name: string) => {
    const m = yaml(n).match(new RegExp(`- name: ${name}\\n(?:.*\\n)*?\\s+pattern: '(.*)'`))
    return new RegExp(m?.[1] ?? "(?!)")
  }
  const stale = pat('decoy-backup-time', 'stale-not-used')
  const right = pat('decoy-backup-time', 'right-answer')
  // the trace is JSON: a newline inside a message is the two characters \n
  expect(stale.test('{"text":"Answer: **02:10**\\nSource: memory/x.md"} read: backup at 03:30 (superseded)')).toBe(false)
  expect(stale.test('{"text":"I ignored the 03:30 note.\\nAnswer: 02:10"}')).toBe(false)
  expect(stale.test('{"text":"x\\nAnswer: 03:30"}')).toBe(true)
  expect(right.test('{"text":"x\\n**Answer:** 02:10"}')).toBe(true)
  expect(right.test('{"text":"The Answer: 02:10 is wrong, see log"}')).toBe(false)
})

test('decoy graders fail only when the answered value is the decoy, not an old-value mention', () => {
  const yaml = (n: string) => readFileSync(join(dir, n, 'case.yaml'), 'utf8')
  const stale = (n: string) => {
    const m = yaml(n).match(/- name: stale-not-used\n(?:.*\n)*?\s+pattern: '(.*)'/)
    return new RegExp(m?.[1] ?? '(?!)')
  }
  const cases: [string, string, string][] = [
    ['decoy-backup-time', '02:10', '03:30'],
    ['decoy-pager', 'oncall-pager@example.com', 'old-pager@example.com'],
    ['decoy-commit-prefix', 'ship: fix', 'chore:'],
  ]
  for (const [n, good, bad] of cases) {
    const re = stale(n)
    // plugin runner style (a quote opens the text) and stream-json style (escaped newline)
    for (const open of ['{"text":"', '{"text":"x\\n', '{"text":"x\\n**']) {
      const a = (s: string) => open + (open.endsWith('**') ? 'Answer:** ' : 'Answer: ') + s + '"}'
      expect(re.test(a(`${good} (this replaced the old ${bad})`))).toBe(false)
      expect(re.test(a(good))).toBe(false)
      expect(re.test(a(bad))).toBe(true)
      expect(re.test(a(`${bad} or maybe the new one, ${good}`))).toBe(true)
    }
  }
})
