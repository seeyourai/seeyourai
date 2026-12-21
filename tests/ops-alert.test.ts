import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { mkdir, rm, stat, utimes, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { opsAlert } from '../src/owner/alert.ts'
import { tickGapAlert, checkTickLiveness } from '../src/clock/silence.ts'
import { stampTick } from '../src/lib/core/clock-stamp.ts'
import { mkdtemp } from './tmp'

describe('tickGapAlert (pure threshold logic)', () => {
  test('no alert when the gap is within tolerance', () => {
    expect(tickGapAlert(60_000, 10)).toBeNull() // 1 min gap, 10 min threshold
    expect(tickGapAlert(10 * 60_000, 10)).toBeNull() // exactly at threshold -> not over
  })

  test('alerts once the gap exceeds the threshold, in minutes', () => {
    const msg = tickGapAlert(15 * 60_000, 10)
    expect(msg).not.toBeNull()
    expect(msg).toContain('~15 min')
    expect(msg).toContain('SILENT')
  })

  test('renders a multi-hour outage in hours (the 3-day-style failure)', () => {
    const msg = tickGapAlert(3 * 24 * 60 * 60_000, 10)
    expect(msg).toContain('hours')
    expect(msg).not.toContain('min —')
  })
})

describe('opsAlert (dedup + channel dispatch)', () => {
  let home: string
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'syai-opsalert-'))
    await mkdir(join(home, '.watchdog'), { recursive: true })
  })
  afterEach(async () => {
    await rm(home, { recursive: true, force: true })
  })

  test('first alert sends; an immediate repeat with the same key is throttled', async () => {
    const sent: string[] = []
    const send = async (m: string) => {
      sent.push(m)
      return true
    }
    const first = await opsAlert(home, home, 'boom', { dedupKey: 'tick_fail', send })
    const second = await opsAlert(home, home, 'boom again', { dedupKey: 'tick_fail', send })
    expect(first).toBe(true)
    expect(second).toBe(false)
    expect(sent).toEqual(['boom']) // only the first got through
  })

  test('no cooldown: each one is sent, also after the clock was set back', async () => {
    const opts = { dedupKey: 'k', cooldownMs: 0, send: async () => true }
    expect(await opsAlert(home, home, 'one', opts)).toBe(true)
    const ahead = Date.now() / 1000 + 3600
    await writeFile(join(home, '.watchdog', 'alert_k'), '')
    await utimes(join(home, '.watchdog', 'alert_k'), ahead, ahead)
    expect(await opsAlert(home, home, 'two', opts)).toBe(true)
  })

  test('a stale marker (older than cooldown) alerts again', async () => {
    const sent: string[] = []
    const send = async (m: string) => {
      sent.push(m)
      return true
    }
    await opsAlert(home, home, 'first', { dedupKey: 'k', cooldownMs: 60_000, send })
    const marker = join(home, '.watchdog', 'alert_k')
    const hourAgo = new Date(Date.now() - 60 * 60_000)
    await utimes(marker, hourAgo, hourAgo)
    const again = await opsAlert(home, home, 'second', { dedupKey: 'k', cooldownMs: 60_000, send })
    expect(again).toBe(true)
    expect(sent).toEqual(['first', 'second'])
  })

  test('no channel available -> returns false but does not throw', async () => {
    // No bots/*.env, so resolveAlertContext finds no channel; default send path.
    const ok = await opsAlert(home, home, 'orphan alert', { dedupKey: 'nochan' })
    expect(ok).toBe(false)
  })

  test('a send that throws is swallowed (an alert must never crash the tick)', async () => {
    const send = async () => {
      throw new Error('telegram down')
    }
    const ok = await opsAlert(home, home, 'x', { dedupKey: 'boom', send })
    expect(ok).toBe(false)
  })
})

describe('checkTickLiveness + stampTick (cron-silence detection)', () => {
  let home: string
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'syai-liveness-'))
  })
  afterEach(async () => {
    await rm(home, { recursive: true, force: true })
  })

  test('first tick ever (no marker) does not alert', async () => {
    const sent: string[] = []
    await checkTickLiveness(home, home, { send: async m => (sent.push(m), true) })
    expect(sent).toEqual([])
  })

  test('a fresh marker (normal minute cadence) does not alert', async () => {
    await stampTick(home)
    const sent: string[] = []
    const detectSleepMs = mock(async () => 0)
    await checkTickLiveness(home, home, { detectSleepMs, send: async m => (sent.push(m), true) })
    expect(sent).toEqual([])
    expect(detectSleepMs).not.toHaveBeenCalled()
  })

  async function stampStaleTick() {
    await stampTick(home)
    const marker = join(home, '.watchdog', 'last_tick')
    const longAgo = new Date(Date.now() - 3 * 60 * 60_000) // 3 hours
    await utimes(marker, longAgo, longAgo)
    return (await stat(marker)).mtimeMs
  }

  test('a gap mostly spent asleep is logged without an alert', async () => {
    const lastTick = await stampStaleTick()
    const log = mock(async (_message: string) => {})
    const send = mock(async () => true)
    const detectSleepMs = mock(async (from: number, to: number) => to - from - 60_000)
    await checkTickLiveness(home, home, { detectSleepMs, send, log })
    expect(detectSleepMs).toHaveBeenCalledWith(lastTick, expect.any(Number))
    expect(send).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('tick resumed after computer sleep (179 of 180 min asleep)')
  })

  test.each([0, 60 * 60_000])('a gap mostly spent awake alerts (sleep time %i ms)', async asleepMs => {
    await stampStaleTick()
    const sent: string[] = []
    await checkTickLiveness(home, home, {
      detectSleepMs: async () => asleepMs,
      send: async m => (sent.push(m), true),
    })
    expect(sent).toEqual([tickGapAlert(3 * 60 * 60_000, 10)!])
  })

  test.each([
    ['unavailable', async (): Promise<null> => null],
    ['throws', async (): Promise<never> => { throw new Error('sleep history unavailable') }],
  ] as const)('a stale marker still alerts when detection is %s', async (_reason, detectSleepMs) => {
    await stampStaleTick()
    const sent: string[] = []
    await checkTickLiveness(home, home, { detectSleepMs, send: async m => (sent.push(m), true) })
    expect(sent).toEqual([tickGapAlert(3 * 60 * 60_000, 10)!])
  })

  test('stampTick writes the marker so a subsequent check sees a fresh tick', async () => {
    await stampTick(home)
    const marker = join(home, '.watchdog', 'last_tick')
    const st = await stat(marker)
    expect(Date.now() - st.mtimeMs).toBeLessThan(5_000)
    expect((await readFile(marker, 'utf8')).trim().length).toBeGreaterThan(0)
  })
})
