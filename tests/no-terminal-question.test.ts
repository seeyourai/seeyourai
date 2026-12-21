// Agent launches deny Claude Code's terminal question (agent-settings/no-terminal-question.ts). Temp home; no agent is started.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveBotContext } from '../src/agents/config.ts'
import { noTerminalQuestionLaunchCmd } from '../src/agent-settings/no-terminal-question.ts'

let dir = ''
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'noask-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

async function launchOf(env: string): Promise<string> {
  const botsDir = join(dir, 'bots'), botDir = join(dir, 'brain', 'helperbot')
  await mkdir(botsDir, { recursive: true }); await mkdir(botDir, { recursive: true })
  const envPath = join(botsDir, 'helperbot.env')
  await writeFile(envPath, `BOT_NAME=helperbot\nBOT_DIR=${botDir}\n${env}`)
  const ctx = await resolveBotContext({ selfHarnessDir: dir, botEnvPath: envPath, botNameOverride: 'helperbot', seeyouraiHome: dir } as never)
  return ctx.botCmd
}

describe('an agent launch', () => {
  test('denies AskUserQuestion', async () => {
    expect(await launchOf('BOT_CMD=claude --permission-mode auto\n')).toContain('--disallowedTools AskUserQuestion')
  })
  test("keeps the owner's own --disallowedTools and --settings", async () => {
    const cmd = await launchOf("BOT_CMD=claude --disallowedTools Bash --settings '/tmp/own.json'\n")
    expect(cmd).toContain('--disallowedTools Bash')
    expect(cmd).toContain("--settings '/tmp/own.json'")
    expect(cmd).toContain('--disallowedTools AskUserQuestion')
  })
  test('does not add it twice', async () => {
    expect(noTerminalQuestionLaunchCmd('claude --disallowedTools Bash AskUserQuestion')).toBe('claude --disallowedTools Bash AskUserQuestion')
    expect(noTerminalQuestionLaunchCmd('claude --disallowed-tools=AskUserQuestion --model x')).toBe('claude --disallowed-tools=AskUserQuestion --model x')
    expect(noTerminalQuestionLaunchCmd('claude --disallowedTools Bash')).toBe('claude --disallowedTools Bash --disallowedTools AskUserQuestion')
  })
  test('another tool is left alone', async () => {
    expect(await launchOf('BOT_HARNESS=codex\n')).not.toContain('AskUserQuestion')
  })
})

describe('a clone', () => {
  test('a clone denies it too, and keeps the agent\'s own denied tools', async () => {
    const { instanceArgs } = await import('../src/workers/instance.ts')
    const base = { bin: 'claude', headerFile: '/demo/h.md', toolServer: { command: 'x', args: [] } } as never
    const a = instanceArgs({ ...(base as object), botCmd: 'claude --disallowedTools Bash' } as never)
    expect(a.join(' ')).toContain('--disallowedTools Bash --disallowedTools AskUserQuestion')
    expect(instanceArgs({ ...(base as object), botCmd: 'claude --disallowedTools AskUserQuestion' } as never).filter(x => x === 'AskUserQuestion')).toHaveLength(1)
  })
})
