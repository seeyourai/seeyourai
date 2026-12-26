// Which starts are news, and the one message after a restart of the computer (session/back-online.ts, boot-online.ts,
// planned-start.ts). The clock, the time since the computer started and its boot id are the test's own.
import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, readFile, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { decideOnlinePing, joinBootMessage, pickDashboardLink } from '../src/session/back-online.ts'
import { arriveAfterBoot, type BootSend, firstStartSinceBoot, MAX_WAIT_MS, OVERDUE_MS, sendOverdueBootNotice, waitAndSend } from '../src/session/boot-online.ts'
import { notePlannedStart, noteSettled, planAfterSwitch, PLANNED_FOR_MS } from '../src/session/planned-start.ts'
import { launchFastExitsPath } from '../src/session/fast-exits.ts'
import { operatorIdentity } from '../src/lib/core/operator.ts'
import { throttled } from '../src/lib/core/throttle.ts'
import { parseBootId } from '../src/lib/system/boot-id.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'

const MIN = 60_000
const DAY = 24 * 60 * MIN
const T = 1_000 * DAY
/** The computer's starts, one after another. */
const [ONE, TWO] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] as const
const UP = MIN

async function agent(name = 'helperbot', home?: string) {
  const ctx = makeTestCtx(name, home ? { seeyouraiHome: home } : {})
  await mkdir(ctx.stateDir, { recursive: true })
  const log = () => readFile(ctx.logFile, 'utf8').catch(() => '')
  const plan = (at = T, o = {}, boot: string | null = ONE) => notePlannedStart(ctx.stateDir, o, at, boot)
  const seen = (boot: string = ONE) => writeFile(join(ctx.stateDir, 'boot_seen'), boot)
  return { ctx, log, plan, seen, decide: (now = T, boot: string | null = ONE, upMs = 5 * DAY) => decideOnlinePing(ctx, { now, boot, upMs }) }
}
type Agent = Awaited<ReturnType<typeof agent>>

/** A sender that keeps what it sent. */
function sender(o: { boot?: () => string | null; now?: () => number; ok?: () => boolean } = {}) {
  const sent: string[][] = []
  let tries = 0
  const s: BootSend = { boot: o.boot ?? (() => ONE), now: o.now ?? (() => UP), send: async agents => { tries++; if (o.ok && !o.ok()) return false; sent.push(agents); return true } }
  return { ...s, sent, tries: () => tries }
}
/** The agent comes up after a start of the computer. True when it leaves the message to the computer's one. */
const comesUp = async (a: Agent, boot: string = ONE, up = UP, spawn: (boot: string) => void = () => {}, s: BootSend = sender({ boot: () => boot })) => {
  const d = await a.decide(T, boot, up)
  return d.boot !== undefined && (await joinBootMessage(a.ctx, d, { now: up, spawn, sender: s }))
}

describe('which starts are news', () => {
  test('a planned start is not, and the log says so; the next unplanned one is', async () => {
    const a = await agent()
    await a.plan()
    expect((await a.decide()).ping).toBe(false)
    expect(await a.log()).toContain('not sent: it was started or restarted on request')
    expect((await a.decide()).ping).toBe(true)
  })

  test('a planned start that then kept ending is news', async () => {
    const a = await agent()
    await a.plan()
    await writeFile(launchFastExitsPath(a.ctx.stateDir), '2\n')
    expect(await a.decide()).toMatchObject({ ping: true, why: 'It came back after 2 starts that ended at once.' })
  })

  test('a marker in doubt silences nothing: old, from the future, from another start of the computer, from an unknown one, damaged', async () => {
    const a = await agent()
    await a.seen()
    await a.plan(T - PLANNED_FOR_MS - 1)
    expect((await a.decide()).ping).toBe(true)
    await a.plan(T + DAY)
    expect((await a.decide()).ping).toBe(true)
    await a.plan(T, {}, null)
    expect((await a.decide(T, null)).ping).toBe(true)
    for (const text of ['', 'garbage', '{}', `{"at":"now","boot":"${ONE}"}`]) {
      await writeFile(join(a.ctx.stateDir, 'planned_start'), text)
      expect([text, (await a.decide()).ping]).toEqual([text, true])
    }
    // Planned four minutes before the computer restarted.
    await a.plan(T - 4 * MIN)
    expect(await a.decide(T, TWO, UP)).toMatchObject({ ping: true, boot: TWO })
  })

  test('a restart for trouble says why', async () => {
    const a = await agent()
    await a.plan(T, { trouble: 'A channel had stopped.' })
    expect(await a.decide()).toMatchObject({ ping: true, why: 'A channel had stopped.' })
  })

  test('the first start after a boot is told apart from later ones, by the boot id alone', async () => {
    const a = await agent()
    const first = (boot: string | null, up = 5 * DAY) => firstStartSinceBoot(a.ctx.stateDir, boot, up)
    expect(await first(ONE, UP)).toBe(true)
    expect(await first(ONE, UP)).toBe(false)
    expect(await first(TWO)).toBe(true)
    expect(await first(TWO, 0)).toBe(false)
    // No id, or nothing that can be remembered: not said, so each agent sends its own.
    expect(await first(null)).toBe(false)
    const b = await agent()
    await mkdir(join(b.ctx.stateDir, 'boot_seen'))
    expect(await firstStartSinceBoot(b.ctx.stateDir, ONE, UP)).toBe(false)
  })

  test('a start whose boot id was not known then, but was settled, is not taken for the first one days later', async () => {
    const a = await agent()
    await a.seen(ONE)
    expect((await a.decide(T, null, UP)).ping).toBe(true)
    await noteSettled(a.ctx.stateDir, T)
    const later = await a.decide(T + 3 * DAY, TWO, 3 * DAY + UP)
    expect(later).toMatchObject({ ping: true })
    expect(later.boot).toBeUndefined()
  })

  test('only what the system writes is a boot id', () => {
    expect(parseBootId(`${ONE.toUpperCase()}\n`)).toBe(ONE)
    for (const bad of ['', null, undefined, '0', '1800000000000', '../../x', `${ONE}/..`]) expect(parseBootId(bad)).toBeNull()
  })

  test('a switch to typed delivery is planned only when that launch was settled', async () => {
    const a = await agent()
    await a.seen()
    const relaunch = async (settledAt: number | null) => {
      if (settledAt !== null) await noteSettled(a.ctx.stateDir, settledAt)
      await planAfterSwitch(a.ctx.stateDir, T, T + MIN, ONE)
      return (await a.decide(T + 2 * MIN)).ping
    }
    expect(await relaunch(null)).toBe(true)
    expect(await relaunch(T - MIN)).toBe(true) // that was the launch before
    expect(await relaunch(T + DAY)).toBe(true)
    expect(await relaunch(T + 1)).toBe(false)
    // It never got to its message, which says there was trouble: the marker for it is left as it is.
    const b = await agent()
    await b.seen()
    await b.plan(T, { trouble: 'A channel had stopped.' })
    await planAfterSwitch(b.ctx.stateDir, T, T + MIN, ONE)
    expect(await b.decide(T + 2 * MIN)).toMatchObject({ ping: true, why: 'A channel had stopped.' })
  })

  test('the crash loop\'s throttle: an empty stamp, or one from the future, holds nothing back', async () => {
    const file = join((await agent()).ctx.stateDir, 'last_online_ping')
    expect(await throttled(file, DAY)).toBe(false)
    expect(await throttled(file, DAY)).toBe(true)
    await utimes(file, new Date(), new Date(Date.now() + 30 * DAY))
    expect(await throttled(file, DAY)).toBe(false)
    await writeFile(file, '')
    expect(await throttled(file, DAY)).toBe(false)
  })
})

describe('after the computer restarted', () => {
  test('one message names every agent that is up', async () => {
    const a = await agent()
    const b = await agent('otherbot', a.ctx.seeyouraiHome)
    const spawned: string[] = []
    for (const x of [a, b]) {
      expect(await comesUp(x, ONE, UP, boot => spawned.push(boot))).toBe(true)
      expect(await x.log()).toContain('not sent on its own')
    }
    expect(spawned).toEqual([ONE])
    let now = UP
    // No network at first: tried until it went.
    const s = sender({ now: () => now, ok: () => s.tries() > 2 })
    expect(await waitAndSend(a.ctx.seeyouraiHome, ONE, { ...s, sleep: async ms => { now += ms } })).toBe(true)
    expect(s.sent).toEqual([['helperbot', 'otherbot']])
    expect(s.tries()).toBe(3)
    expect(now).toBeLessThan(MAX_WAIT_MS)
    now += OVERDUE_MS
    await sendOverdueBootNotice(a.ctx.seeyouraiHome, s)
    expect(s.sent).toHaveLength(1)
  })

  test('agents that come up at the very same moment: one is first, the others join, whoever read the clock last', async () => {
    const home = (await agent()).ctx.seeyouraiHome
    for (let i = 0; i < 100; i++) {
      const boot = `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`
      const got = await Promise.all(Array.from({ length: 8 }, (_, n) => arriveAfterBoot(home, boot, `bot${n}`, UP + (n % 3))))
      expect(got.sort()).toEqual(['first', ...Array(7).fill('joined')])
    }
  })

  test('two restarts four minutes apart: one message, for the start that lasted', async () => {
    const a = await agent()
    const all = [a, await agent('otherbot', a.ctx.seeyouraiHome), await agent('thirdbot', a.ctx.seeyouraiHome)]
    const spawned: string[] = []
    for (const boot of [ONE, TWO]) for (const x of all) expect(await comesUp(x, boot, UP, b => spawned.push(b))).toBe(true)
    expect(spawned).toEqual([ONE, TWO])
    let now = UP
    const s = sender({ boot: () => TWO, now: () => now })
    const sleep = async (ms: number) => { now += ms }
    // The first start's waiter, were it still there, sends nothing and takes nothing away.
    expect(await waitAndSend(a.ctx.seeyouraiHome, ONE, { ...s, sleep })).toBe(false)
    expect(await waitAndSend(a.ctx.seeyouraiHome, TWO, { ...s, sleep })).toBe(true)
    for (; now < 2 * DAY; now += 30 * MIN) await sendOverdueBootNotice(a.ctx.seeyouraiHome, s)
    expect(s.sent).toEqual([['helperbot', 'otherbot', 'thirdbot']])
  })

  test('a message an earlier start left is never sent, and names nobody of this one', async () => {
    const a = await agent()
    const b = await agent('otherbot', a.ctx.seeyouraiHome)
    await comesUp(a, ONE)
    const s = sender({ boot: () => TWO, now: () => DAY })
    await sendOverdueBootNotice(a.ctx.seeyouraiHome, s)
    expect(s.sent).toEqual([])
    await comesUp(b, TWO)
    await sendOverdueBootNotice(a.ctx.seeyouraiHome, s)
    expect(s.sent).toEqual([['otherbot']])
    // It is kept for a day, for whoever may still use it.
    const old = join(a.ctx.seeyouraiHome, '.watchdog', 'boot-online', ONE)
    expect(existsSync(old)).toBe(true)
    await utimes(old, new Date(), new Date(Date.now() - 2 * DAY))
    await sendOverdueBootNotice(a.ctx.seeyouraiHome, s)
    expect(existsSync(old)).toBe(false)
  })

  test('nobody sent it: the tick does, or the next agent to come up', async () => {
    const a = await agent()
    await comesUp(a)
    const s = sender({ now: () => UP + MIN })
    await sendOverdueBootNotice(a.ctx.seeyouraiHome, s)
    expect(s.sent).toEqual([])
    const late = sender({ now: () => UP + OVERDUE_MS })
    const b = await agent('otherbot', a.ctx.seeyouraiHome)
    await b.seen(TWO)
    expect(await comesUp(b, ONE, UP + OVERDUE_MS, () => {}, late)).toBe(true)
    expect(late.sent).toEqual([['helperbot', 'otherbot']])
    const c = await agent()
    await comesUp(c)
    await sendOverdueBootNotice(c.ctx.seeyouraiHome, late)
    expect(late.sent.at(-1)).toEqual(['helperbot'])
  })

  test('markers in there that are empty, damaged or from the future hold nothing back', async () => {
    for (const file of ['first', 'sent', 'sending', 'tried']) for (const text of ['', 'x', String(9 * DAY)]) {
      const a = await agent()
      await comesUp(a)
      await writeFile(join(a.ctx.seeyouraiHome, '.watchdog', 'boot-online', ONE, file), text)
      const s = sender({ now: () => UP + OVERDUE_MS })
      await sendOverdueBootNotice(a.ctx.seeyouraiHome, s)
      expect([file, text, s.sent.length]).toEqual([file, text, 1])
    }
  })

  test('nobody can be reached, or nothing can be written: the tick tries again, not every minute', async () => {
    const a = await agent()
    await comesUp(a)
    let now = UP
    const s = sender({ now: () => now, ok: () => false })
    for (; now < DAY / 4; now += MIN) await sendOverdueBootNotice(a.ctx.seeyouraiHome, s)
    expect(s.tries()).toBeGreaterThan(20)
    expect(s.tries()).toBeLessThan(40)
    const b = await agent()
    await comesUp(b)
    for (const f of ['tried', 'sent']) await mkdir(join(b.ctx.seeyouraiHome, '.watchdog', 'boot-online', ONE, f))
    const again = sender({ now: () => now })
    for (now = UP; now < DAY / 4; now += MIN) await sendOverdueBootNotice(b.ctx.seeyouraiHome, again)
    expect(again.sent.length).toBeGreaterThan(5)
    expect(again.sent.length).toBeLessThan(15)
  })

  test('a waiting process that cannot be started, or a folder that cannot be made, leaves the agent to send its own', async () => {
    const a = await agent()
    expect(await comesUp(a, ONE, UP, () => { throw new Error('no') })).toBe(false)
    expect(await a.log()).toContain('sends its own')
    const b = await agent()
    await writeFile(join(b.ctx.seeyouraiHome, '.watchdog'), 'a file where the folder goes')
    expect(await comesUp(b)).toBe(false)
  })

  test('without a boot id each agent sends its own', async () => {
    const a = await agent()
    expect(await a.decide(T, null, UP)).toMatchObject({ ping: true, suppressed: false })
    expect((await a.decide(T, null, UP)).boot).toBeUndefined()
  })
})

describe('the link and the name', () => {
  test('public address, else Tailscale, else a real network address', () => {
    const all = { publicUrl: 'https://demo-host.example.com', tailscaleIp: '100.64.0.1', lanIp: '192.0.2.5', port: 4300 }
    expect(pickDashboardLink(all)).toBe('https://demo-host.example.com')
    expect(pickDashboardLink({ ...all, publicUrl: null })).toBe('http://100.64.0.1:4300')
    expect(pickDashboardLink({ ...all, publicUrl: null, tailscaleIp: '?' })).toBe('http://192.0.2.5:4300')
    expect(pickDashboardLink({ port: 4300, tailscaleIp: '?', lanIp: '169.254.10.20' })).toBeUndefined()
  })
  test('an unknown host is left out', () => {
    expect(operatorIdentity('helperbot', '?')).toBe('helperbot')
  })
})
