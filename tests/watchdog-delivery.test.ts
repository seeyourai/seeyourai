// The watchdog finds out whether channels work for a launch and, with BOT_DELIVERY=auto, falls
// back to typed delivery once when they are off (src/channels/delivery-record.ts). Claude is the fake
// of fixtures/fake-claude-bot.ts, writing its MCP log under this test's own cache folder.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveBotContext, type BotContext } from '../src/agents/config.ts'
import { runWatchdogOnce, tellCrashLoop, type WatchdogOnceOpts } from '../src/session/watchdog.ts'
import { deliveryRecordPath, readDeliveryRecord } from '../src/channels/delivery-record.ts'
import { typeWithCare } from '../src/screen/session-notes.ts'
import { killTestServer } from './tmux-sandbox.ts'
import { SAFETY_MS } from './wait.ts'
import { mkdtempSync } from './tmp'

let home: string
let botDir: string
let cache: string
const savedTmux = process.env.TMUX_TMPDIR

beforeAll(() => {
  process.env.TMUX_TMPDIR = mkdtempSync('/tmp/bhd-')
})
afterAll(async () => {
  await killTestServer(process.env.TMUX_TMPDIR)
  rmSync(process.env.TMUX_TMPDIR!, { recursive: true, force: true })
  process.env.TMUX_TMPDIR = savedTmux
})
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-delivery-'))
  botDir = join(home, 'bot')
  cache = join(home, 'cache')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(botDir)
  writeFileSync(join(botDir, 'fake-mode'), 'quiet')
  const fake = join(home, 'claude')
  writeFileSync(fake, `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dir, 'fixtures', 'fake-claude-bot.ts')}' "$@"\n`, { mode: 0o755 })
})
afterEach(() => {
  rmSync(home, { recursive: true, force: true })
  exit = null
})

async function resolve(lines: string[] = []): Promise<BotContext> {
  const botEnvPath = join(home, 'bots', 'pip.env')
  const cmd = `${join(home, 'claude')} --dangerously-load-development-channels server:web server:mail`
  writeFileSync(botEnvPath, [`BOT_DIR=${botDir}`, 'GIT_SYNC=off', `BOT_CMD='${cmd}'`, ...lines, ''].join('\n'))
  return resolveBotContext({ selfHarnessDir: '/opt/harness', botEnvPath, botNameOverride: 'pip', env: { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: home, FAKE_CLAUDE_CACHE: cache } })
}

/** When the fake claude exits by itself: at once, once the watchdog has logged what its check found, or never (it runs on until it is stopped). */
type Exit = 'at once' | 'after the check' | null
let exit: Exit = null

/** What the fake claude says about channels, and when it exits by itself. */
function claudeWill(channels: string | null, exits: Exit = null) {
  rmSync(join(botDir, 'fake-channels'), { force: true })
  if (channels) writeFileSync(join(botDir, 'fake-channels'), channels)
  exit = exits
}

async function launch(ctx: BotContext, version = '2.1.335', extra: WatchdogOnceOpts = {}) {
  const logged: string[] = []
  const told: string[] = []
  let switched = false
  // Every check logs one `delivery: ` line with what it found; only what this launch writes counts.
  rmSync(join(botDir, 'fake-exit-on'), { force: true })
  const from = existsSync(ctx.logFile) ? statSync(ctx.logFile).size : 0
  if (exit) writeFileSync(join(botDir, 'fake-exit-on'), [ctx.logFile, from, exit === 'at once' ? '' : 'delivery: '].join('\n'))
  const code = await runWatchdogOnce(ctx, async m => void logged.push(m), 0, {
    staggerMs: 0,
    // The check ends as soon as the MCP log has its word: its wait is only a safety net.
    delivery: { cacheRoot: cache, claudeVersion: async () => version, waitMs: SAFETY_MS, pollMs: 50 },
    onSwitched: () => (switched = true),
    tell: async t => void told.push(t),
    ...extra,
  })
  if (!existsSync(join(botDir, 'fake-env.json'))) throw new Error(`claude never started (exit ${code}): ${logged.join(' | ')}`)
  const env = JSON.parse(readFileSync(join(botDir, 'fake-env.json'), 'utf8')) as Record<string, string>
  rmSync(join(botDir, 'fake-env.json'))
  const file = existsSync(ctx.logFile) ? readFileSync(ctx.logFile, 'utf8') : ''
  return { code, logged, told, switched, env, file }
}

const typedMarker = () => join(home, 'providers', 'pip', 'typed')

describe('BOT_DELIVERY=auto', () => {
  test('channels off by org policy: recorded, relaunched once typed, and typed while it stands', async () => {
    const ctx = await resolve()
    // That launch's channel servers read on into the void: the web channel, and a mail.
    const web = join(home, 'channels', 'pip', 'web')
    mkdirSync(web, { recursive: true })
    writeFileSync(join(web, '.server-state.json'), '{"processed":{"main":3}}')
    const inbox = join(home, 'mail', 'pip', 'inbox')
    mkdirSync(inbox, { recursive: true })
    writeFileSync(join(inbox, '1764770000000-m1.json'), JSON.stringify({ id: 'm1', ts: '2026-12-03T14:00:00.000Z', from: 'peer', body: 'hi' }))
    writeFileSync(join(botDir, 'fake-drain'), '')
    claudeWill('policy')

    const first = await launch(ctx)
    expect(first.env.BOT_CHANNEL_DELIVERY).toBeUndefined()
    expect(first.switched).toBe(true)
    expect(readDeliveryRecord(ctx.stateDir)).toMatchObject({ outcome: 'unavailable', kind: 'policy', server: 'web', claudeVersion: '2.1.335', reason: 'channels not enabled by org policy (set channelsEnabled: true in managed settings)' })
    expect(first.file).toContain('delivery: channels unavailable (policy)')
    expect(first.told).toEqual(['⚠️ pip: channels off for your organization (set channelsEnabled: true in managed settings). Switched to typed delivery: messages are typed into its session. See: seeyourai agent status pip'])
    // What it pushed into the void is back, to be typed.
    expect(readFileSync(join(web, '.server-state.json'), 'utf8')).toBe('{"processed":{"main":3}}')
    expect(readdirSync(inbox)).toEqual([`${Date.parse('2026-12-03T14:00:00.000Z')}-m1.json`])
    expect(first.file).toContain('delivery: web messages and 1 mail pushed during that launch will be delivered again')

    rmSync(join(botDir, 'fake-drain'))
    claudeWill('policy', 'at once') // typed: nothing is checked
    const second = await launch(ctx)
    expect(second.env).toMatchObject({ BOT_CHANNEL_DELIVERY: 'inject', BOT_TMUX_SESSION: ctx.tmuxSession, BOT_INJECT_CMD: '/opt/harness/bin/seeyourai' })
    expect(second.switched).toBe(false)
    expect(second.told).toEqual([])
    expect(existsSync(typedMarker())).toBe(true)
    // The tick types schedules into it with care, as for a provider bot.
    expect(typeWithCare(ctx)).toBe(true)
    expect(second.logged.some(l => l.startsWith('delivery: typed (channels were found off'))).toBe(true)

    // A new Claude Code: channels are tried again.
    claudeWill('registered', 'after the check')
    const third = await launch(ctx, '2.1.336')
    expect(third.logged).toContain('delivery: trying channels again: Claude Code is now 2.1.336 (was 2.1.335)')
    expect(third.env.BOT_CHANNEL_DELIVERY).toBeUndefined()
    expect(existsSync(typedMarker())).toBe(false)
    expect(typeWithCare(ctx)).toBe(false)
    expect(existsSync(deliveryRecordPath(ctx.stateDir))).toBe(false)
    expect(third.file).toContain('delivery: channels work')
  }, 30_000)

  test('channels work: nothing changes', async () => {
    const ctx = await resolve()
    claudeWill('registered', 'after the check')
    const r = await launch(ctx)
    expect(r).toMatchObject({ switched: false, told: [] })
    expect(r.env.BOT_CHANNEL_DELIVERY).toBeUndefined()
    expect(existsSync(deliveryRecordPath(ctx.stateDir))).toBe(false)
  }, 30_000)

  test('a mistake in the launch command is reported, never papered over', async () => {
    const ctx = await resolve()
    claudeWill('session', 'after the check')
    const r = await launch(ctx)
    expect(r.switched).toBe(false)
    expect(readDeliveryRecord(ctx.stateDir)).toMatchObject({ outcome: 'config-error', kind: 'session' })
    expect(r.file).toContain('delivery: CHANNEL ERROR in the launch command: web: server web not in --channels list for this session')
    expect(r.told).toEqual(['🛑 pip: channel web gets no messages: server web not in --channels list for this session. Fix it, then: seeyourai agent restart pip'])
    // The next launch is on channels again, and says it once.
    const again = await launch(ctx)
    expect(again.env.BOT_CHANNEL_DELIVERY).toBeUndefined()
    expect(again.told).toEqual([])
  }, 30_000)

  test('no word in the logs is no answer: nothing is concluded', async () => {
    const ctx = await resolve()
    claudeWill(null, 'after the check')
    const r = await launch(ctx, '2.1.335', { delivery: { cacheRoot: cache, claudeVersion: async () => '2.1.335', waitMs: 400, pollMs: 50 } })
    expect(r.switched).toBe(false)
    expect(existsSync(deliveryRecordPath(ctx.stateDir))).toBe(false)
    expect(r.file).toContain('delivery: no word from Claude Code yet')
  }, 30_000)

  test('24 hours on, channels are tried again', async () => {
    const ctx = await resolve()
    mkdirSync(ctx.stateDir, { recursive: true })
    writeFileSync(deliveryRecordPath(ctx.stateDir), JSON.stringify({ outcome: 'unavailable', kind: 'policy', reason: 'r', server: 'web', claudeVersion: '2.1.335', at: new Date(Date.now() - 25 * 3600_000).toISOString() }))
    claudeWill('registered', 'after the check')
    const r = await launch(ctx)
    expect(r.logged).toContain('delivery: trying channels again: it was found more than 24 hours ago')
    expect(r.env.BOT_CHANNEL_DELIVERY).toBeUndefined()
  }, 30_000)
})

describe('set by hand', () => {
  test('BOT_DELIVERY=channels: off is reported as messages lost, and nothing switches', async () => {
    const ctx = await resolve(['BOT_DELIVERY=channels'])
    claudeWill('policy', 'after the check')
    const r = await launch(ctx)
    expect(r.switched).toBe(false)
    expect(r.env.BOT_CHANNEL_DELIVERY).toBeUndefined()
    expect(r.told).toEqual(['🛑 pip: channels off for your organization (set channelsEnabled: true in managed settings). Its incoming messages are lost. Set BOT_DELIVERY=auto (or typed) and restart it.'])
    // Still channels next time.
    const again = await launch(ctx)
    expect(again.env.BOT_CHANNEL_DELIVERY).toBeUndefined()
  }, 30_000)

  test('BOT_DELIVERY=typed: typed from the start, nothing checked', async () => {
    const ctx = await resolve(['BOT_DELIVERY=typed'])
    claudeWill('policy', 'at once')
    const r = await launch(ctx)
    expect(r.env.BOT_CHANNEL_DELIVERY).toBe('inject')
    expect(r.told).toEqual([])
    expect(existsSync(deliveryRecordPath(ctx.stateDir))).toBe(false)
    expect(existsSync(typedMarker())).toBe(true)
  }, 30_000)
})

describe('why it exited', () => {
  test('its last words on screen go in the exit line, and a crash loop quotes them once', async () => {
    const ctx = await resolve(['BOT_DELIVERY=channels'])
    claudeWill('registered', 'after the check')
    const { logged } = await launch(ctx, '2.1.335', { screen: async () => `${'─'.repeat(20)}\n Not logged in · Please run /login\n${'─'.repeat(20)}\n❯ ` })
    expect(logged).toContain('agent exited with code 0 — on its screen: Not logged in · Please run /login')
    // makeLogger is not used here, so the line is put in the log the way the loop's logger would.
    writeFileSync(ctx.logFile, `[2026-01-01 10:00:00] ${logged.find(l => l.startsWith('agent exited'))}\n`)
    const sent: string[] = []
    const tell = async (_: BotContext, t: string) => void sent.push(t)
    for (const n of [1, 2, 3, 4, 5]) await tellCrashLoop(ctx, n, null, tell)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('It said: "Not logged in · Please run /login".')
    expect(sent[0]).toContain('claude auth login')
    // An exit line from before this launch began is not this launch's words.
    sent.length = 0
    await tellCrashLoop(ctx, 3, new Date(2026, 0, 1, 10, 5, 0).getTime(), tell)
    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toContain('Not logged in')
    expect(sent[0]).toContain('Nothing was left on its screen')
  }, 20_000)
  test('nothing readable on screen: the plain exit line', async () => {
    const ctx = await resolve(['BOT_DELIVERY=channels'])
    claudeWill('registered', 'after the check')
    const { logged } = await launch(ctx, '2.1.335', { screen: async () => { throw new Error('no pane') } })
    expect(logged).toContain('agent exited with code 0')
  }, 20_000)
})
