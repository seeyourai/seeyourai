// The minute tick with schedules by channel: it queues, hands over through the real
// screen check, and never waits for a bot. A fake session draws an idle input box.

import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tickOne } from '../src/commands/tick.ts'
import { execCapture } from '../src/lib/system/proc.ts'
import { readRuns, schedulerDir } from '../src/lib/bot/schedule-runs.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { killTestServer, untilWritten, writeDownLines } from './tmux-sandbox.ts'
import { mkdtempSync } from './tmp'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, afterEach } = needs('tmux')

const ROOT = join(import.meta.dir, '..')
afterEach(() => killTestServer(process.env.TMUX_TMPDIR))

test('due → queued → delivered to the real channel server of that session, without waiting', async () => {
  const home = mkdtempSync(join(tmpdir(), 'syai-schedtick-'))
  const ctx = makeTestCtx('pip', {
    seeyouraiHome: home,
    botDir: join(home, 'pip'),
    schedulesDir: join(home, 'pip', 'schedules'),
    stateDir: join(home, 'pip', '.watchdog'),
    harnessDir: ROOT,
    botCmd: 'claude --dangerously-load-development-channels server:scheduler',
    botEnvPath: join(home, 'bots', 'pip.env'),
    raw: { SCHEDULE_DELIVERY: 'channel', IDLE_CLEAR_MINUTES: '1' },
  })
  mkdirSync(ctx.schedulesDir, { recursive: true })
  writeFileSync(join(ctx.schedulesDir, 'brief.md'), '---\ncron: "* * * * *"\n---\nGo.')
  // A box with the footer below it, then the server as a child, as Claude Code has it.
  const server = join(home, 'session.sh')
  const said = join(home, 'said')
  const rule = '─'.repeat(60)
  writeFileSync(
    server,
    // What the server says, on stdout and stderr, is written down line by line, each one signalled.
    `printf '%s\\n' 'hello' '${rule}' '❯ ' '${rule}' '  bypass permissions on'\n(echo '{"jsonrpc":"2.0","method":"notifications/initialized"}'; sleep 300) | CHANNEL_READY_SETTLE_MS=1 CHANNEL_SWEEP_MS=200 BOT_NAME=pip SEEYOURAI_AGENT_SESSION=pip SEEYOURAI_HOME='${home}' bun '${join(ROOT, 'channels/scheduler/server.ts')}' 2>&1 | ${writeDownLines(said, 'said')}\n`,
  )
  const logs: string[] = []
  const deps = { autosync: async () => {}, log: async (m: string) => void logs.push(m) }
  const dir = schedulerDir(home, 'pip')
  const run = () => readRuns(dir).at(-1)!

  // Not running: held, not dropped.
  await tickOne(ctx, deps)
  expect(run()).toMatchObject({ state: 'queued', note: 'it is not running' })

  await execCapture(['tmux', 'new-session', '-d', '-x', '100', '-y', '30', '-s', 'pip', `sh '${server}'`])
  await untilWritten(said, 'said', text => text.includes(']: up\n')) // present, and watching
  const t = Date.now()
  await tickOne(ctx, deps)
  expect(Date.now() - t).toBeLessThan(5000)
  expect(run()).toMatchObject({ state: 'delivered', way: 'channel', attempts: 1 })
  expect(readRuns(dir)).toHaveLength(1) // the fire of this minute found it waiting
  expect(logs).toContainEqual(expect.stringContaining('skipped: the last one was still pending'))
  await untilWritten(said, 'said', text => text.includes('notifications/claude/channel')) // claimed, then sent
  expect(readdirSync(join(dir, 'seen'))).toEqual([`${run().id}-1.json`])

  // Another tick: nothing typed, no second copy, no /clear.
  await tickOne(ctx, deps)
  const { stdout } = await execCapture(['tmux', 'capture-pane', '-p', '-t', 'pip'])
  expect(stdout).not.toContain('scheduled-tick')
  expect(stdout).not.toContain('/clear')
  expect(readdirSync(join(dir, 'inbox'))).toEqual([])
}, 30_000)
