import { expect, test } from 'bun:test'
import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { backgroundRoutes } from '../src/commands/background-routes.ts'
import { BACKGROUND_ALERT_EVERY_MS, createBackgroundWatch, describeBackground, isInstalledCopy } from '../src/commands/background-watch.ts'
import { sameTogether } from '../src/commands/memory-doctor.ts'
import type { MachineCheck } from '../src/commands/machine-check.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { mkdtemp } from './tmp.ts'

const HOUR = 3_600_000
const T0 = Date.UTC(2026, 0, 10, 12, 0, 0)

async function fixture(lastAgo: number | null) {
  const home = await mkdtemp('/tmp/sya-bg-')
  await mkdir(join(home, '.watchdog'), { recursive: true })
  if (lastAgo !== null) {
    const f = join(home, '.watchdog', 'last_tick')
    await writeFile(f, 'x\n')
    await utimes(f, new Date(T0 - lastAgo), new Date(T0 - lastAgo))
  }
  let clock = T0
  const state = { stamp: null as number | null, installed: 'this' as 'this' | 'other' | 'none', repairs: 0, alerts: [] as string[], repairFails: false, repairFixes: true }
  const watch = createBackgroundWatch({
    seeyouraiHome: home,
    now: () => clock,
    ...(lastAgo === null ? {} : {}),
    lastAt: () => state.stamp ?? (lastAgo === null ? null : T0 - lastAgo),
    repair: async () => {
      state.repairs++
      if (state.repairFails) throw new Error('launchctl failed')
      if (state.repairFixes) state.stamp = clock
      return 'LaunchAgent loaded'
    },
    alert: async t => { state.alerts.push(t); return true },
    installed: async () => state.installed,
    settle: async () => {},
  })
  return { home, watch, state, advance: (ms: number) => { clock += ms } }
}

test('the stamp the job leaves in a temp home is what the watch reads', async () => {
  const { home } = await fixture(27 * HOUR)
  const { lastTickAt } = await import('../src/commands/ops-alert.ts')
  expect(T0 - lastTickAt(home)!).toBe(27 * HOUR)
})

test('describeBackground: wording says background running, never cron or tick', () => {
  expect(describeBackground(T0 - 27 * HOUR, T0).message).toBe('Background running stopped 27 hours ago: schedules and updates are paused.')
  expect(describeBackground(T0 - HOUR, T0).message).toContain('1 hour ago')
  expect(describeBackground(T0 - 20 * 60_000, T0).message).toContain('20 minutes ago')
  expect(describeBackground(null, T0).message).toContain('never started')
  expect(describeBackground(T0 - 60_000, T0)).toMatchObject({ running: true, message: null })
  for (const t of [27 * HOUR, 20 * 60_000]) expect(describeBackground(T0 - t, T0).message).not.toMatch(/cron|tick/i)
})

test('running: a check does nothing', async () => {
  const f = await fixture(60_000)
  expect((await f.watch.tick()).running).toBe(true)
  expect(f.state.repairs).toBe(0)
  expect(f.state.alerts).toEqual([])
})

test('stale: it repairs first, and a repair that works means no banner and no alert', async () => {
  const f = await fixture(27 * HOUR)
  const s = await f.watch.tick()
  expect(f.state.repairs).toBe(1)
  expect(s.running).toBe(true)
  expect(f.state.alerts).toEqual([])
})

test('still stopped after the repair: one alert, then one a day', async () => {
  const f = await fixture(27 * HOUR)
  f.state.repairFixes = false
  const s = await f.watch.tick()
  expect(s.running).toBe(false)
  expect(f.state.alerts).toHaveLength(1)
  expect(f.state.alerts[0]).toContain('Background running stopped 27 hours ago')
  expect(f.state.alerts[0]).toContain('seeyourai background on')
  f.advance(HOUR); await f.watch.tick()
  f.advance(10 * HOUR); await f.watch.tick()
  expect(f.state.alerts).toHaveLength(1)
  f.advance(BACKGROUND_ALERT_EVERY_MS); await f.watch.tick()
  expect(f.state.alerts).toHaveLength(2)
})

test('a failed repair is logged, not thrown, and still alerts', async () => {
  const f = await fixture(27 * HOUR)
  f.state.repairFails = true
  expect((await f.watch.tick()).running).toBe(false)
  expect(f.state.alerts).toHaveLength(1)
  expect((await f.watch.fix()).error).toBe('launchctl failed')
})

const owner = (proofAt?: number): RouteCtx => ({ access: 'full', via: 'session', scope: 'owner', profile: 'locked', signIn: true, ...(proofAt === undefined ? {} : { proofAt }) }) as RouteCtx
const call = (watch: Awaited<ReturnType<typeof fixture>>['watch'], path: string, method: string, ctx: RouteCtx) =>
  backgroundRoutes(new Request(`http://demo-host${path}`, { method }), new URL(`http://demo-host${path}`), ctx, { watch, now: () => T0 })

test('GET /api/background gives the status; POST fix needs the owner and a fresh sign-in', async () => {
  const f = await fixture(27 * HOUR)
  const got = await call(f.watch, '/api/background', 'GET', owner())
  expect(await got!.json()).toMatchObject({ running: false, command: 'seeyourai background on' })
  expect((await call(f.watch, '/api/background/fix', 'POST', owner(T0 - 10 * 60_000)))!.status).toBe(403)
  expect((await call(f.watch, '/api/background/fix', 'POST', { access: 'full', via: 'loopback', scope: 'owner', profile: 'locked' } as RouteCtx))!.status).toBeGreaterThanOrEqual(401)
  expect(f.state.repairs).toBe(0)
  const ok = await call(f.watch, '/api/background/fix', 'POST', owner(T0 - 60_000))
  expect(ok!.status).toBe(200)
  expect(await ok!.json()).toMatchObject({ ok: true, running: true })
  expect(f.state.repairs).toBe(1)
})

test('doctor: the same memory warning prints once, with the agents listed', () => {
  const same: Omit<MachineCheck, 'label'> = { id: 'memory-inbox', required: false, state: 'warn', detail: 'old notes.' }
  const rows = sameTogether([
    { ...same, label: 'Memory inbox (helperbot)' },
    { ...same, label: 'Memory inbox (otherbot)' },
    { ...same, label: 'Memory inbox (thirdbot)', detail: 'different.' },
    { id: 'login', label: 'Login', required: true, state: 'ok', detail: 'ok' },
  ])
  expect(rows.map(r => r.label)).toEqual(['Memory inbox (helperbot, otherbot)', 'Memory inbox (thirdbot)', 'Login'])
})

test('a temp home that never ticked is never repaired, and never alerts', async () => {
  const f = await fixture(null)
  const s = await f.watch.tick()
  expect(s.running).toBe(false)
  expect(s.message).toContain('never started')
  expect(f.state.repairs).toBe(0)
  expect(f.state.alerts).toEqual([])
})

test('another home\'s installed job is not touched, by the daemon or the Fix button', async () => {
  const f = await fixture(27 * HOUR)
  f.state.installed = 'other'
  expect((await f.watch.tick()).running).toBe(false)
  expect(f.state.repairs).toBe(0)
  expect(f.state.alerts).toEqual([])
  const r = await f.watch.fix()
  expect(r.error).toContain('another home')
  expect(f.state.repairs).toBe(0)
})

test('the Fix button may install when a never-started home has no job installed, not when another home has', async () => {
  const f = await fixture(null)
  f.state.installed = 'none'
  expect((await f.watch.fix()).did).toBe('LaunchAgent loaded')
  expect(f.state.repairs).toBe(1)
})

test('a source checkout (launcher not installed) never repairs by itself', async () => {
  const home = await mkdtemp('/tmp/sya-bg-')
  let repairs = 0
  const watch = createBackgroundWatch({ seeyouraiHome: home, now: () => T0, lastAt: () => T0 - 27 * HOUR, launcherInstalled: false, installed: async () => 'this', repair: async () => { repairs++; return 'x' }, settle: async () => {} })
  expect((await watch.tick()).running).toBe(false)
  expect(repairs).toBe(0)
})

test('a repair that did not help is not repeated for an hour', async () => {
  const f = await fixture(27 * HOUR)
  f.state.repairFixes = false
  await f.watch.tick()
  expect(f.state.repairs).toBe(1)
  for (let i = 0; i < 59; i++) { f.advance(60_000); await f.watch.tick() }
  expect(f.state.repairs).toBe(1)
  f.advance(2 * 60_000); await f.watch.tick()
  expect(f.state.repairs).toBe(2)
})

test('installedTickServes names the home the installed job serves', async () => {
  const { installedTickServes } = await import('../src/commands/background-watch.ts')
  const home = await mkdtemp('/tmp/sya-bg-')
  const mine = join(home, 'mine')
  const cron = (h: string | null) => async () => ['# >>> SEEYOURAI TICK (managed by seeyourai; do not edit) >>>', ...(h ? [`SEEYOURAI_HOME=${h}`] : []), '* * * * * /x/seeyourai tick', '# <<< SEEYOURAI TICK <<<'].join('\n')
  const o = { platform: 'linux' as const, home }
  expect(await installedTickServes(mine, { ...o, crontab: async () => '' })).toBe('none')
  expect(await installedTickServes(mine, { ...o, crontab: cron(mine) })).toBe('this')
  expect(await installedTickServes(mine, { ...o, crontab: cron(join(home, 'other')) })).toBe('other')
  expect(await installedTickServes(join(home, '.seeyourai'), { ...o, crontab: cron(null) })).toBe('this')
  expect(await installedTickServes(mine, { ...o, crontab: cron(null) })).toBe('other')
})

async function daemonOnly(o: { repairFixes?: boolean; ranBefore?: boolean } = {}) {
  const home = await mkdtemp('/tmp/sya-bg-')
  let clock = T0
  const st = { source: 'daemon' as 'daemon' | 'job' | 'both', repairs: 0, alerts: [] as string[], fixes: o.repairFixes ?? true }
  const watch = createBackgroundWatch({
    seeyouraiHome: home, now: () => clock, lastAt: () => clock - 1000, source: () => st.source,
    jobRanBefore: () => o.ranBefore ?? true,
    repair: async () => { st.repairs++; if (st.fixes) st.source = 'both'; return 'LaunchAgent loaded' },
    alert: async t => { st.alerts.push(t); return true }, installed: async () => 'this', settle: async () => {},
  })
  return { watch, st, advance: (ms: number) => { clock += ms } }
}

test('only the daemon ticking for longer than the stale window: the missing job is repaired once, no alert', async () => {
  const f = await daemonOnly()
  await f.watch.tick()
  expect(f.st.repairs).toBe(0)
  f.advance(5 * 60_000)
  await f.watch.tick()
  expect(f.st.repairs).toBe(1)
  expect(f.st.alerts).toEqual([])
  await f.watch.tick()
  expect(f.st.repairs).toBe(1)
})

test('a repair that works but whose first job tick lands 70 s later sends no alert', async () => {
  const f = await daemonOnly({ repairFixes: false })
  await f.watch.tick(); f.advance(5 * 60_000); await f.watch.tick()
  expect(f.st.repairs).toBe(1)
  f.advance(5_000); await f.watch.tick()
  f.advance(65_000); f.st.source = 'both'; await f.watch.tick()
  for (let i = 0; i < 10; i++) { f.advance(60_000); await f.watch.tick() }
  expect(f.st.alerts).toEqual([])
  expect(f.st.repairs).toBe(1)
})

test('legacy machine: only the old last_tick stamp exists, the installed job still gets repaired', async () => {
  const home = await mkdtemp('/tmp/sya-bg-')
  await mkdir(join(home, '.watchdog'), { recursive: true })
  await Bun.write(join(home, '.watchdog', 'last_tick'), '2026-01-01T00:00:00Z\n')
  let clock = T0
  let repairs = 0
  const watch = createBackgroundWatch({
    seeyouraiHome: home, now: () => clock, lastAt: () => clock - 1000, source: () => 'daemon',
    repair: async () => { repairs++; return 'x' }, installed: async () => 'this', settle: async () => {},
  })
  await watch.tick(); clock += 5 * 60_000; await watch.tick()
  expect(repairs).toBe(1)
})

test('daemon-only repair that does not help: one alert after the stale window, backoff for an hour, one alert a day', async () => {
  const f = await daemonOnly({ repairFixes: false })
  await f.watch.tick(); f.advance(5 * 60_000); await f.watch.tick()
  expect(f.st.repairs).toBe(1)
  expect(f.st.alerts.length).toBe(0)
  f.advance(5 * 60_000); await f.watch.tick()
  expect(f.st.alerts.length).toBe(1)
  for (let i = 0; i < 54; i++) { f.advance(60_000); await f.watch.tick() }
  expect(f.st.repairs).toBe(1)
  f.advance(2 * 60_000); await f.watch.tick()
  expect(f.st.repairs).toBe(2)
  expect(f.st.alerts.length).toBe(1)
})

test('daemon and job both ticking, or the daemon just started: nothing is repaired', async () => {
  const f = await daemonOnly()
  f.st.source = 'both'
  await f.watch.tick(); f.advance(10 * 60_000); await f.watch.tick()
  expect(f.st.repairs).toBe(0)
  const g = await daemonOnly()
  await g.watch.tick(); g.advance(4 * 60_000); await g.watch.tick()
  expect(g.st.repairs).toBe(0)
  const h = await daemonOnly({ ranBefore: false })
  await h.watch.tick(); h.advance(10 * 60_000); await h.watch.tick()
  expect(h.st.repairs).toBe(0)
})

test('which copies may repair by themselves: a release binary, an installed launcher, never a checkout', async () => {
  const root = await mkdtemp('/tmp/sya-bg-')
  expect(isInstalledCopy(root, null)).toBe(false)
  // A release binary's runtime folder has no bin/seeyourai.
  expect(isInstalledCopy(root, '/opt/sya/seeyourai')).toBe(true)
  await mkdir(join(root, 'bin'))
  await writeFile(join(root, 'bin', 'seeyourai'), '')
  expect(isInstalledCopy(root, null)).toBe(true)
  await mkdir(join(root, '.git'))
  expect(isInstalledCopy(root, null)).toBe(false)
})
