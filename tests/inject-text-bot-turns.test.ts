// Inject delivery to a bot that answers by its final text: turns that end oddly, or
// are never told to end (the sandbox: inject-sandbox.ts).
import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { suggestProviderCmd } from '../src/commands/bot-provider.ts'
import { openTurn, readDropped, readOpenTurn } from '../src/lib/claude/turn.ts'
import { dropTurn } from '../src/commands/inject.ts'
import { useInjectSandbox, ROOT, home, f, read, until, declare, TEXT, turns, outs, answers, at, upText, submitted } from './inject-sandbox.ts'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe } = needs('listen', 'tmux')

useInjectSandbox()

describe('a bot that answers by its final text', () => {
  test('an interrupted turn does not hold up the next message, and its thread is told', async () => {
    writeFileSync(f('turn'), 'interrupt')
    await upText({ BOT_TURN_STILL_MS: '1000' })
    at('1', 'a1', 1)
    await until(() => read(f('transcript.jsonl')).includes('interrupted'), 'the interruption')
    at('2', 'a2', 2, 'other')
    await until(() => answers('other').length === 1, 'the next answer', 30000)
    expect([answers(), answers('other')]).toEqual([['told a1'], ['answer to a2']])
    expect(turns()).toEqual([['a1'], ['a2']])
  }, 60000)

  test('a turn without hook that keeps its screen moving is not taken for over', async () => {
    writeFileSync(f('turn-ms'), '6000 50') // the second one need not be long
    await upText({ BOT_TURN_STILL_MS: '1000', BOT_INJECT_STUCK_MS: '1000' })
    at('1', 'a1', 1)
    await until(() => turns().length === 1, 'the first turn')
    at('2', 'a2', 2)
    // The whole 6s of the first turn, the second message is not typed: not before its answer is in
    // the transcript (and the harness learns that only from a screen that stays still for 1s).
    await until(() => read(f('transcript.jsonl')).includes('answer to a1'), 'the end of the first turn', 30000)
    expect(submitted().filter(p => p.includes('id="a2"'))).toEqual([])
    expect(turns()).toEqual([['a1']])
    await until(() => answers().length === 2, 'both answers', 30000)
    expect(outs().some(r => r.undelivered)).toBe(false) // waiting its turn is nothing to report
    expect(turns()).toEqual([['a1'], ['a2']])
  }, 60000)

  test('an API error or an empty answer is told, and the next message goes in at once', async () => {
    writeFileSync(f('turn'), 'fail')
    await upText({}, `${home}/claude --disallowedTools mcp__web__reply,mcp__web__react`)
    at('1', 'a1', 1)
    await until(() => answers().length === 1, 'the notice', 30000)
    at('2', 'a2', 2)
    await until(() => answers().length === 2, 'the answer', 30000)
    writeFileSync(f('turn'), 'empty')
    at('3', 'a3', 3)
    await until(() => answers().length === 3, 'the other notice', 30000)
    expect(answers()).toEqual(['told a1', 'answer to a2', 'told a3'])
    expect(turns()).toEqual([['a1'], ['a2'], ['a3']])
  }, 60000)

  test('thinking can be turned off in BOT_CMD, as docs/OLLAMA.md has it', async () => {
    const said = /^BOT_CMD='(CLAUDE_CODE_EXTRA_BODY=\S+) claude/m.exec(read(join(ROOT, 'docs/OLLAMA.md')))![1]!
    const cmd = `${said} ${home}/claude --strict-mcp-config --mcp-config .mcp.json --allowedTools mcp__web__reply,mcp__web__react`
    await upText({}, cmd)
    expect(JSON.parse(JSON.parse(read(f('started.json'))).env.CLAUDE_CODE_EXTRA_BODY)).toEqual({ thinking: { type: 'disabled' } })
    expect(suggestProviderCmd(cmd, false)).toBe(cmd) // and the page leaves it alone
  }, 30000)

  test('a turn the session died in is told at the next launch', async () => {
    declare(TEXT())
    at('1', 'a1', 1)
    const dir = join(home, 'providers/pip')
    openTurn(dir, { web: { id: 'a1', thread: 'main' } })
    await dropTurn(dir)
    await dropTurn(dir)
    expect([answers(), readOpenTurn(dir), readDropped(dir)]).toEqual([['told a1'], null, { web: [{ id: 'a1', thread: 'main' }] }])
    expect(read(join(ROOT, 'src/commands/watchdog.ts'))).toMatch(/await dropTurn\([^\n]*\n\s*noteRunning\(ctx\b/)
  })

  test('starts even if those threads cannot be told', async () => {
    at('1', 'a1', 1)
    const dir = join(home, 'providers/pip')
    openTurn(dir, { web: { id: 'a1', thread: 'main' } })
    mkdirSync(join(home, 'channels/pip/web/.reply-fallback.lock')) // held
    await upText({ BOT_REPLY_LOCK_WAIT_MS: '250' }) // the launch gives up on it sooner
    expect(read(join(home, 'bot/.watchdog/harness.log'))).toContain('could not tell the threads what the last session was on')
    expect([answers(), readDropped(dir)?.web]).toEqual([[], [{ id: 'a1', thread: 'main' }]])
  }, 40000)
})
