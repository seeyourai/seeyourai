// Which launch command an agent gets when BOT_HARNESS names another tool than Claude Code.
// Pure: no agent is started and no home is read.
import { describe, expect, test } from 'bun:test'
import { renderBotEnvScaffold } from '../src/agents/declaration.ts'
import { applyHarnessToEnv } from '../src/agent-settings/runs-on.ts'
import { parseEnvFile } from '../src/lib/core/env-file.ts'
import { ANTIGRAVITY, CLAUDE_CODE, CODEX, harnessOf, isStockClaudeCmd, launchCmdOf } from '../src/harness/which.ts'

const launch = (env: Record<string, string>) => launchCmdOf(env, harnessOf(env).harness)

describe('launchCmdOf', () => {
  test('a stock Claude BOT_CMD with BOT_HARNESS=antigravity launches Antigravity', () => {
    const stock = parseEnvFile(renderBotEnvScaffold('helperbot', { channels: ['mail', 'web'] })).BOT_CMD!
    expect(isStockClaudeCmd(stock)).toBe(true)
    expect(launch({ BOT_HARNESS: 'antigravity', BOT_CMD: stock })).toEqual({ cmd: ANTIGRAVITY.defaultCmd })
    expect(launch({ BOT_HARNESS: 'codex', BOT_CMD: 'claude' })).toEqual({ cmd: CODEX.defaultCmd })
    expect(launch({ BOT_HARNESS: 'antigravity', BOT_CMD: 'claude --permission-mode auto --no-chrome --channels server:mail' }).cmd).toBe(ANTIGRAVITY.defaultCmd)
  })

  test('a hand-edited Claude BOT_CMD is kept, with a warning', () => {
    const edited = 'claude --model opus --permission-mode auto'
    const r = launch({ BOT_HARNESS: 'antigravity', BOT_CMD: edited })
    expect(r.cmd).toBe(edited)
    expect(r.warning).toContain('BOT_HARNESS=antigravity')
    expect(r.warning).toContain('edited by hand')
  })

  test('nothing changes for Claude Code, another tool\'s own command, or no BOT_CMD', () => {
    expect(launch({ BOT_CMD: 'claude --permission-mode auto' })).toEqual({ cmd: 'claude --permission-mode auto' })
    expect(launch({ BOT_HARNESS: 'antigravity', BOT_CMD: 'agy --model demo' })).toEqual({ cmd: 'agy --model demo' })
    expect(launch({ BOT_HARNESS: 'antigravity' })).toEqual({ cmd: ANTIGRAVITY.defaultCmd })
    expect(launch({})).toEqual({ cmd: CLAUDE_CODE.defaultCmd })
    expect(launch({ BOT_HARNESS: 'claude-agent-sdk', BOT_CMD: 'claude --permission-mode auto' }).warning).toBeUndefined()
  })

  test('what agent new writes for a harness has no Claude line and launches its own tool', () => {
    const env = applyHarnessToEnv(renderBotEnvScaffold('helperbot', { channels: ['mail', 'web'] }), 'antigravity', { remember: false }).text
    const raw = parseEnvFile(env)
    expect(raw).toMatchObject({ BOT_HARNESS: 'antigravity', BOT_CMD: ANTIGRAVITY.defaultCmd })
    expect(launch(raw)).toEqual({ cmd: ANTIGRAVITY.defaultCmd })
  })
})
