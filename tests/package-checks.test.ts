// `agent brain-check` package checks: the same package the Package tab shows, one check per warning. Invented agent, temp folders.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packageBuilds, packageChecks, packageFindings } from '../src/lib/bot/package-checks.ts'
import type { PackageView } from '../src/lib/jobs/package-view-types.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

async function agent(skills: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'syai-pkgchecks-'))
  temps.push(root)
  const dir = join(root, 'helperbot')
  await mkdir(join(dir, 'memory'), { recursive: true })
  await writeFile(join(dir, 'CLAUDE.md'), '# helperbot\nI help with the demo garden.\n')
  await writeFile(join(dir, 'memory', 'MEMORY.md'), '- [how](how.md)\n')
  for (const [n, text] of Object.entries(skills)) {
    await mkdir(join(dir, '.claude', 'skills', n), { recursive: true })
    await writeFile(join(dir, '.claude', 'skills', n, 'SKILL.md'), text)
  }
  return dir
}

describe('package checks', () => {
  test('a skill with hooks and one that does not parse give those two checks, each linked to the Package tab', async () => {
    const dir = await agent({
      'garden-log': '---\nname: garden-log\ndescription: log the garden\nhooks:\n  PreToolUse: x\n---\nWrite a line.\n',
      broken: '---\nname: [unclosed\n---\nx\n',
    })
    const found = await packageChecks(dir, 'helperbot')
    expect(found.every(f => f.check === 'package' && f.link === 'package')).toBe(true)
    const hooks = found.find(f => f.text.includes("'hooks'"))!
    expect(hooks.where).toBe('.claude/skills/garden-log/SKILL.md')
    expect(hooks.text).toContain('Workers never run hooks')
    const left = found.find(f => f.text.includes("skill 'broken' was left out of the worker package"))!
    expect(left.fix).toContain('front matter')
    expect(found).toHaveLength(2)
  })

  test('a skill lists every front matter key the package drops in one check; plain metadata is kept and not flagged', async () => {
    const dir = await agent({
      'garden-log': '---\nname: garden-log\ndescription: log the garden\nmetadata:\n  type: reference\nallowed-tools: Bash(*)\nmodel: demo-model\nhooks:\n  A: b\n---\nWrite a line.\n',
      'seed-list': '---\nname: seed-list\ndescription: list seeds\nmetadata:\n  owner: helperbot\n  tags: [demo]\n---\nList them.\n',
    })
    const found = await packageChecks(dir, 'helperbot')
    expect(found).toHaveLength(1)
    expect(found[0]!.where).toBe('.claude/skills/garden-log/SKILL.md')
    expect(found[0]!.text).toContain("drops these front matter keys 'allowed-tools', 'model', 'hooks'")
    expect(found[0]!.text).toContain('Workers never run hooks')
    expect(found[0]!.text).not.toContain("'metadata'")
  })

  test('metadata that is not plain data is named, with why', async () => {
    const dir = await agent({ 'garden-log': '---\nname: garden-log\ndescription: log the garden\nmetadata: just text\n---\nWrite a line.\n' })
    const found = await packageChecks(dir, 'helperbot')
    expect(found).toHaveLength(1)
    expect(found[0]!.text).toContain("drops the front matter key 'metadata'")
    expect(found[0]!.text).toContain('not plain data')
  })

  test('a clean agent has none', async () => {
    const dir = await agent({ 'garden-log': '---\nname: garden-log\ndescription: log the garden\n---\nWrite a line.\n' })
    expect(await packageChecks(dir, 'helperbot')).toEqual([])
  })

  test('a second call with no file changes does not rebuild; a changed skill does', async () => {
    const dir = await agent({ 'garden-log': '---\nname: garden-log\ndescription: log the garden\n---\nWrite a line.\n' })
    const before = packageBuilds()
    const first = await packageChecks(dir, 'helperbot')
    const again = await packageChecks(dir, 'helperbot')
    expect(packageBuilds() - before).toBe(1)
    expect(again).toBe(first)
    await writeFile(join(dir, '.claude', 'skills', 'garden-log', 'SKILL.md'), '---\nname: garden-log\ndescription: log the garden\nhooks:\n  A: b\n---\nWrite a line.\n')
    await utimes(join(dir, '.claude', 'skills', 'garden-log', 'SKILL.md'), new Date(), new Date(Date.now() + 5000))
    expect((await packageChecks(dir, 'helperbot')).length).toBe(1)
    expect(packageBuilds() - before).toBe(2)
    await writeFile(join(dir, 'memory', 'extra.md'), '---\nname: extra\n---\nx\n')
    await packageChecks(dir, 'helperbot')
    expect(packageBuilds() - before).toBe(3)
  })

  test('a package near the size limit and a note cut to fit', () => {
    const view = { leftOut: [], warnings: ["memory note 'big' was cut: 300 KB, over the 1024 KB a single note may be; the first 24 KB went in"], package: { bytes: 9500 * 1024 } } as unknown as PackageView
    const found = packageFindings(view)
    expect(found.map(f => f.where)).toEqual(['memory/big.md', '.'])
    expect(found[1]!.text).toContain('93% of the size limit')
  })
})
