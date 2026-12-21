// The AI programs (src/harness/index.ts): one interface, and every program keeps the same promises. A new program is added to the table
// and these run on it without being told.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { harnessFor, harnessNamed, hasTrustGrant } from '../src/harness/index.ts'
import { aboutOf, aboutOfJob, DEFAULT_HARNESS, jobNameOf, kindUnlessDefault } from '../src/harness/which.ts'
import { HARNESS_KINDS } from '../src/lib/core/harness-kinds.ts'
import { mkdtempSync } from './tmp'

for (const kind of HARNESS_KINDS) {
  const tool = harnessNamed(kind)
  describe(tool.label, () => {
    test('a declaration that names it gets it, with a name and something to launch', () => {
      expect(harnessFor({ BOT_HARNESS: kind }).kind).toBe(kind)
      expect(tool.kind).toBe(kind)
      expect(tool.label).toBeTruthy()
      expect(tool.defaultCmd).toBeTruthy()
    })

    test('its model: what is set is read back, other flags stay, and "" is its own default again', () => {
      const cmd = `${tool.defaultCmd} --keep-me`
      const other = tool.model.with(cmd, 'some-model')
      expect(tool.model.of(other)).toBe('some-model')
      expect(other).toContain('--keep-me')
      expect(tool.model.of(tool.model.with(other, 'another-model'))).toBe('another-model')
      expect(tool.model.of(tool.model.with(other, ''))).toBeNull()
    })

    test('its effort, when its command sets it, is read back', () => {
      if (!tool.effort) return
      expect(tool.effort.of(tool.defaultCmd)).toMatchObject({ level: '' })
      if (tool.effort.with) expect(tool.effort.of(tool.effort.with(tool.defaultCmd, 'high'))).toMatchObject({ level: 'high' })
    })

    test('with nothing said yet, or a torn state file, it is not working and nothing throws', () => {
      if (!tool.status) return
      const dir = mkdtempSync('harness-door-')
      expect(tool.status(dir)).toEqual({ working: false })
      mkdirSync(dir, { recursive: true })
      for (const f of ['agy-state.json', 'grok-state.json', 'codex-state.json', 'sdk-status.json']) writeFileSync(join(dir, f), '{"stat')
      expect(tool.status(dir)).toEqual({ working: false })
    })

    test('a screen with no question on it is no question', () => {
      if (!tool.screen) return
      expect(tool.screen(null)).toBeNull()
      expect(tool.screen('All done.\n> ')).toBeNull()
    })

    test('a program that does not run in Claude Code never gets the Telegram token in its environment', () => {
      const env: Record<string, string> = { TELEGRAM_BOT_TOKEN: 'x', PATH: '/usr/bin' }
      tool.env(env, '/tmp/state')
      expect(env.PATH).toBe('/usr/bin')
      expect('TELEGRAM_BOT_TOKEN' in env).toBe(kind === 'claude-code')
    })
  })
}

test('no declaration is Claude Code, and so is a name nobody knows', () => {
  expect(harnessFor({}).kind).toBe('claude-code')
  expect(harnessFor({ BOT_HARNESS: 'no-such-program' }).kind).toBe('claude-code')
})

// Every program answers every question the code outside src/harness asks it (docs/design/harness-interface.md).
describe('every program answers every question', () => {
  for (const kind of HARNESS_KINDS) {
    const tool = harnessNamed(kind)
    const about = aboutOf(kind)!
    test(`${kind}: its facts are the light part's, and each is well formed`, () => {
      expect(about.kind).toBe(kind)
      for (const key of Object.keys(about) as (keyof typeof about)[]) expect(tool[key], key).toEqual(about[key])
      expect(about.bin === null || /^[\w.-]+$/.test(about.bin)).toBe(true)
      expect(about.modelFlags.length).toBeGreaterThan(0)
      for (const f of about.modelFlags) expect(f).toMatch(/^-/)
      expect(about.reads.skills).toContain('.agents/skills')
      expect(about.reads.claudeSkills).toBe(about.reads.skills.includes('.claude/skills'))
      expect(['channels', 'runner', 'hooks', 'none']).toContain(about.messages)
      expect(['claude-plan', 'api-key', 'own']).toContain(about.account)
      expect(about.sharesCmdWith === null || HARNESS_KINDS.includes(about.sharesCmdWith)).toBe(true)
      expect(about.page.name && about.page.title && about.page.asked && about.page.channelsFile).toBeTruthy()
      expect(['switch', 'key', 'by-hand']).toContain(about.page.joins)
      // A new agent's owner agrees to its own words.
      expect(!!about.page.consent).toBe(!!about.page.newAgent)
      // Reached by hooks: the page says how; launch flags of its own: the permissions page says so.
      expect(!!about.page.reach).toBe(about.messages === 'hooks')
      expect(about.ownPermissions === null).toBe(about.takesClaudeSettings)
    })

    test(`${kind}: its name in jobs leads back to a program, and a program with jobs of its own builds one`, () => {
      expect(jobNameOf(kind) as string).toBe(about.jobName ?? kind)
      if (about.jobName) expect(aboutOfJob(about.jobName)?.jobName).toBe(about.jobName)
      if (!tool.job) {
        expect(about.jobName === null || about.jobName === aboutOfJob('claude')?.jobName).toBe(true)
        return
      }
      const cmd = tool.job.command({ bin: '/bin/x', prompt: 'do the work', model: 'm-1', env: { PATH: '/usr/bin' }, home: { home: '/tmp/h', profile: '/tmp/p' } })
      expect(cmd.args[0]).toBe('/bin/x')
      expect(cmd.args.some(a => a.endsWith('do the work'))).toBe(true)
      expect(cmd.args).toContain('m-1')
      expect(cmd.env.PATH).toBe('/usr/bin')
      expect(typeof tool.job.copyEnv).toBe('object')
    })

    test(`${kind}: its models, where its model is set, and the effort it takes`, async () => {
      if (about.account !== 'own') expect((await tool.models!.list(false)).models.length).toBeGreaterThan(0)
      if (tool.model.setting) expect(about.page.modelList).toBe(false)
      if (tool.effort?.valid) {
        expect(tool.effort.valid(42)).toBe(false)
        expect(about.page.effort).toBe('choice')
      }
      expect(kindUnlessDefault(kind) as string | undefined).toBe(kind === DEFAULT_HARNESS.kind ? undefined : kind)
    })

    test(`${kind}: a folder it can be told to trust is not trusted in an empty home, and is after a grant`, async () => {
      expect(!!tool.folderTrust).toBe(!!about.trust)
      if (!tool.folderTrust) return
      const home = mkdtempSync('harness-door-trust-')
      const dir = join(home, 'agents', 'helperbot')
      const state = join(mkdtempSync('harness-door-state-'), 'state')
      mkdirSync(dir, { recursive: true })
      const reader = { userHome: home, read: (p: string) => { try { return readFileSync(p, 'utf8') } catch { return null } }, real: (p: string) => realpathSync(p), repoRoot: () => null }
      const before = tool.folderTrust.check(dir, about.page.name, reader)
      expect(before.key).toBe('trust')
      expect(before.level).toBe('warn')
      await tool.folderTrust.grant({ userHome: home, dir, stateDir: state, now: Date.now() })
      if (about.trust!.how === 'config') expect(tool.folderTrust.check(dir, about.page.name, reader).level).toBe('ok')
      else expect(hasTrustGrant(state, dir, kind)).toBe(true)
    })
  }
})
