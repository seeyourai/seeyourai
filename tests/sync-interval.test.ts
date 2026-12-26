import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { parseSyncEvery, syncDue, syncEveryWords } from '../src/lib/core/sync-interval.ts'
import { autosyncIfDue, syncNow } from '../src/brain/sync.ts'
import { mkdtemp } from './tmp.ts'
import { mkdir } from 'node:fs/promises'

describe('parseSyncEvery', () => {
  test('1m 1h 1d, plain minutes, missing = an hour', () => {
    expect(parseSyncEvery('1m')).toBe(1)
    expect(parseSyncEvery('1h')).toBe(60)
    expect(parseSyncEvery('1d')).toBe(1440)
    expect(parseSyncEvery('15')).toBe(15)
    expect(parseSyncEvery('2H')).toBe(120)
    expect(parseSyncEvery(undefined)).toBe(60)
    expect(parseSyncEvery('')).toBe(60)
    expect(parseSyncEvery('soon')).toBe(60)
    expect(parseSyncEvery('0')).toBe(60)
  })
})

describe('syncDue', () => {
  const now = 10_000_000_000
  test('not due inside the interval, due after it', () => {
    expect(syncDue({ every: '1h', lastOkMs: now - 59 * 60_000, nowMs: now })).toBe(false)
    expect(syncDue({ every: '1h', lastOkMs: now - 60 * 60_000, nowMs: now })).toBe(true)
    expect(syncDue({ every: '1m', lastOkMs: now - 60_000, nowMs: now })).toBe(true)
  })
  test('missing key = hourly', () => {
    expect(syncDue({ lastOkMs: now - 30 * 60_000, nowMs: now })).toBe(false)
    expect(syncDue({ lastOkMs: now - 61 * 60_000, nowMs: now })).toBe(true)
  })
  test('no good save recorded (first run, or the last one failed): due now', () => {
    expect(syncDue({ every: '1d', lastOkMs: null, nowMs: now })).toBe(true)
  })
  test('off wins', () => {
    expect(syncDue({ off: true, every: '1m', lastOkMs: null, nowMs: now })).toBe(false)
  })
})

describe('syncEveryWords', () => {
  test('plain words', () => {
    expect(syncEveryWords('auto', undefined)).toBe('Saves the brain to GitHub: every hour')
    expect(syncEveryWords(undefined, '1m')).toBe('Saves the brain to GitHub: every minute')
    expect(syncEveryWords('auto', '1d')).toBe('Saves the brain to GitHub: every day')
    expect(syncEveryWords('auto', '15')).toBe('Saves the brain to GitHub: every 15 minutes')
    expect(syncEveryWords('off', '1m')).toBe('Saves the brain to GitHub: off')
  })
})

describe('the tick and the restart', () => {
  async function ctxIn(dir: string, extra: object = {}) {
    const stateDir = join(dir, '.watchdog')
    await mkdir(stateDir, { recursive: true })
    // its own git repo with no remote (the temp folder can sit inside another repo): nothing to push, nothing to fail
    Bun.spawnSync(['git', 'init', '-q', dir])
    return { botDir: dir, stateDir, botName: 'helperbot', gitSync: 'auto', notice: { notify: async () => true, hostName: async () => 'demo-host', identity: (b: string, h: string) => `${b}@${h}` }, ...extra } as any
  }
  const lastOk = (dir: string) => Bun.file(join(dir, '.watchdog', 'last-sync-ok')).text().catch(() => null)

  test('a good save is recorded and the next tick inside the hour leaves it', async () => {
    const dir = await mkdtemp('/tmp/sync-every-')
    const ctx = await ctxIn(dir)
    await autosyncIfDue(ctx, async () => {}, () => 1_000_000)
    expect(await lastOk(dir)).toBe('1000000')
    await autosyncIfDue(ctx, async () => {}, () => 1_000_000 + 30 * 60_000)
    expect(await lastOk(dir)).toBe('1000000')
    await autosyncIfDue(ctx, async () => {}, () => 1_000_000 + 61 * 60_000)
    expect(await lastOk(dir)).toBe(String(1_000_000 + 61 * 60_000))
  })
  test('a failed push is not recorded: the next tick tries again', async () => {
    const dir = await mkdtemp('/tmp/sync-every-')
    const ctx = await ctxIn(dir)
    // it has an origin (one that is not there), so the marker of an earlier failed push is not cleared as "no remote"
    Bun.spawnSync(['git', '-C', dir, 'remote', 'add', 'origin', join(dir, 'no-such-remote')])
    await Bun.write(join(dir, '.watchdog', 'PUSH_FAILED'), 'x')
    await autosyncIfDue(ctx, async () => {}, () => 5_000_000)
    expect(await lastOk(dir)).toBeNull()
  })
  test('the clock is set back: a last good save in the future is none, so it saves now', async () => {
    const dir = await mkdtemp('/tmp/sync-every-')
    const ctx = await ctxIn(dir)
    await autosyncIfDue(ctx, async () => {}, () => 9_000_000_000)
    await autosyncIfDue(ctx, async () => {}, () => 5_000_000)
    expect(await lastOk(dir)).toBe('5000000')
  })
  test('off never saves', async () => {
    const dir = await mkdtemp('/tmp/sync-every-')
    await autosyncIfDue(await ctxIn(dir, { gitSync: 'off' }), async () => {}, () => 5_000_000)
    expect(await lastOk(dir)).toBeNull()
  })
  test('a restart saves right away, inside the interval', async () => {
    const dir = await mkdtemp('/tmp/sync-every-')
    const ctx = await ctxIn(dir, { gitSyncEvery: '1d' })
    await autosyncIfDue(ctx, async () => {}, () => 1_000_000)
    await syncNow(ctx, async () => {}, () => 1_000_000 + 60_000)
    expect(await lastOk(dir)).toBe(String(1_000_000 + 60_000))
  })
})
