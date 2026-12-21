// CONTEXT_WINDOW_TOKENS -> `--autocompact <tokens>` at launch, and the Settings hint. Temp home; no agent is started.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configSet } from '../src/agents/declaration.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { bigWindowHint, contextWindowLaunchCmd, parseContextWindow } from '../src/agent-settings/context-window.ts'
const noAsk = (c: string): string => c.replace(' --disallowedTools AskUserQuestion', '') // the launch's own deny (agent-settings/no-terminal-question.ts), tested in no-terminal-question.test.ts

let dir = ''
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'ctxwin-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

async function launchOf(env: string): Promise<string> {
  const botsDir = join(dir, 'bots'), botDir = join(dir, 'brain', 'helperbot')
  await mkdir(botsDir, { recursive: true }); await mkdir(botDir, { recursive: true })
  const envPath = join(botsDir, 'helperbot.env')
  await writeFile(envPath, `BOT_NAME=helperbot\nBOT_DIR=${botDir}\n${env}`)
  const ctx = await resolveBotContext({ selfHarnessDir: dir, botEnvPath: envPath, botNameOverride: 'helperbot', seeyouraiHome: dir } as never)
  return noAsk(ctx.botCmd).replace(/ --settings '[^']*claude-settings\.json'/, '') // the generated settings file (brain-care/inbox.ts) is not what this tests
}

describe('the launch command', () => {
  test('carries --autocompact only when the window is set', async () => {
    expect(await launchOf('BOT_CMD=claude --permission-mode auto\n')).not.toContain('--autocompact')
    expect(await launchOf('BOT_CMD=claude --permission-mode auto\nCONTEXT_WINDOW_TOKENS=500000\n')).toBe('claude --permission-mode auto --autocompact 500000')
  })
  test('a hand-written --autocompact in BOT_CMD wins; an unusable value adds nothing', () => {
    expect(contextWindowLaunchCmd('claude --autocompact 300000', { CONTEXT_WINDOW_TOKENS: '500000' })).toBe('claude --autocompact 300000')
    expect(contextWindowLaunchCmd('claude', { CONTEXT_WINDOW_TOKENS: '50' })).toBe('claude')
    expect(contextWindowLaunchCmd('claude', {})).toBe('claude')
  })
  test('another tool ignores it', async () => {
    const cmd = await launchOf('BOT_HARNESS=codex\nCONTEXT_WINDOW_TOKENS=500000\n')
    expect(cmd).not.toContain('--autocompact')
  })
})

describe('the range', () => {
  test('100000 to 1000000 is allowed, unset is none', () => {
    expect(parseContextWindow('100000')).toBe(100_000)
    expect(parseContextWindow('1000000')).toBe(1_000_000)
    expect(parseContextWindow('')).toBeNull()
  })
  test('outside it, or not a number, is refused and nothing is written', async () => {
    for (const bad of ['99999', '1000001', 'big', '5e5', '-1']) expect(() => parseContextWindow(bad)).toThrow(/100000 to 1000000/)
    const botsDir = join(dir, 'bots'); await mkdir(botsDir, { recursive: true })
    await writeFile(join(botsDir, 'helperbot.env'), 'BOT_NAME=helperbot\n')
    await expect(configSet(botsDir, 'helperbot', 'CONTEXT_WINDOW_TOKENS', '2000000')).rejects.toThrow()
    expect(await readFile(join(botsDir, 'helperbot.env'), 'utf8')).toBe('BOT_NAME=helperbot\n')
    await configSet(botsDir, 'helperbot', 'CONTEXT_WINDOW_TOKENS', '500000')
    expect(await readFile(join(botsDir, 'helperbot.env'), 'utf8')).toContain('CONTEXT_WINDOW_TOKENS=500000')
  })
})

describe('the Settings hint', () => {
  test('appears at 400k and over with Clear when idle past 45 min', () => {
    expect(bigWindowHint(500_000, 120)).toContain('45 min')
    expect(bigWindowHint(400_000, 60)).not.toBeNull()
  })
  test('not for a small window, no window, off, or already 45 or less', () => {
    expect(bigWindowHint(300_000, 120)).toBeNull()
    expect(bigWindowHint(null, 120)).toBeNull()
    expect(bigWindowHint(500_000, 0)).toBeNull()
    expect(bigWindowHint(500_000, 45)).toBeNull()
    expect(bigWindowHint(500_000, 30)).toBeNull()
  })
  test('an existing agent (no key) is unchanged: no flag, no hint', async () => {
    expect(await launchOf('BOT_CMD=claude\nIDLE_CLEAR_MINUTES=30\n')).toBe('claude')
  })
})
