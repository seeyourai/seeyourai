// Which skills an agent loads and where each comes from (lib/bot/skill-sources.ts, `seeyourai skills list --bot`).
// Temp homes only: nothing outside them is read.

import { describe, expect, test } from 'bun:test'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runSkills } from '../src/commands/skills-cli.ts'
import { skillSourcesOf } from '../src/lib/bot/skill-sources.ts'
import { mkdtemp } from './tmp'

async function skill(dir: string, name: string, description = `${name} skill`): Promise<void> {
  await mkdir(join(dir, name), { recursive: true })
  await writeFile(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`)
}

async function rig(fn: (r: { home: string; user: string; bot: string; run: (harness?: 'claude-code' | 'codex' | 'grok') => ReturnType<typeof skillSourcesOf> }) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'syai-skillsrc-'))
  const home = join(root, 'home')
  const user = join(root, 'user')
  const bot = join(root, 'brain', 'agents', 'helperbot')
  await mkdir(home, { recursive: true }); await mkdir(user, { recursive: true }); await mkdir(bot, { recursive: true })
  const run = (harness: 'claude-code' | 'codex' | 'grok' = 'claude-code') => skillSourcesOf({ bot: 'helperbot', botDir: bot, userHome: user, seeyouraiHome: home, harness, env: { SEEYOURAI_BRAIN_ROOT: join(root, 'brain') } })
  await fn({ home, user, bot, run })
}

describe('skill sources', () => {
  test('each source is read and named, with its description', async () => {
    await rig(async ({ user, bot, run }) => {
      await skill(join(bot, '.agents', 'skills'), 'garden-log', 'Keep a garden log')
      await mkdir(join(bot, '.claude'), { recursive: true })
      await symlink('../.agents/skills', join(bot, '.claude', 'skills'))
      await skill(join(bot, '..', '..', 'shared', 'skills'), 'team-voice')
      await skill(join(user, '.claude', 'skills'), 'house-style')
      await skill(join(user, '.claude', 'skills', 'synced'), 'trip-notes')
      await skill(join(user, '.claude', 'plugins', 'synced'), 'synced-plugin-skill')
      const install = join(user, '.claude', 'plugins', 'cache', 'review-tools')
      await skill(join(install, 'skills'), 'review')
      await writeFile(join(user, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'review-tools@example-market': [{ installPath: install }] } }))
      const r = await run()
      const by = Object.fromEntries(r.skills.map(s => [s.name, s]))
      expect(by['garden-log']).toMatchObject({ source: 'brain', description: 'Keep a garden log', wins: true })
      expect(by['team-voice']!.source).toBe('shared')
      expect(by['house-style']!.source).toBe('user')
      expect(by['trip-notes']!.source).toBe('synced')
      expect(by['synced-plugin-skill']!.source).toBe('synced')
      expect(by.review).toMatchObject({ source: 'plugin', via: 'review-tools@example-market' })
      expect(r.skills.filter(s => s.name === 'garden-log')).toHaveLength(1) // the link and its target are one folder
      expect(r.errors).toEqual([])
    })
  })

  test('a link out of the agent is built in; a link into the brain library is the brain\'s', async () => {
    await rig(async ({ user, bot, run }) => {
      await skill(join(user, '..', 'harness', '.agents', 'skills'), 'seeyourai')
      await skill(join(user, '..', 'brain', 'skills'), 'release-notes')
      await mkdir(join(bot, '.claude', 'skills'), { recursive: true })
      await symlink(join(user, '..', 'harness', '.agents', 'skills', 'seeyourai'), join(bot, '.claude', 'skills', 'seeyourai'))
      await symlink(join(user, '..', 'brain', 'skills', 'release-notes'), join(bot, '.claude', 'skills', 'release-notes'))
      const r = await run()
      expect(r.skills.map(s => [s.name, s.source])).toEqual([['seeyourai', 'built-in'], ['release-notes', 'brain']])
    })
  })

  test('a clash: the first source wins and the others say who beat them', async () => {
    await rig(async ({ user, bot, run }) => {
      await skill(join(bot, '.claude', 'skills'), 'weekly-plan', 'the brain copy')
      await skill(join(user, '.claude', 'skills'), 'weekly-plan', 'the user copy')
      await skill(join(user, '.claude', 'skills', 'synced'), 'weekly-plan', 'the account copy')
      const r = await run()
      expect(r.clashes).toEqual([{ name: 'weekly-plan', winner: 'brain', others: ['user', 'synced'] }])
      expect(r.skills.map(s => [s.source, s.wins, s.shadowedBy])).toEqual([['brain', true, undefined], ['user', false, 'brain'], ['synced', false, 'brain']])
    })
  })

  test('synced is its own source, and not counted as user', async () => {
    await rig(async ({ user, run }) => {
      await skill(join(user, '.claude', 'skills', 'synced'), 'trip-notes')
      const r = await run()
      expect(r.skills.map(s => [s.name, s.source])).toEqual([['trip-notes', 'synced']])
    })
  })

  test('a plugin skill does not clash with a plain skill of the same name', async () => {
    await rig(async ({ user, bot, run }) => {
      const install = join(user, 'p')
      await skill(join(install, 'skills'), 'review')
      await mkdir(join(user, '.claude', 'plugins'), { recursive: true })
      await writeFile(join(user, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'review-tools@m': [{ installPath: install }] } }))
      await skill(join(bot, '.claude', 'skills'), 'review')
      expect((await run()).clashes).toEqual([])
    })
  })

  test('missing folders are fine: nothing, and no error', async () => {
    await rig(async ({ run }) => {
      const r = await run()
      expect(r.skills).toEqual([])
      expect(r.errors).toEqual([])
      expect(r.sync).toEqual({ skills: 'not set', plugins: 'not set' })
    })
  })

  test('the sync settings come from the effective settings: the agent\'s override the user\'s', async () => {
    await rig(async ({ user, bot, run }) => {
      await mkdir(join(user, '.claude'), { recursive: true }); await mkdir(join(bot, '.claude'), { recursive: true })
      await writeFile(join(user, '.claude', 'settings.json'), JSON.stringify({ syncClaudeAiSkills: true, syncClaudeAiPlugins: true }))
      await writeFile(join(bot, '.claude', 'settings.local.json'), JSON.stringify({ syncClaudeAiPlugins: false }))
      expect((await run()).sync).toEqual({ skills: 'on', plugins: 'off' })
    })
  })

  test('an agent on another tool reads only .agents/skills (Grok also .grok/skills), and has no sync line', async () => {
    await rig(async ({ user, bot, run }) => {
      await skill(join(bot, '.agents', 'skills'), 'garden-log')
      await skill(join(bot, '.grok', 'skills'), 'grok-only')
      await skill(join(user, '.claude', 'skills'), 'house-style')
      const codex = await run('codex')
      expect(codex.skills.map(s => s.name)).toEqual(['garden-log'])
      expect(codex.sync).toBeNull()
      expect(codex.read).toEqual(['built-in', 'brain'])
      expect((await run('grok')).skills.map(s => s.name).sort()).toEqual(['garden-log', 'grok-only'])
    })
  })

  test('the command: --bot with --json, a text row per skill, and an unknown agent', async () => {
    await rig(async ({ home, bot }) => {
      await mkdir(join(home, 'bots'), { recursive: true })
      await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${bot}\nBOT_CMD=true\n`)
      await skill(join(bot, '.claude', 'skills'), 'garden-log', 'Keep a garden log')
      const env = { SEEYOURAI_BRAIN_ROOT: join(home, 'brain') }
      const userHome = join(home, 'nouser')
      const text = await runSkills(['list', '--bot', 'helperbot'], { home, env, userHome })
      expect(text.code).toBe(0)
      expect(text.text).toContain('garden-log')
      expect(text.text).toContain('Keep a garden log')
      expect(text.text).toContain('brain')
      const json = await runSkills(['list', '--bot=helperbot', '--json'], { home, env, userHome })
      expect(JSON.parse(json.text).skills[0]).toMatchObject({ name: 'garden-log', source: 'brain' })
      expect((await runSkills(['list', '--bot', 'nobody'], { home, env, userHome })).code).toBe(1)
    })
  })
})
