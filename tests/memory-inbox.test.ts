// Claude Code's auto memory goes to a private inbox folder in the agent's data folder
// (brain-care/inbox.ts). Temp home only; nothing is launched.

import { beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveBotContext } from '../src/agents/config.ts'
import { billingSettingsFile, syncBillingFiles } from '../src/agent-settings/billing.ts'
import { agentSettingsFile, memoryInboxDir, syncMemoryInbox } from '../src/brain-care/inbox.ts'
import { mkdtempSync } from './tmp'
const noAsk = (c: string): string => c.replace(' --disallowedTools AskUserQuestion', '') // the launch's own deny (agent-settings/no-terminal-question.ts), tested in no-terminal-question.test.ts

const BOT = 'helperbot'
let home: string
let botsDir: string
let botDir: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-inbox-'))
  botsDir = join(home, 'bots')
  botDir = join(home, BOT)
  mkdirSync(botsDir, { recursive: true })
  mkdirSync(botDir)
})

const envFile = () => join(botsDir, `${BOT}.env`)
const declare = (...lines: string[]) => writeFileSync(envFile(), [`BOT_DIR=${botDir}`, 'GIT_SYNC=off', ...lines, ''].join('\n'))
const resolve = () => resolveBotContext({ selfHarnessDir: '/opt/harness', botEnvPath: envFile(), botNameOverride: BOT, env: { PATH: '/usr/bin:/bin', HOME: home, SEEYOURAI_HOME: home } })
const mode = (f: string) => statSync(f).mode & 0o777

describe('the inbox settings', () => {
  test('the inbox is an absolute path in the data folder, outside the brain', () => {
    expect(memoryInboxDir(home, BOT)).toBe(join(home, 'data', BOT, 'claude-memory-inbox'))
    expect(memoryInboxDir(home, BOT).startsWith(botDir)).toBe(false)
  })

  test('an agent on its plan launches with the generated settings, and the launch makes the folder and file', async () => {
    declare("BOT_CMD='claude --permission-mode auto'")
    const ctx = await resolve()
    expect(noAsk(ctx.botCmd)).toBe(`claude --permission-mode auto --settings '${agentSettingsFile(home, BOT)}'`)
    expect(existsSync(memoryInboxDir(home, BOT))).toBe(false)
    syncMemoryInbox(ctx.raw, ctx.botCmd, home, BOT)
    const s = JSON.parse(readFileSync(agentSettingsFile(home, BOT), 'utf8'))
    expect(s.autoMemoryDirectory).toBe(memoryInboxDir(home, BOT))
    expect(s.autoDreamEnabled).toBe(false)
    expect(s.autoMemoryEnabled).toBeUndefined()
    expect([mode(memoryInboxDir(home, BOT)), mode(agentSettingsFile(home, BOT))]).toEqual([0o700, 0o600])
    // A second launch changes nothing.
    syncMemoryInbox(ctx.raw, ctx.botCmd, home, BOT)
    expect(JSON.parse(readFileSync(agentSettingsFile(home, BOT), 'utf8'))).toEqual(s)
  })

  test('an agent billed to a key has the same keys in its billing settings, and no second --settings', async () => {
    declare("BOT_CMD='claude'", 'BOT_BILL_TO=api-key', 'BOT_ANTHROPIC_API_KEY=sk-ant-test-0000')
    const ctx = await resolve()
    expect(ctx.botCmd.match(/--settings/g)).toHaveLength(1)
    expect(ctx.botCmd).toContain(billingSettingsFile(home, BOT))
    syncBillingFiles(ctx.raw, home, BOT)
    syncMemoryInbox(ctx.raw, ctx.botCmd, home, BOT)
    const s = JSON.parse(readFileSync(billingSettingsFile(home, BOT), 'utf8'))
    expect(s.autoMemoryDirectory).toBe(memoryInboxDir(home, BOT))
    expect(s.autoDreamEnabled).toBe(false)
    expect(existsSync(memoryInboxDir(home, BOT))).toBe(true)
    expect(existsSync(agentSettingsFile(home, BOT))).toBe(false)
  })

  test('an agent with its own --settings keeps it: nothing added, no folder', async () => {
    declare("BOT_CMD='claude --settings /demo/own.json'")
    const ctx = await resolve()
    expect(noAsk(ctx.botCmd)).toBe('claude --settings /demo/own.json')
    syncMemoryInbox(ctx.raw, ctx.botCmd, home, BOT)
    expect(existsSync(memoryInboxDir(home, BOT))).toBe(false)
  })

  test('a locked-down agent and a local-model agent are left alone', async () => {
    declare("BOT_CMD='claude --restricted'")
    expect(noAsk((await resolve()).botCmd)).toBe('claude --restricted')
    declare("BOT_CMD='claude'", 'BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=qwen3:8b')
    expect((await resolve()).botCmd).not.toContain(agentSettingsFile(home, BOT))
  })

  test('two agents in one brain get two different inboxes, each in its own settings file', async () => {
    const other = 'otherbot'
    declare("BOT_CMD='claude'")
    writeFileSync(join(botsDir, `${other}.env`), [`BOT_DIR=${botDir}`, 'GIT_SYNC=off', "BOT_CMD='claude'", ''].join('\n'))
    const a = await resolve()
    const b = await resolveBotContext({ selfHarnessDir: '/opt/harness', botEnvPath: join(botsDir, `${other}.env`), botNameOverride: other, env: { PATH: '/usr/bin:/bin', HOME: home, SEEYOURAI_HOME: home } })
    syncMemoryInbox(a.raw, a.botCmd, home, BOT)
    syncMemoryInbox(b.raw, b.botCmd, home, other)
    const da = JSON.parse(readFileSync(agentSettingsFile(home, BOT), 'utf8')).autoMemoryDirectory
    const db = JSON.parse(readFileSync(agentSettingsFile(home, other), 'utf8')).autoMemoryDirectory
    expect(da).not.toBe(db)
    expect(da).toBe(memoryInboxDir(home, BOT))
    expect(db).toBe(memoryInboxDir(home, other))
    expect(a.botCmd).not.toBe(b.botCmd)
  })
})
