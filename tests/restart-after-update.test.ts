import { describe, expect, test } from 'bun:test'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  askToRestart, decideRestart, markReady, readPending, restartAfterUpdateOn, restartPendingStep,
  RESTART_GIVE_UP_MS, RESTART_GRACE_MS, RESTART_PENDING_FILE,
} from '../src/lib/bot/restart-after-update.ts'

const IDLE = '╭──────╮\n│ > │\n╰──────╯\n  ? for shortcuts'
const BUSY = '✻ Working… (12s · esc to interrupt)'
const dir = () => mkdtempSync(join(tmpdir(), 'rau-'))

describe('restart after update', () => {
  test('setting defaults on', () => {
    expect(restartAfterUpdateOn({})).toBe(true)
    expect(restartAfterUpdateOn({ RESTART_AGENTS_AFTER_UPDATE: 'off' })).toBe(false)
    expect(restartAfterUpdateOn({ RESTART_AGENTS_AFTER_UPDATE: '0' })).toBe(false)
    expect(restartAfterUpdateOn({ RESTART_AGENTS_AFTER_UPDATE: 'on' })).toBe(true)
  })

  test('ask records and mails', async () => {
    const d = dir()
    const sent: string[] = []
    expect(await askToRestart(d, 'v1', 1000, async m => { sent.push(m); return true })).toBe(true)
    expect(sent[0]).toContain('v1')
    expect(await readPending(d)).toEqual({ version: 'v1', askedAt: 1000 })
  })

  test('decide: idle waits for ready or the grace; busy never restarts', () => {
    const p = { version: 'v1', askedAt: 0 }
    expect(decideRestart(null, IDLE, 5)).toBe('none')
    expect(decideRestart(p, IDLE, 60_000)).toBe('wait-not-ready')
    expect(decideRestart({ ...p, readyAt: 10 }, IDLE, 60_000)).toBe('restart')
    expect(decideRestart(p, IDLE, RESTART_GRACE_MS)).toBe('restart')
    expect(decideRestart({ ...p, readyAt: 10 }, BUSY, RESTART_GRACE_MS)).toBe('busy')
    expect(decideRestart(p, null, RESTART_GRACE_MS)).toBe('busy')
    expect(decideRestart(p, BUSY, RESTART_GIVE_UP_MS)).toBe('give-up')
  })

  test('step: restarts when ready and idle, once; fake pane and restarter', async () => {
    const d = dir()
    await askToRestart(d, 'v1', 0, async () => true)
    let now = 1000
    let pane = IDLE
    const restarts: number[] = []
    const logs: string[] = []
    const deps = { stateDir: d, now: () => now, pane: async () => pane, restart: async () => { restarts.push(now) }, log: (m: string) => { logs.push(m) } }
    expect(await restartPendingStep(deps)).toBe('wait-not-ready')
    expect(await markReady(d, now)).toBe(true)
    pane = BUSY
    expect(await restartPendingStep(deps)).toBe('busy')
    expect(restarts).toEqual([])
    pane = IDLE
    expect(await restartPendingStep(deps)).toBe('restart')
    expect(restarts).toEqual([1000])
    expect(existsSync(join(d, RESTART_PENDING_FILE))).toBe(false)
    expect(await restartPendingStep(deps)).toBe('none')
    expect(restarts.length).toBe(1)
  })

  test('step: not ready, idle after the grace restarts; busy 6 hours gives up and logs', async () => {
    const d = dir()
    await askToRestart(d, 'v1', 0, async () => true)
    const restarts: number[] = []
    const logs: string[] = []
    let now = RESTART_GRACE_MS
    const deps = { stateDir: d, now: () => now, pane: async () => IDLE, restart: async () => { restarts.push(1) }, log: (m: string) => { logs.push(m) } }
    expect(await restartPendingStep(deps)).toBe('restart')
    expect(restarts.length).toBe(1)

    await askToRestart(d, 'v2', 0, async () => true)
    now = RESTART_GIVE_UP_MS
    expect(await restartPendingStep({ ...deps, pane: async () => BUSY })).toBe('give-up')
    expect(restarts.length).toBe(1)
    expect(logs.some(l => l.includes('given up'))).toBe(true)
    expect(await readPending(d)).toBeNull()
  })

  test('markReady with nothing pending does nothing', async () => {
    expect(await markReady(dir(), 5)).toBe(false)
  })
})

describe('tick wiring', () => {
  test('tickOne restarts a pending, ready, idle agent through the injected restarter', async () => {
    const { tickOne } = await import('../src/commands/tick.ts')
    const home = mkdtempSync(join(tmpdir(), 'rau-tick-'))
    const stateDir = join(home, 'state')
    await askToRestart(stateDir, 'v9', 0, async () => true)
    await markReady(stateDir, 1)
    const restarted: string[] = []
    const ctx = { botName: 'helperbot', botDir: home, stateDir, schedulesDir: join(home, 'none'), seeyouraiHome: home, tmuxSession: 'never-used', raw: {}, botCmd: '' } as never
    await tickOne(ctx, { autosync: async () => {}, log: async () => {} }, new Date(5000), {
      now: () => 5000, pane: async () => IDLE, restart: async c => { restarted.push((c as { botName: string }).botName) },
    })
    expect(restarted).toEqual(['helperbot'])
  })
})
