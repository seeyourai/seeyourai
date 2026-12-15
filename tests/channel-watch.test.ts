import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { channelWatchStep, clock, readChannelWatch, stoppedNote, switchToServerTelegramText, type ChannelWatchDeps } from '../src/lib/channels/channel-watch.ts'
import { declaredChannels, explainPluginDevFlag, type ChannelState } from '../src/lib/channels/channel-status.ts'
import { classify } from '../src/lib/bot/bot-readiness.ts'
import { CHANNEL_RESTART_CEILING, CHANNEL_SETTLE_MS } from '../src/lib/channels/channel-health.ts'
import { CLAUDE_CODE_SCREENS } from './fixtures/claude-code-screens.ts'
import type { ProcRow } from '../src/lib/system/proc.ts'
import { mkdtempSync } from './tmp'

const CMD = 'claude --dangerously-load-development-channels plugin:telegram@claude-plugins-official server:mail'
const PLUGIN = '/home/u/.claude/plugins/cache/claude-plugins-official/telegram/1.0/server.ts'
const row = (pid: number, ppid: number, command: string): ProcRow => ({ pid, ppid, pgid: pid, stat: 'S', start: 1000, command })
const CLAUDE = row(10, 1, 'claude --dangerously-load-development-channels plugin:telegram@claude-plugins-official server:mail')
const TELEGRAM = row(11, 10, `bun run ${PLUGIN}`)
const MAIL = row(12, 10, 'bun /x/channels/mail/server.ts')
const SUBTREE = new Set([10, 11, 12])

const FREE = CLAUDE_CODE_SCREENS.idle
const BUSY = CLAUDE_CODE_SCREENS.busy

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'syai-cw-')); mkdirSync(dir, { recursive: true }) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function rig(o: { pane?: () => string; misses?: number } = {}) {
  const s = { now: Date.parse('2026-01-05T16:36:00'), rows: [CLAUDE, TELEGRAM, MAIL] as ProcRow[], logs: [] as string[], alerts: [] as string[], restarts: 0, cleared: [] as string[][], pane: o.pane ?? (() => FREE) }
  const deps = (): ChannelWatchDeps => ({
    stateDir: dir, agent: 'helperbot', channels: declaredChannels(CMD), rows: s.rows, subtree: SUBTREE, claudeBin: 'claude',
    now: () => s.now, pane: async () => s.pane(), log: m => { s.logs.push(m) }, alert: async m => { s.alerts.push(m) },
    clearFailures: async specs => { s.cleared.push(specs) }, restart: async () => { s.restarts++ }, misses: o.misses ?? 1,
  })
  return { s, step: () => channelWatchStep(deps()) }
}

describe('channelWatchStep', () => {
  test('a channel that vanishes mid-session: one log, one alert, restart when idle', async () => {
    const { s, step } = rig()
    expect(await step()).toBe('ok')
    s.now += 60_000
    s.rows = [CLAUDE, MAIL]
    expect(await step()).toBe('restarted')
    expect(s.restarts).toBe(1)
    expect(s.logs.filter(l => l.includes('telegram went away mid-session (last seen 16:36)'))).toHaveLength(1)
    expect(s.alerts).toHaveLength(1)
    expect(s.alerts[0]).toContain('helperbot')
    expect(s.cleared).toEqual([['plugin:telegram@claude-plugins-official']])
    expect((await readChannelWatch(dir))?.gone['plugin:telegram@claude-plugins-official']?.lastSeen).toBe(Date.parse('2026-01-05T16:36:00'))
  })

  test('a busy agent is not restarted until idle; the alert still goes once', async () => {
    let pane = BUSY
    const { s, step } = rig({ pane: () => pane })
    await step()
    s.now += 60_000
    s.rows = [CLAUDE, MAIL]
    expect(await step()).toBe('noted')
    s.now += 60_000
    expect(await step()).toBe('waiting')
    expect(s.restarts).toBe(0)
    pane = FREE
    s.now += 60_000
    expect(await step()).toBe('restarted')
    expect(s.restarts).toBe(1)
    expect(s.alerts).toHaveLength(1)
    expect(s.logs.filter(l => l.includes('went away'))).toHaveLength(1)
  })

  test('by default one missing reading is not enough; two in a row are', async () => {
    const { s, step } = rig({ misses: 2 })
    await step()
    s.now += 60_000
    s.rows = [CLAUDE, MAIL]
    expect(await step()).toBe('ok')
    expect(s.alerts).toEqual([])
    s.rows = [CLAUDE, TELEGRAM, MAIL] // back: the count starts again
    s.now += 60_000
    await step()
    s.rows = [CLAUDE, MAIL]
    s.now += 60_000
    expect(await step()).toBe('ok')
    s.now += 60_000
    expect(await step()).toBe('restarted')
    expect(s.alerts).toHaveLength(1)
  })

  test('a channel never seen in this session is left to the launch check', async () => {
    const { s, step } = rig()
    s.rows = [CLAUDE, MAIL]
    expect(await step()).toBe('ok')
    expect(s.logs).toEqual([])
    expect(s.alerts).toEqual([])
    expect(s.restarts).toBe(0)
  })

  test('the ceiling holds, and waits the settle time between restarts', async () => {
    const { s } = rig()
    for (let n = 0; n < CHANNEL_RESTART_CEILING + 1; n++) {
      // a new claude process = a new session
      const claude = { ...CLAUDE, pid: 20 + n, start: 2000 + n }
      const sub = [claude, { ...TELEGRAM, pid: 40 + n, ppid: claude.pid }, { ...MAIL, pid: 60 + n, ppid: claude.pid }]
      s.rows = sub
      const d = (rows: ProcRow[]): ChannelWatchDeps => ({
        stateDir: dir, agent: 'helperbot', channels: declaredChannels(CMD), rows, subtree: new Set(rows.map(r => r.pid)), claudeBin: 'claude',
        now: () => s.now, pane: async () => FREE, log: m => { s.logs.push(m) }, alert: async m => { s.alerts.push(m) },
        clearFailures: async () => {}, restart: async () => { s.restarts++ }, misses: 1,
      })
      await channelWatchStep(d(sub))
      s.now += 60_000
      const out = await channelWatchStep(d([claude, sub[2]!]))
      expect(out).toBe(n < CHANNEL_RESTART_CEILING ? 'restarted' : 'ceiling')
      s.now += CHANNEL_SETTLE_MS
    }
    expect(s.restarts).toBe(CHANNEL_RESTART_CEILING)
    expect(s.logs.filter(l => l.includes('NOT restarting again'))).toHaveLength(1)
  })

  test('no second restart inside the settle time', async () => {
    const { s, step } = rig()
    await step()
    s.now += 60_000
    s.rows = [CLAUDE, MAIL]
    await step()
    expect(s.restarts).toBe(1)
    s.now += 60_000
    expect(await step()).toBe('waiting')
    expect(s.restarts).toBe(1)
  })
})

describe('the words', () => {
  test('the switch text names the command and never claims to do it', () => {
    const t = switchToServerTelegramText('helperbot')
    expect(t).toContain('seeyourai agent config helperbot set BOT_CMD')
    expect(t).toContain('seeyourai agent restart helperbot')
    expect(t).toContain('Nothing switches it for you')
  })

  test('the mid-session log and alert carry the switch for the Telegram plugin only', async () => {
    const { s, step } = rig()
    await step()
    s.now += 60_000
    s.rows = [CLAUDE, TELEGRAM]
    await step() // mail went away
    expect(s.logs.some(l => l.includes('mail went away') && !l.includes('server:telegram'))).toBe(true)
    s.rows = [CLAUDE]
    s.now += 60_000
    await step()
    expect(s.alerts.find(a => a.includes('telegram'))).toContain('server:telegram')
  })

  test('status: stopped says when; never started keeps the dev-flag explanation', async () => {
    const { s, step } = rig({ pane: () => BUSY })
    await step()
    s.now += 60_000
    s.rows = [CLAUDE, MAIL]
    await step()
    const w = await readChannelWatch(dir)
    const down = declaredChannels(CMD).map(c => ({ ...c, health: 'not-connected' as const, detail: 'x' })) as ChannelState[]
    const out = explainPluginDevFlag(down, CMD, '2.1.348', c => stoppedNote(w, c))
    const tg = out.find(c => c.name === 'telegram')!
    expect(tg.detail).toBe(`started, then stopped at ${clock(s.now)} (last seen 16:36); Claude Code keeps running and does not start it again`)
    expect(tg.detail).not.toContain("doesn't start")
    const never = explainPluginDevFlag(down, CMD, '2.1.348', () => undefined).find(c => c.name === 'telegram')!
    expect(never.detail).toContain("doesn't start the Telegram plugin")
  })

  test('status: once restarted for it, the old record no longer speaks for the new session', async () => {
    const { s, step } = rig()
    await step()
    s.now += 60_000
    s.rows = [CLAUDE, MAIL]
    expect(await step()).toBe('restarted')
    const tg = declaredChannels(CMD).find(c => c.name === 'telegram')!
    expect(stoppedNote(await readChannelWatch(dir), tg)).toBeUndefined()
  })

  test('readiness words a channel that went away from the log line', () => {
    const r = classify({
      bot: 'helperbot', sessionUp: true, ageSec: 3600, pane: FREE,
      channels: [{ name: 'telegram', health: 'not-connected' }],
      log: '[2026-01-05 16:56:00] channel check: telegram went away mid-session (last seen 16:55). Claude Code is still running\n',
    })
    expect(r.state).toBe('stuck')
    expect(r.detail).toContain('started and then stopped')
    expect(r.detail).toContain('last seen 16:55')
  })
})
