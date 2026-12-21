// CLAUDEAI_CONNECTORS=off -> ENABLE_CLAUDEAI_MCP_SERVERS=false in the agent's launch env. Temp home; no agent is started.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configSet } from '../src/agents/declaration.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { applyConnectorsEnv, connectorsOff, parseClaudeaiConnectors } from '../src/agent-settings/claudeai-connectors.ts'

let dir = ''
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'connectors-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

async function envOf(env: string): Promise<Record<string, string>> {
  const botsDir = join(dir, 'bots'), botDir = join(dir, 'brain', 'helperbot')
  await mkdir(botsDir, { recursive: true }); await mkdir(botDir, { recursive: true })
  const envPath = join(botsDir, 'helperbot.env')
  await writeFile(envPath, `BOT_NAME=helperbot\nBOT_DIR=${botDir}\nBOT_CMD=claude\n${env}`)
  const ctx = await resolveBotContext({ selfHarnessDir: dir, botEnvPath: envPath, botNameOverride: 'helperbot', seeyouraiHome: dir } as never)
  return ctx.childEnv
}

describe('launch env', () => {
  test('unset or on changes nothing; off sets the Claude Code switch', async () => {
    const saved = process.env.ENABLE_CLAUDEAI_MCP_SERVERS
    delete process.env.ENABLE_CLAUDEAI_MCP_SERVERS
    try {
      expect((await envOf('')).ENABLE_CLAUDEAI_MCP_SERVERS).toBeUndefined()
      expect((await envOf('CLAUDEAI_CONNECTORS=on\n')).ENABLE_CLAUDEAI_MCP_SERVERS).toBeUndefined()
      expect((await envOf('CLAUDEAI_CONNECTORS=off\n')).ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false')
    } finally { if (saved !== undefined) process.env.ENABLE_CLAUDEAI_MCP_SERVERS = saved }
  })
  test('another tool ignores it', async () => {
    expect((await envOf('BOT_HARNESS=codex\nCLAUDEAI_CONNECTORS=off\n')).ENABLE_CLAUDEAI_MCP_SERVERS).toBeUndefined()
  })
})

describe('the value', () => {
  test('parse and apply', () => {
    expect(parseClaudeaiConnectors(' Off ')).toBe('off')
    expect(parseClaudeaiConnectors('')).toBeNull()
    expect(() => parseClaudeaiConnectors('maybe')).toThrow('on or off')
    expect(connectorsOff({ CLAUDEAI_CONNECTORS: 'maybe' })).toBe(false)
    const env: Record<string, string> = {}
    applyConnectorsEnv(env, { CLAUDEAI_CONNECTORS: 'off' })
    expect(env).toEqual({ ENABLE_CLAUDEAI_MCP_SERVERS: 'false' })
  })
  test('configSet refuses a bad value and writes nothing', async () => {
    const botsDir = join(dir, 'bots'); await mkdir(botsDir, { recursive: true })
    await writeFile(join(botsDir, 'helperbot.env'), 'BOT_NAME=helperbot\n')
    await expect(configSet(botsDir, 'helperbot', 'CLAUDEAI_CONNECTORS', 'maybe')).rejects.toThrow('on or off')
    await configSet(botsDir, 'helperbot', 'CLAUDEAI_CONNECTORS', 'off')
  })
})
