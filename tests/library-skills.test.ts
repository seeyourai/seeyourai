// The skills library in the brain (lib/bot/library-skills.ts), switched on per bot: linked at launch
// (commands/bot-folder.ts), the `seeyourai skills` verbs and the dashboard route. Temp homes only.

import { describe, expect, test } from 'bun:test'
import { lstat, mkdir, readFile, readlink, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { provisionSkills } from '../src/commands/bot-folder.ts'
import { runSkills } from '../src/commands/skills-cli.ts'
import { skillsRoutes } from '../src/commands/skills-routes.ts'
import { brainRoot } from '../src/lib/core/brain-root.ts'
import { listLibrarySkills, parseSkillList, setBotSkill } from '../src/lib/bot/library-skills.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtemp } from './tmp'

async function rig(fn: (r: { home: string; botDir: string; env: string; skills: string; lib: string; ctx: (raw?: Record<string, string>) => ReturnType<typeof makeTestCtx> }) => Promise<void>): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'syai-libskills-'))
  const botDir = join(home, 'folders', 'helperbot')
  const lib = join(home, 'brain', 'skills')
  for (const [n, d] of [['garden-log', 'Keep a garden log'], ['release-notes', 'Draft notes']] as const) {
    await mkdir(join(lib, n), { recursive: true })
    await writeFile(join(lib, n, 'SKILL.md'), `---\nname: ${n}\ndescription: ${d}\n---\n# ${n}\n`)
  }
  await mkdir(join(home, 'bots'), { recursive: true })
  await mkdir(botDir, { recursive: true })
  const env = join(home, 'bots', 'helperbot.env')
  await writeFile(env, `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
  const ctx = (raw: Record<string, string> = {}) => makeTestCtx('helperbot', { seeyouraiHome: home, botDir, harnessDir: join(home, 'no-harness'), raw })
  await fn({ home, botDir, env, skills: join(botDir, '.claude', 'skills'), lib, ctx })
}

describe('the library', () => {
  test('lists folders with a SKILL.md; the brain root is configurable', async () => {
    await rig(async ({ home }) => {
      expect((await listLibrarySkills(home, {})).map(s => [s.name, s.description])).toEqual([['garden-log', 'Keep a garden log'], ['release-notes', 'Draft notes']])
      expect(brainRoot(home, {})).toBe(join(home, 'brain'))
      expect(brainRoot(home, { SEEYOURAI_BRAIN_ROOT: '/elsewhere/mybrain' })).toBe('/elsewhere/mybrain')
      await writeFile(join(home, 'config'), 'BRAIN_ROOT=/from/config\n')
      expect(brainRoot(home, {})).toBe('/from/config')
      expect(brainRoot(home, { SEEYOURAI_BRAIN_ROOT: '/elsewhere/mybrain' })).toBe('/elsewhere/mybrain')
    })
  })
  test('the setting round-trips, and none are on by default', async () => {
    await rig(async ({ home, env }) => {
      expect(parseSkillList(undefined)).toEqual([])
      expect(await setBotSkill(join(home, 'bots'), 'helperbot', 'garden-log', true)).toEqual(['garden-log'])
      expect(await setBotSkill(join(home, 'bots'), 'helperbot', 'release-notes', true)).toEqual(['garden-log', 'release-notes'])
      expect(await readFile(env, 'utf8')).toContain("BOT_SKILLS='garden-log,release-notes'")
      expect(await setBotSkill(join(home, 'bots'), 'helperbot', 'garden-log', false)).toEqual(['release-notes'])
      await setBotSkill(join(home, 'bots'), 'helperbot', 'release-notes', false)
      expect(await readFile(env, 'utf8')).toBe(`BOT_DIR=${join(home, 'folders', 'helperbot')}\nBOT_CMD=true\n`)
      await expect(setBotSkill(join(home, 'bots'), 'nobot', 'x', true)).rejects.toThrow('no such agent')
    })
  })
})

describe('linking at launch', () => {
  test('nothing on: nothing linked; on: linked and gitignored; off again: link and ignore line gone', async () => {
    await rig(async ({ skills, lib, ctx }) => {
      await provisionSkills(ctx())
      expect(await lstat(join(skills, 'garden-log')).catch(() => null)).toBeNull()
      await provisionSkills(ctx({ BOT_SKILLS: 'garden-log' }))
      expect(await readlink(join(skills, 'garden-log'))).toBe(join(lib, 'garden-log'))
      expect(await lstat(join(skills, 'release-notes')).catch(() => null)).toBeNull()
      expect((await readFile(join(skills, '.gitignore'), 'utf8')).split('\n')).toContain('/garden-log')
      await provisionSkills(ctx({ BOT_SKILLS: 'release-notes' }))
      expect(await lstat(join(skills, 'garden-log')).catch(() => null)).toBeNull()
      expect(await lstat(join(skills, 'release-notes'))).toBeTruthy()
      await provisionSkills(ctx())
      expect(await lstat(join(skills, 'release-notes')).catch(() => null)).toBeNull()
      expect((await readFile(join(skills, '.gitignore'), 'utf8')).split('\n')).not.toContain('/release-notes')
    })
  })
  test("a bot's own skill of the same name wins, and stays when switched off", async () => {
    await rig(async ({ skills, ctx }) => {
      await mkdir(join(skills, 'garden-log'), { recursive: true })
      await writeFile(join(skills, 'garden-log', 'SKILL.md'), '# mine\n')
      await provisionSkills(ctx({ BOT_SKILLS: 'garden-log' }))
      expect((await lstat(join(skills, 'garden-log'))).isSymbolicLink()).toBe(false)
      await provisionSkills(ctx())
      expect(await readFile(join(skills, 'garden-log', 'SKILL.md'), 'utf8')).toBe('# mine\n')
    })
  })
  test('a stale link (its library skill deleted) is removed; a link to somewhere else is left', async () => {
    await rig(async ({ skills, lib, home, ctx }) => {
      await provisionSkills(ctx({ BOT_SKILLS: 'garden-log' }))
      await mkdir(join(home, 'elsewhere', 'mine'), { recursive: true })
      await symlink(join(home, 'elsewhere', 'mine'), join(skills, 'mine'))
      const { rm } = await import('node:fs/promises')
      await rm(join(lib, 'garden-log'), { recursive: true })
      await provisionSkills(ctx({ BOT_SKILLS: 'garden-log' }))
      expect(await lstat(join(skills, 'garden-log')).catch(() => null)).toBeNull()
      expect((await lstat(join(skills, 'mine'))).isSymbolicLink()).toBe(true)
    })
  })
})

describe('seeyourai skills', () => {
  test('list, on, off, and the words about when it applies', async () => {
    await rig(async ({ home }) => {
      const d = { home, env: {} }
      expect((await runSkills(['list'], d)).text).toContain('off for every agent')
      const on = await runSkills(['on', 'garden-log', 'helperbot'], d)
      expect(on.code).toBe(0)
      expect(on.text).toContain('next starts')
      expect((await runSkills(['list'], d)).text).toContain('on for helperbot')
      expect((await runSkills(['on', 'nope', 'helperbot'], d)).code).toBe(1)
      expect((await runSkills(['on', 'garden-log', 'nobot'], d)).text).toContain('no such agent')
      expect((await runSkills(['off', 'garden-log', 'helperbot'], d)).code).toBe(0)
      expect((await runSkills(['list'], d)).text).toContain('off for every agent')
      expect((await runSkills(['on'], d)).code).toBe(1)
    })
  })
})

describe('the dashboard route', () => {
  test('GET lists, POST switches, a device without full access is refused', async () => {
    await rig(async ({ home, env }) => {
      const o = { seeyouraiHome: home }
      const call = (method: string, body?: unknown, access?: 'full' | 'login') =>
        skillsRoutes(new Request('http://x/api/bot/helperbot/skills', { method, body: body ? JSON.stringify(body) : undefined }), new URL('http://x/api/bot/helperbot/skills'), { access }, o)
      const got = await (await call('GET'))!.json() as { library: { name: string; on: boolean }[] }
      expect(got.library.map(s => [s.name, s.on])).toEqual([['garden-log', false], ['release-notes', false]])
      expect((await call('POST', { skill: 'release-notes', on: true }))!.status).toBe(200)
      expect(await readFile(env, 'utf8')).toContain('BOT_SKILLS=release-notes')
      expect((await call('POST', { skill: 'nope', on: true }))!.status).toBe(404)
      expect((await call('POST', { skill: 'release-notes', on: false }, 'login'))!.status).toBe(403)
      expect((await call('GET', undefined, 'login'))!.status).toBe(403)
      expect(await readFile(env, 'utf8')).toContain('BOT_SKILLS=release-notes')
    })
  })
})
