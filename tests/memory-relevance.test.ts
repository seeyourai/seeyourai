import { describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rankByRelevance, tokenize } from '../src/lib/jobs/memory-relevance.ts'
import { buildAgentPackage } from '../src/lib/jobs/agent-package.ts'

describe('rankByRelevance', () => {
  test('tokenizer drops stop words and short words', () => {
    expect([...tokenize('The Android app is on a PC, with APK builds')].sort()).toEqual(['android', 'apk', 'app', 'builds'].sort())
  })
  test('more overlap first; ties keep index order', () => {
    const notes = [
      { slug: 'a', description: 'android watering plan' },
      { slug: 'b', description: 'android release builds' },
      { slug: 'c', description: 'android release builds tomato' },
      { slug: 'd', description: 'unrelated' },
      { slug: 'e', description: 'also unrelated' },
    ]
    expect(rankByRelevance(notes, 'Fix the android release builds')).toEqual(['b', 'c', 'a', 'd', 'e'])
  })
  test('a feedback note gets a small boost but loses to real overlap', () => {
    const notes = [
      { slug: 'x', description: 'nothing here' },
      { slug: 'rule', description: 'nothing here', type: 'feedback' },
      { slug: 'hit', description: 'android release builds' },
    ]
    expect(rankByRelevance(notes, 'android release builds')).toEqual(['hit', 'rule', 'x'])
  })
  test('the index line counts', () => {
    expect(rankByRelevance([{ slug: 'p' }, { slug: 'q', indexLine: '- [Q](q.md) — dashboard charts' }], 'dashboard charts')).toEqual(['q', 'p'])
  })
})

async function agent(): Promise<{ dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'pkg-rel-'))
  await mkdir(join(dir, 'memory'), { recursive: true })
  await writeFile(join(dir, 'AGENTS.md'), '# helperbot\n')
  return { dir }
}
const note = (name: string, description: string, type = 'project') => `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: ${type}\ntype: ${type}\n---\nbody of ${name}\n`
const call = (dir: string, brief: string) => buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, undefined, [], { jobId: 'j-1', now: Date.now(), brief, brainRoot: dir, skipDirs: [], agentDirs: [dir] })

describe('package memory pick by relevance', () => {
  test('with room for nine default notes the relevant one wins over index order', async () => {
    const { dir } = await agent()
    const big = 'x'.repeat(900 * 1024)
    const names = Array.from({ length: 10 }, (_, i) => `n${i}`)
    for (const n of names) await writeFile(join(dir, 'memory', `${n}.md`), note(n, n === 'n9' ? 'android release builds' : 'tomato plan') + big)
    await writeFile(join(dir, 'memory', 'MEMORY.md'), names.map(s => `- [${s}](${s}.md) — x`).join('\n') + '\n')
    const b = await call(dir, 'Fix the android release builds')
    const paths = b.parts.map(p => p.path)
    expect(paths).toContain('memory/n9.md')
    expect(paths).not.toContain('memory/n8.md')
  })
  test('a skill with package: never is not sent', async () => {
    const { dir } = await agent()
    for (const [n, fm] of [['keep', 'name: keep\ndescription: ok'], ['skipme', 'name: skipme\ndescription: no\npackage: never'], ['skipme2', 'name: skipme2\ndescription: no\nmetadata:\n  package: never']] as const) {
      await mkdir(join(dir, '.claude', 'skills', n), { recursive: true })
      await writeFile(join(dir, '.claude', 'skills', n, 'SKILL.md'), `---\n${fm}\n---\nbody\n`)
    }
    const paths = (await call(dir, 'x')).parts.map(p => p.path)
    expect(paths).toContain('skills/keep/SKILL.md')
    expect(paths.some(p => p.startsWith('skills/skipme'))).toBe(false)
  })
})
