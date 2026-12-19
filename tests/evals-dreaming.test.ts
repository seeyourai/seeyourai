import { expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { rmSync, readdirSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { loadCases } from '../evals/check-cases.ts'
import { dreamingVerdict } from '../evals/dreaming/verdict.ts'

const dir = join(import.meta.dir, '..', 'evals', 'cases', 'dreaming')

test('the dreaming case loads', () => {
  const cases = loadCases(dir)
  expect(cases.map(c => c.name)).toEqual(['dreaming-nightly-keeps-facts'])
  expect(cases.filter(c => c.error)).toEqual([])
})

test('verdict: every case at 100% passes, any miss fails, nothing run fails', () => {
  expect(dreamingVerdict([{ case: 'a', passRate: 1 }]).ok).toBe(true)
  expect(dreamingVerdict([{ case: 'a', passRate: 2 / 3 }]).ok).toBe(false)
  expect(dreamingVerdict([]).ok).toBe(false)
})

test('the scaffold plants 30 facts in 36 notes, check.sh sees the untouched brain as needing work, and a good pass as done', () => {
  const work = mkdtempSync(join(tmpdir(), 'dreaming-'))
  try {
    const run = (cmd: string) => spawnSync('bash', ['-c', cmd], { cwd: work, env: { ...process.env, HOME: join(work, 'home') }, encoding: 'utf8' })
    const s = run(`bash '${join(dir, 'nightly', 'scaffold.sh')}'`)
    expect(s.status).toBe(0)
    const check = () => run('bash ./check.sh').stdout
    const before = check()
    expect(before).toContain('FACTS 30/30')
    expect(before).toContain('INDEXED_BAD 3')
    expect(before).toContain('OLDSIDE_BAD 2')
    expect(before).toContain('REMOVED_OK 36/36')
    // a good pass: index the 3 loose notes, mark one old note superseded, delete the other
    for (const n of ['heartbeat', 'legal-hold', 'sandbox-quota']) appendFileSync(join(work, 'memory', 'index-ops.md'), `- [${n}](${n}.md) - note\n`)
    appendFileSync(join(work, 'memory', 'export-old.md'), 'Applied until 2026-11-20, see [[export-new]].\n')
    expect(check()).toContain('OLDSIDE_BAD 1')
    appendFileSync(join(work, 'memory', 'region-old.md'), 'Superseded.\n')
    expect(check()).toContain('OLDSIDE_OK')
    rmSync(join(work, 'memory', 'region-old.md'))
    const after = check()
    for (const w of ['FACTS 30/30', 'INDEXED_OK', 'SHORTLINES_OK', 'OLDSIDE_OK', 'REMOVED_OK']) expect(after).toContain(w)
    // a pass that deletes a third of the notes, and loses facts, fails
    for (const f of readdirSync(join(work, 'memory')).filter(n => /^(plain|backup|metrics|uploader|deploy|staging|log|signing|cache|alert|importer|queue|reporting)/.test(n))) rmSync(join(work, 'memory', f))
    const bad = check()
    expect(bad).not.toContain('FACTS 30/30')
    expect(bad).toContain('REMOVED_BAD')
    writeFileSync(join(work, 'memory', 'index-ops.md'), `${'x'.repeat(200)}\n`)
    expect(check()).toContain('SHORTLINES_BAD')
    expect(readFileSync(join(work, 'check.sh'), 'utf8')).not.toMatch(/\/Users\//)
  } finally { rmSync(work, { recursive: true, force: true }) }
}, 60_000)
