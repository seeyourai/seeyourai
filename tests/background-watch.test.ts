import { expect, test } from 'bun:test'
import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { backgroundRoutes } from '../src/service/background-routes.ts'
import { BACKGROUND_ALERT_EVERY_MS, createBackgroundWatch, describeBackground, isInstalledCopy } from '../src/service/background-watch.ts'
import { sameTogether } from '../src/brain-care/inbox-doctor.ts'
import type { MachineCheck } from '../src/commands/machine-check.ts'
import type { RouteCtx } from '../src/access/require.ts'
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
  const state = { stamp: null as number | null, repairs: 0, alerts: [] as string[], repairFails: false }
  const watch = createBackgroundWatch({
    seeyouraiHome: home,
    now: () => clock,
    lastAt: () => state.stamp ?? (lastAgo === null ? null : T0 - lastAgo),
    repair: async () => {
      state.repairs++
      if (state.repairFails) throw new Error('the service could not be installed')
      return 'installed the dashboard as a service'
    },
    alert: async t => { state.alerts.push(t); return true },
  })
  return { home, watch, state, advance: (ms: number) => { clock += ms } }
}

test('the stamp the job leaves in a temp home is what the watch reads', async () => {
  const { home } = await fixture(27 * HOUR)
  const { lastTickAt } = await import('../src/lib/core/clock-stamp.ts')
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

test('stale: nothing is put back by itself; one alert, then one a day', async () => {
  const f = await fixture(27 * HOUR)
  const s = await f.watch.tick()
  expect(f.state.repairs).toBe(0)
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

test('a missing job is not put back: the daemon alone ticking is running, no banner, no alert', async () => {
  const home = await mkdtemp('/tmp/sya-bg-')
  let repairs = 0
  const alerts: string[] = []
  const watch = createBackgroundWatch({ seeyouraiHome: home, now: () => T0, lastAt: () => T0 - 1000, source: () => 'daemon', repair: async () => { repairs++; return 'x' }, alert: async t => { alerts.push(t); return true } })
  expect(await watch.tick()).toMatchObject({ running: true, source: 'daemon', message: null })
  expect(describeBackground(T0 - 1000, T0, 'daemon').message).toBeNull()
  expect(repairs).toBe(0)
  expect(alerts).toEqual([])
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
  expect(await ok!.json()).toMatchObject({ ok: true, did: 'installed the dashboard as a service' })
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

test('a temp home that never ticked never alerts', async () => {
  const f = await fixture(null)
  const s = await f.watch.tick()
  expect(s.running).toBe(false)
  expect(s.message).toContain('never started')
  expect(f.state.repairs).toBe(0)
  expect(f.state.alerts).toEqual([])
})

test('the Fix button runs the repair, and a failure is reported, not thrown', async () => {
  const f = await fixture(27 * HOUR)
  expect((await f.watch.fix()).did).toBe('installed the dashboard as a service')
  f.state.repairFails = true
  expect((await f.watch.fix()).error).toBe('the service could not be installed')
})

test('a source checkout (launcher not installed) never alerts', async () => {
  const home = await mkdtemp('/tmp/sya-bg-')
  const alerts: string[] = []
  const watch = createBackgroundWatch({ seeyouraiHome: home, now: () => T0, lastAt: () => T0 - 27 * HOUR, launcherInstalled: false, repair: async () => 'x', alert: async t => { alerts.push(t); return true } })
  expect((await watch.tick()).running).toBe(false)
  expect(alerts).toEqual([])
})

test('installedTickServes names the home the installed job serves', async () => {
  const { installedTickServes } = await import('../src/service/background-watch.ts')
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
