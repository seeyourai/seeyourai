import { expect, test } from 'bun:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createDaemonTick, everyMinute, spawnTick } from '../src/service/daemon-tick.ts'
import { stampTick, tickedBy } from '../src/lib/core/clock-stamp.ts'
import { describeBackground } from '../src/service/background-watch.ts'
import { mkdtemp } from './tmp.ts'

test('a tick that throws is logged and the next one still runs', async () => {
  const logs: string[] = []
  let n = 0
  const t = createDaemonTick({ run: async () => { if (n++ === 0) throw new Error('boom'); return 0 }, log: l => logs.push(l) })
  expect(await t.tick()).toBe(false)
  expect(logs.join()).toContain('boom')
  expect(await t.tick()).toBe(true)
})

test('a non-zero exit is logged, not thrown', async () => {
  const logs: string[] = []
  expect(await createDaemonTick({ run: async () => 3, log: l => logs.push(l) }).tick()).toBe(false)
  expect(logs.join()).toContain('exited 3')
})

test('a hung tick is aborted at the timeout and the daemon tick is free again', async () => {
  let aborted = false
  let hang = true
  const t = createDaemonTick({
    timeoutMs: 20,
    run: signal => hang ? new Promise<number>(() => signal.addEventListener('abort', () => { aborted = true })) : Promise.resolve(0),
  })
  expect(await t.tick()).toBe(false)
  expect(aborted).toBe(true)
  hang = false
  expect(await t.tick()).toBe(true)
})

test('a tick still running is not started twice', async () => {
  let starts = 0
  let release!: () => void
  const t = createDaemonTick({ run: () => { starts++; return new Promise<number>(r => { release = () => r(0) }) } })
  const first = t.tick()
  expect(await t.tick()).toBe(false)
  release()
  expect(await first).toBe(true)
  expect(starts).toBe(1)
})

test('everyMinute waits for the next minute boundary, then again after each tick', () => {
  const waits: number[] = []
  const fns: (() => void)[] = []
  let calls = 0
  const stop = everyMinute(() => { calls++ }, () => 12 * 60_000 + 45_000, (ms, f) => { waits.push(ms); fns.push(f); return { stop() {} } })
  expect(waits).toEqual([15_250])
  fns[0]!()
  expect(calls).toBe(1)
  expect(waits.length).toBe(2)
  stop()
})

test('tickedBy tells the daemon from the background job, and both', async () => {
  const h = await mkdtemp('/tmp/sya-tickby-')
  await mkdir(join(h, '.watchdog'), { recursive: true })
  expect(tickedBy(h)).toBeNull()
  await stampTick(h, 'daemon')
  expect(tickedBy(h)).toBe('daemon')
  await stampTick(h, 'job')
  expect(tickedBy(h)).toBe('both')
  expect(tickedBy(h, Date.now() + 10 * 60_000)).toBeNull()
})

test('Home says nothing when only the daemon ticks: it is the one that runs schedules', () => {
  const now = Date.now()
  expect(describeBackground(now - 1000, now, 'daemon').message).toBeNull()
  expect(describeBackground(now - 1000, now, 'both').message).toBeNull()
  expect(describeBackground(now - 1000, now, 'job').message).toBeNull()
})

test('the spawned tick is killed at the timeout', async () => {
  const dir = await mkdtemp('/tmp/sya-tick-')
  const pidFile = join(dir, 'pid')
  const t = createDaemonTick({ timeoutMs: 500, run: spawnTick(['sh', '-c', `echo $$ > ${pidFile}; exec sleep 30`]) })
  expect(await t.tick()).toBe(false)
  const pid = Number((await Bun.file(pidFile).text()).trim())
  expect(pid).toBeGreaterThan(0)
  await Bun.sleep(200)
  expect(() => process.kill(pid, 0)).toThrow()
})

test('daemonTickedWithin: the job only falls back while the daemon ticked in the last 90 s', async () => {
  const { daemonTickedWithin } = await import('../src/lib/core/clock-stamp.ts')
  const h = await mkdtemp('/tmp/sya-tickby-')
  expect(daemonTickedWithin(h, 90_000)).toBe(false)
  await stampTick(h, 'job')
  expect(daemonTickedWithin(h, 90_000)).toBe(false)
  await stampTick(h, 'daemon')
  expect(daemonTickedWithin(h, 90_000)).toBe(true)
  expect(daemonTickedWithin(h, 90_000, Date.now() + 2 * 60_000)).toBe(false)
})

test('"still running, skipped" is logged once per run, not every minute', async () => {
  const logs: string[] = []
  let release!: () => void
  const t = createDaemonTick({ run: () => new Promise<number>(r => { release = () => r(0) }), log: l => logs.push(l) })
  const first = t.tick()
  await t.tick(); await t.tick(); await t.tick()
  expect(logs.filter(l => l.includes('skipped'))).toHaveLength(1)
  release(); await first
})

test('the spawned tick gets the daemon home and source', async () => {
  const dir = await mkdtemp('/tmp/sya-tick-')
  const out = join(dir, 'out')
  const t = createDaemonTick({ run: spawnTick(['sh', '-c', `echo "$SEEYOURAI_HOME $SEEYOURAI_TICK_SOURCE" > ${out}`], { PATH: process.env.PATH }, '/demo/home') })
  expect(await t.tick()).toBe(true)
  const [home, source] = (await Bun.file(out).text()).trim().split(' ')
  expect(home).toBe('/demo/home')
  expect(source).toBe('daemon')
})
