// Built-in skill links go through <home>/runtime/current, so an update moves them. Temp homes only.

import { describe, expect, test } from 'bun:test'
import { lstat, mkdir, readlink, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { provisionSkills } from '../src/commands/bot-folder.ts'
import { markCurrent } from '../src/lib/core/runtime-current.ts'
import { formatStaleLinks, staleRuntimeLinks } from '../src/lib/bot/skill-links-check.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtemp } from './tmp'

async function build(home: string, name: string): Promise<string> {
  const dir = join(home, 'runtime', name)
  await mkdir(join(dir, '.agents', 'skills', 'seeyourai'), { recursive: true })
  await writeFile(join(dir, '.agents', 'skills', 'seeyourai', 'SKILL.md'), `---\nname: seeyourai\ndescription: x\n---\n${name}\n`)
  await writeFile(join(dir, '.complete'), `${name}\n`)
  return dir
}

async function rig(fn: (r: { home: string; botDir: string; skills: string; run: (harness: string) => Promise<void> }) => Promise<void>): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'syai-rtlinks-'))
  const botDir = join(home, 'folders', 'helperbot')
  await mkdir(botDir, { recursive: true })
  const run = (harnessDir: string) => provisionSkills(makeTestCtx('helperbot', { seeyouraiHome: home, botDir, harnessDir, raw: {} }))
  await fn({ home, botDir, skills: join(botDir, '.claude', 'skills'), run })
}

describe('built-in skill links', () => {
  test('an old runtime link moves to current, user links stay, and a second run changes nothing', async () => {
    await rig(async ({ home, botDir, skills, run }) => {
      const old = await build(home, '2026.12.40-aaaa')
      await build(home, '2026.12.72-bbbb')
      markCurrent(home, '2026.12.40-aaaa')
      await run(old)
      const link = join(skills, 'seeyourai')
      const want = join(home, 'runtime', 'current', '.agents', 'skills', 'seeyourai')
      expect(await readlink(link)).toBe(want)
      markCurrent(home, '2026.12.72-bbbb')
      expect(await readlink(join(home, 'runtime', 'current'))).toBe('2026.12.72-bbbb')
      // A link made by an earlier version straight into the old build, and one of the user's own.
      await unlink(link)
      await symlink(join(old, '.agents', 'skills', 'seeyourai'), link)
      await mkdir(join(home, 'mine', 'notes'), { recursive: true })
      await symlink(join(home, 'mine', 'notes'), join(skills, 'notes'))
      expect(await staleRuntimeLinks(home, botDir)).toEqual(['seeyourai'])
      expect(formatStaleLinks(['seeyourai'])).toContain('seeyourai')
      await run(old) // still launched from the old folder
      expect(await readlink(link)).toBe(want)
      expect(await readlink(join(skills, 'notes'))).toBe(join(home, 'mine', 'notes'))
      expect(await staleRuntimeLinks(home, botDir)).toEqual([])
      const before = (await lstat(link)).mtimeMs
      await run(old)
      expect((await lstat(link)).mtimeMs).toBe(before)
      expect(await Bun.file(join(link, 'SKILL.md')).text()).toContain('2026.12.72-bbbb')
    })
  })

  test('a user link with the same name as a built-in skill is never replaced', async () => {
    await rig(async ({ home, skills, run }) => {
      const b = await build(home, '2026.12.72-bbbb')
      markCurrent(home, '2026.12.72-bbbb')
      await mkdir(skills, { recursive: true })
      await mkdir(join(home, 'mine', 'seeyourai'), { recursive: true })
      await symlink(join(home, 'mine', 'seeyourai'), join(skills, 'seeyourai'))
      await run(b)
      expect(await readlink(join(skills, 'seeyourai'))).toBe(join(home, 'mine', 'seeyourai'))
    })
  })

  test('current never goes back to an older build', async () => {
    await rig(async ({ home }) => {
      await build(home, '2026.12.72-bbbb')
      await build(home, '2026.12.40-aaaa')
      markCurrent(home, '2026.12.72-bbbb')
      markCurrent(home, '2026.12.40-aaaa')
      expect(await readlink(join(home, 'runtime', 'current'))).toBe('2026.12.72-bbbb')
    })
  })
})
