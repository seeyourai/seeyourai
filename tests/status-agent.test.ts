import { describe, expect, test } from 'bun:test'
import { findAgent } from '../src/commands/status.ts'
import { claudeBinFromBotCmd } from '../src/lib/claude/claude-version.ts'

// `ps -ax -o pid=,etime=,comm=` as a bot's pane would show it.
const PS = [
  '  100 05:00:00 -zsh',
  '  101 00:04 /home/demo/.local/bin/claude',
  '  102 00:03 bun',
  '  900 01:00 /home/demo/.local/bin/claude',
].join('\n')

describe('agent process of a bot', () => {
  test('a Claude bot', () => {
    const bin = claudeBinFromBotCmd('claude --dangerously-skip-permissions')
    expect(findAgent(PS, new Set([100, 101, 102]), bin)).toEqual({ up: true, pid: 101, uptime: '00:04' })
  })

  test('a provider bot, whose BOT_CMD starts with KEY=value words', () => {
    const cmd = "CLAUDE_CODE_MAX_CONTEXT_TOKENS=40000 ANTHROPIC_MODEL='qwen 2b' claude --permission-mode default"
    const bin = claudeBinFromBotCmd(cmd)
    expect(bin).toBe('claude')
    expect(findAgent(PS, new Set([100, 101]), bin)).toEqual({ up: true, pid: 101, uptime: '00:04' })
  })

  test('a pinned binary behind env words', () => {
    expect(claudeBinFromBotCmd('A=1 /opt/pinned/claude --foo')).toBe('/opt/pinned/claude')
  })

  test('another bot\'s claude is not this bot\'s, and none in the tree is down', () => {
    expect(findAgent(PS, new Set([100, 102]), 'claude')).toEqual({ up: false })
  })
})
