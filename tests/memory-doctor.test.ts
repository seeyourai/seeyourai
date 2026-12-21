// The Claude auto-memory sync keys and `seeyourai doctor`'s memory inbox rows. Temp homes only, invented agents.

import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { memoryInboxChecks } from '../src/brain-care/inbox-doctor.ts'
import { agentSettingsFile, memoryInboxDir, memoryInboxSettings, syncMemoryInbox } from '../src/brain-care/inbox.ts'
import { billingSettings } from '../src/agent-settings/billing.ts'
import { globalConfigPath } from '../src/lib/core/global-config.ts'
import { escapeCwd } from '../src/lib/core/transcript.ts'
import { mkdtempSync } from './tmp'

let home: string
let claude: string
const SYNC_OFF = { syncClaudeAiSkills: false, syncClaudeAiPlugins: false }

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-mdoc-'))
  claude = join(home, 'claude-dir')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(claude)
})

const declare = (bot: string, ...lines: string[]) => {
  mkdirSync(join(home, bot), { recursive: true })
  writeFileSync(join(home, 'bots', `${bot}.env`), [`BOT_DIR=${join(home, bot)}`, 'GIT_SYNC=off', "BOT_CMD='claude'", ...lines, ''].join('\n'))
}
const stopSync = () => writeFileSync(globalConfigPath(home), 'DEFAULT_STOP_ACCOUNT_SYNC=on\n')
const launch = (bot: string) => syncMemoryInbox({ BOT_DIR: join(home, bot) }, 'claude', home, bot)
const rows = () => memoryInboxChecks({ seeyouraiHome: home, claudeDir: claude })
const rowOf = async (bot: string) => (await rows()).find(r => r.label.includes(`(${bot})`))!
const writeSettings = (bot: string, s: object) => writeFileSync(agentSettingsFile(home, bot), JSON.stringify(s))

describe('the sync keys', () => {
  test('by default no sync key is written: Claude Code syncs as it does today', () => {
    expect(memoryInboxSettings(home, 'helperbot')).toEqual({ autoMemoryDirectory: memoryInboxDir(home, 'helperbot'), autoDreamEnabled: false })
  })

  test('with the install setting on, both settings files carry both keys', () => {
    stopSync()
    expect(memoryInboxSettings(home, 'helperbot')).toMatchObject(SYNC_OFF)
    declare('helperbot')
    launch('helperbot')
    expect(JSON.parse(readFileSync(agentSettingsFile(home, 'helperbot'), 'utf8'))).toMatchObject(SYNC_OFF)
    expect(billingSettings({ BOT_BILL_TO: 'api-key' }, home, 'helperbot')).toMatchObject(SYNC_OFF)
  })

  test('the install setting is read as on only when it says on', () => {
    writeFileSync(globalConfigPath(home), 'DEFAULT_STOP_ACCOUNT_SYNC=off\n')
    expect(memoryInboxSettings(home, 'helperbot').syncClaudeAiSkills).toBeUndefined()
  })
})

describe('doctor rows', () => {
  test('a good agent passes, and says account sync is on by the install setting', async () => {
    declare('helperbot'); launch('helperbot')
    const r = await rowOf('helperbot')
    expect(r.state).toBe('ok')
    expect(r.detail).toContain('account skills/plugins sync is on (install setting)')
    expect(r.detail).toContain('0 synced skills and 0 synced plugins')
  })

  test('with sync off in the file it says so; a stale file under the install setting warns', async () => {
    stopSync(); declare('helperbot'); launch('helperbot')
    expect((await rowOf('helperbot')).detail).toContain('sync is off for this agent')
    writeSettings('helperbot', { autoMemoryDirectory: memoryInboxDir(home, 'helperbot'), autoDreamEnabled: false })
    expect((await rowOf('helperbot')).state).toBe('warn')
  })

  test('counts synced skills and plugins, never their content', async () => {
    declare('helperbot'); launch('helperbot')
    mkdirSync(join(claude, 'skills', 'synced', 'demo-skill'), { recursive: true })
    writeFileSync(join(claude, 'skills', 'synced', 'demo-skill', 'SKILL.md'), 'SECRET-BODY')
    mkdirSync(join(claude, 'plugins', 'synced', 'a'), { recursive: true })
    mkdirSync(join(claude, 'plugins', 'synced', 'b'), { recursive: true })
    const r = await rowOf('helperbot')
    expect(r.detail).toContain('1 synced skill and 2 synced plugins')
    expect(r.detail).not.toContain('SECRET')
  })

  test('fails when the inbox is missing, relative, someone else\'s, or consolidation is on', async () => {
    declare('helperbot')
    launch('helperbot')
    for (const bad of [{ autoDreamEnabled: false }, { autoMemoryDirectory: 'rel/inbox', autoDreamEnabled: false }, { autoMemoryDirectory: join(home, 'elsewhere'), autoDreamEnabled: false }, { autoMemoryDirectory: memoryInboxDir(home, 'helperbot') }]) {
      writeSettings('helperbot', bad)
      expect((await rowOf('helperbot')).state).toBe('fail')
    }
  })

  test('an unwritten settings file warns; an agent with its own --settings or a provider is not checked as broken', async () => {
    declare('helperbot')
    expect((await rowOf('helperbot')).state).toBe('warn')
    declare('ownbot', "BOT_CMD='claude --settings /demo/own.json'")
    expect((await rowOf('ownbot')).detail).toContain('its own --settings')
    declare('localbot', 'BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=qwen3:8b')
    expect((await rows()).some(r => r.label.includes('(localbot)'))).toBe(false)
  })

  test('two agents on one inbox both fail', async () => {
    declare('helperbot'); declare('otherbot'); launch('helperbot'); launch('otherbot')
    expect((await rows()).map(r => r.state)).toEqual(['ok', 'ok'])
    writeSettings('otherbot', { autoMemoryDirectory: memoryInboxDir(home, 'helperbot'), autoDreamEnabled: false })
    const [a, b] = await rows()
    expect([a!.state, b!.state]).toEqual(['fail', 'fail'])
    expect(a!.detail).toContain('shares its inbox with otherbot')
  })

  test('warns with a count when the old shared auto-memory folder still has notes', async () => {
    declare('helperbot'); launch('helperbot')
    const old = join(claude, 'projects', escapeCwd(join(home, 'helperbot')), 'memory')
    mkdirSync(old, { recursive: true })
    writeFileSync(join(old, 'MEMORY.md'), '- index')
    writeFileSync(join(old, 'one.md'), 'PRIVATE-NOTE')
    const r = await rowOf('helperbot')
    expect(r.state).toBe('warn')
    expect(r.detail).toContain('1 note in the old shared auto-memory folder')
    expect(r.detail).toContain(`ls ${old}`)
    expect(r.detail).not.toContain('PRIVATE-NOTE')
  })
})
