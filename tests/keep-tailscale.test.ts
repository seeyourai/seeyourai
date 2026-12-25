// "Keep Tailscale connected" (src/keep-tailscale): when it reconnects, when it leaves the owner's choice alone, and what it says.
// Tailscale here is made up, and so is the clock: nothing asks or changes the one of the computer the tests run on.

import { describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdtempSync } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import type { RouteCtx } from '../src/access/require.ts'
import { classifyRoute } from '../src/access/scope-policy.ts'
import { runTailscale } from '../src/cli/tailscale-cli.ts'
import { gatherActivity } from '../src/commands/activity.ts'
import { keepTailscaleRoute } from '../src/keep-tailscale/app.ts'
import { chooseKeep, keepSetting, keepTailscaleStatus, reconnectedAt } from '../src/keep-tailscale/index.ts'
import { type KeeperDeps, keepOnce, START_MS } from '../src/keep-tailscale/keeper.ts'
import { appRun, look, realParts, switchOn } from '../src/keep-tailscale/tailscale.ts'
import { type KeepTailscale, keepFromWords } from '../src/keep-tailscale/view.ts'
import { computerSettingsPath, readComputerSettings, writeComputerSetting } from '../src/lib/bot/own-responsibility.ts'
import { machineWatchdogDir } from '../src/lib/core/clock-stamp.ts'
import type { ProcRow } from '../src/lib/core/proc.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { commandProof, createWorkerCommandService, describeCommand, parseWorkerInfo, WORKER_EXTRA_COMMANDS, type WorkerInfo } from '../src/workers/worker-commands.ts'
import { runManagementCommand } from '../src/workers/worker-manage.ts'
import { loadPrimary, primaryPath } from '../src/workers/worker-primary.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'

const MIN = 60_000
const APP = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
const row = (o: Partial<ProcRow>): ProcRow => ({ pid: 500, ppid: 1, pgid: 500, stat: 'S', start: 0, command: APP, ...o })

/** A computer with a made-up Tailscale, whose app started `age` ago. */
function computer(o: { keep?: KeepTailscale; age?: number; on?: boolean; home?: string } = {}) {
  const home = o.home ?? mkdtempSync('sya-keep-')
  if (o.keep) chooseKeep(home, o.keep)
  const c = {
    home, t: 1_800_000_000_000, here: true, running: true, pid: 500, startedAt: 0,
    want: o.on ?? false, loggedOut: false, state: null as string | null,
    /** What `tailscale up` does. */
    up: 'connects' as 'connects' | 'hangs' | 'refused' | 'denied',
    reachable: true, ran: [] as string[], ups: 0, told: [] as string[], triedToTell: 0, logged: [] as string[],
    onUp: () => {},
  }
  c.startedAt = c.t - (o.age ?? MIN)
  const stateNow = () => c.state ?? (c.loggedOut ? 'NeedsLogin' : c.want ? 'Running' : 'Stopped')
  const d: KeeperDeps = {
    home, computer: 'demo-host', platform: 'darwin',
    command: () => c.here ? ['tailscale'] : null,
    processes: async () => c.running ? [row({ pid: c.pid, start: c.startedAt }), row({ pid: 900, start: c.t, command: `${APP} status --json` })] : [],
    run: async cmd => {
      const line = cmd.slice(1).join(' ')
      c.ran.push(line)
      if (line === 'debug prefs') return { code: 0, stdout: JSON.stringify({ WantRunning: c.want, LoggedOut: c.loggedOut, RouteAll: true }), stderr: '' }
      if (line === 'status --json --peers=false') return { code: 0, stdout: JSON.stringify({ BackendState: stateNow(), HaveNodeKey: true }), stderr: '' }
      if (line !== 'up') throw new Error(`not a command it may run: ${line}`)
      c.ups++
      c.onUp()
      if (c.up === 'refused') return { code: 1, stdout: '', stderr: 'backend error: something else' }
      if (c.up === 'denied') return { code: 1, stdout: '', stderr: "Access denied: prefs write access denied\n\nUse 'sudo tailscale up'." }
      c.want = true
      if (c.up === 'hangs') { c.state = 'Starting'; c.t += 30_000; return { code: 137, stdout: '', stderr: '' } }
      return { code: 0, stdout: '', stderr: '' }
    },
    tell: async text => { c.triedToTell++; if (c.reachable) c.told.push(text); return c.reachable },
    log: l => { c.logged.push(l) }, now: () => c.t, sleep: async ms => { c.t += ms },
  }
  /** Looks once a minute, `n` times. */
  const minutes = async (n: number) => { for (let i = 0; i < n; i++) { const began = c.t; await keepOnce(d); c.t = Math.max(began + MIN, c.t) } }
  /** The app starts again (a restart, or its own update), switched off or on. */
  const restartApp = (on: boolean) => { c.pid++; c.startedAt = c.t; c.want = on; c.state = null }
  const disconnect = () => { c.want = false; c.state = null }
  return Object.assign(c, { d, minutes, restartApp, disconnect })
}

describe('after a restart', () => {
  const keep = 'after-restart' as const

  test('came back switched off: reconnected with a bare `up`, one log line, one line in the activity feed, no message', async () => {
    const c = computer({ keep })
    await c.minutes(5)
    expect(c.ups).toBe(1)
    expect(new Set(c.ran)).toEqual(new Set(['debug prefs', 'status --json --peers=false', 'up']))
    expect(c.logged).toEqual(['Tailscale was switched off on this computer: reconnected it'])
    expect(c.told).toEqual([])
    const feed = await gatherActivity({ hasSession: async () => false, seeyouraiHome: c.home, now: new Date(c.t), claudeProjectsDir: join(c.home, 'none') })
    expect(feed.events.map(e => [e.kind, e.bot, e.text])).toEqual([['system', '', 'Tailscale was switched off on this computer: reconnected it']])
    expect((await keepTailscaleStatus(c.home, c.d)).last).toEqual({ at: reconnectedAt(c.home)[0]!, ok: true })
  })

  test('came back on: nothing is done', async () => {
    const c = computer({ keep, on: true })
    await c.minutes(20)
    expect([c.ups, c.logged, c.told]).toEqual([0, [], []])
  })

  test('off, but the app has run for over 15 minutes: the owner\'s choice, it is only looked at', async () => {
    const c = computer({ keep, age: START_MS })
    await c.minutes(3)
    expect([c.ups, c.told, c.logged]).toEqual([0, [], []])
    const just = computer({ keep, age: START_MS - 1000 })
    await just.minutes(1)
    expect(just.ups).toBe(1)
  })

  test('connected and then switched off inside the 15 minutes: stays off, also after the service itself restarted', async () => {
    const c = computer({ keep, on: true })
    await c.minutes(2)
    c.disconnect()
    await c.minutes(3)
    expect([c.ups, c.told]).toEqual([0, []])
    // The same after a reconnect of its own.
    const own = computer({ keep })
    await own.minutes(1)
    own.disconnect()
    await own.minutes(5)
    expect([own.ups, own.told]).toEqual([1, []])
  })

  test('switched off by hand: stays off over later starts too, until it is connected again', async () => {
    const c = computer({ keep, on: true })
    await c.minutes(60)
    c.disconnect()
    await c.minutes(60)
    for (let i = 0; i < 3; i++) { c.restartApp(false); await c.minutes(20) }
    expect([c.ups, c.told]).toEqual([0, []])
    c.want = true
    await c.minutes(2)
    c.restartApp(false)
    await c.minutes(2)
    expect(c.ups).toBe(1)
  })

  test('off for the last look or two before a restart is the shutdown, not the owner: reconnected', async () => {
    for (const looks of [1, 2]) {
      const c = computer({ keep, on: true })
      await c.minutes(60)
      c.disconnect()
      await c.minutes(looks)
      c.restartApp(false)
      await c.minutes(2)
      expect([looks, c.ups]).toEqual([looks, 1])
    }
  })

  test('connected for a moment at its start and then off: the start\'s doing, not the owner\'s', async () => {
    const c = computer({ keep, on: true })
    await c.minutes(60)
    for (let start = 1; start <= 3; start++) {
      // The look comes while the app has just written "on"; it writes "off" right after.
      c.restartApp(true)
      c.startedAt = c.t - 500
      await keepOnce(c.d)
      c.disconnect()
      c.t += MIN
      await c.minutes(3)
      expect([start, c.ups, c.want]).toEqual([start, start, true])
    }
  })

  test('an account without a name: never switched on, and the owner is told', async () => {
    for (const mode of ['always', 'after-restart'] as const) {
      const c = computer({ keep: mode })
      const run = c.d.run
      c.d.run = async (cmd, o) => cmd.includes('prefs') ? { code: 0, stderr: '', stdout: JSON.stringify({ WantRunning: false, LoggedOut: false, Config: { UserProfile: { LoginName: '' } } }) } : run(cmd, o)
      await c.minutes(10)
      expect([c.ups, c.told]).toEqual([0, [expect.stringContaining('does not say which account it uses')]])
    }
  })

  test('a start it could not mend is not "by hand": the next start is tried again', async () => {
    const c = computer({ keep })
    c.up = 'refused'
    await c.minutes(60)
    c.up = 'connects'
    c.restartApp(false)
    await c.minutes(2)
    expect([c.ups, c.want]).toEqual([4, true])
  })

  test('signed out: never a sign-in, one message', async () => {
    const c = computer({ keep })
    c.loggedOut = true
    await c.minutes(30)
    expect(c.ups).toBe(0)
    expect(c.told).toEqual([expect.stringContaining('demo-host is signed out')])
  })

  test('a key that ran out: `up` would start a sign-in, so it is not run', async () => {
    const c = computer({ keep })
    c.state = 'NeedsLogin'
    await c.minutes(5)
    expect([c.ups, c.told.length]).toEqual([0, 1])
  })

  test('"logged out" while it is still starting is not believed', async () => {
    const c = computer({ keep, age: 1000 })
    c.loggedOut = true
    await c.minutes(1)
    c.loggedOut = false
    await c.minutes(3)
    expect([c.ups, c.told]).toEqual([1, []])
  })

  for (const [up, says] of [['refused', 'refused to be switched on'], ['denied', 'seeyourai may not switch it on'], ['hangs', 'has not connected']] as const) {
    test(`${up}: three tries at most and one message`, async () => {
      const c = computer({ keep })
      c.up = up
      for (let i = 0; i < 30; i++) { await c.minutes(1); if (up === 'hangs') c.disconnect() }
      expect(c.ups).toBe(3)
      expect(c.told).toEqual([expect.stringContaining(says)])
      expect(c.logged).toHaveLength(3)
    })
  }

  test('on Linux without the right, the message says how to give it', async () => {
    const c = computer({ keep })
    c.up = 'denied'
    await keepOnce({ ...c.d, platform: 'linux' })
    expect(c.told[0]).toContain('sudo tailscale set --operator=$USER')
    expect((await keepTailscaleStatus(c.home, c.d)).last).toMatchObject({ ok: false, why: 'no-permission' })
  })

  test('the app is not up yet, then up', async () => {
    const c = computer({ keep })
    c.running = false
    await c.minutes(3)
    expect([c.ran, c.told]).toEqual([[], []])
    c.running = true
    c.startedAt = c.t
    await c.minutes(2)
    expect(c.ups).toBe(1)
  })

  test('the app starts again later (its own update): a new start, with its own tries and its own message', async () => {
    const c = computer({ keep, on: true })
    await c.minutes(600)
    c.restartApp(false)
    await c.minutes(2)
    expect(c.ups).toBe(1)
    c.up = 'refused'
    c.restartApp(false)
    await c.minutes(20)
    c.restartApp(false)
    await c.minutes(20)
    expect([c.ups, c.told.length]).toEqual([7, 2])
  })

  test('a message that cannot be sent yet (no internet after a power cut) is sent later, past the 15 minutes too', async () => {
    const c = computer({ keep })
    Object.assign(c, { up: 'refused', reachable: false })
    await c.minutes(20)
    expect([c.told, c.triedToTell]).toEqual([[], 4]) // after 0, 1, 3 and 8 minutes
    c.reachable = true
    await c.minutes(20)
    expect([c.told.length, c.ups]).toEqual([1, 3])
  })
})

describe('always', () => {
  const keep = 'always' as const

  test('an old app, switched off by whoever: on again at the next look, every time', async () => {
    const c = computer({ keep, on: true, age: 90 * 24 * 60 * MIN })
    await c.minutes(3)
    for (let i = 1; i <= 5; i++) {
      c.disconnect()
      await c.minutes(1)
      expect([c.ups, c.want]).toEqual([i, true])
      await c.minutes(2)
    }
    expect(c.told).toEqual([])
  })

  test('after failures it waits 1, 2, 5, 15 and then every 15 minutes, and never gives up; one message, and one when it is back', async () => {
    const c = computer({ keep, age: 24 * 60 * MIN })
    c.up = 'refused'
    const at: number[] = []
    const from = c.t
    c.onUp = () => { at.push((c.t - from) / MIN) }
    await c.minutes(24 * 60)
    expect(at.slice(0, 7)).toEqual([0, 1, 3, 8, 23, 38, 53])
    expect(at.at(-1)).toBeGreaterThan(24 * 60 - 16)
    expect(c.told).toHaveLength(1)
    // The app starting again is the same outage, and is tried as soon as it has settled.
    c.restartApp(false)
    const before = c.ups
    await c.minutes(2)
    expect([c.ups, c.told.length]).toEqual([before + 1, 1])
    c.up = 'connects'
    await c.minutes(20)
    expect(c.told.slice(1)).toEqual(['Tailscale on demo-host is connected again.'])
    // The next outage is a new one: tried at once, told again.
    c.up = 'refused'
    c.disconnect()
    await c.minutes(10)
    expect(c.told).toHaveLength(3)
  })

  test('back by the owner\'s own hand: told once', async () => {
    const c = computer({ keep })
    c.up = 'refused'
    await c.minutes(2)
    c.want = true
    await c.minutes(5)
    expect(c.told).toEqual([expect.stringContaining('refused'), 'Tailscale on demo-host is connected again.'])
  })

  test('nobody heard that it was gone: nobody is told that it is back', async () => {
    const c = computer({ keep })
    Object.assign(c, { up: 'refused', reachable: false })
    await c.minutes(1)
    Object.assign(c, { up: 'connects', reachable: true })
    await c.minutes(5)
    expect([c.told, c.want]).toEqual([[], true])
  })

  test('switched on but no internet: one message, no more `up`, and one when it connects', async () => {
    const c = computer({ keep })
    c.up = 'hangs'
    await c.minutes(30)
    expect([c.ups, c.told.length]).toEqual([1, 1])
    c.state = null
    await c.minutes(2)
    expect(c.told).toHaveLength(2)
  })

  test('signed out: one message, no sign-in', async () => {
    const c = computer({ keep, age: 60 * MIN })
    c.loggedOut = true
    await c.minutes(100)
    expect([c.ups, c.told.length]).toEqual([0, 1])
  })
})

describe('off, and no Tailscale', () => {
  test('off: nothing is asked, done or said, in the middle of an outage too', async () => {
    const c = computer({ keep: 'always' })
    c.up = 'refused'
    await c.minutes(2)
    chooseKeep(c.home, 'off')
    const [ran, told] = [c.ran.length, c.told.length]
    await c.minutes(30)
    expect([c.ran.length, c.told.length, c.want]).toEqual([ran, told, false])
  })

  test('a choice of Off made while it looks acts at once, and disconnects nothing', async () => {
    const c = computer({ keep: 'always' })
    await keepOnce({ ...c.d, run: async (cmd, o) => { const r = await c.d.run(cmd, o); if (cmd.includes('status')) chooseKeep(c.home, 'off'); return r } })
    expect(c.ups).toBe(0)
    const on = computer({ keep: 'always', on: true })
    await on.minutes(1)
    chooseKeep(on.home, 'off')
    await on.minutes(5)
    expect([on.want, on.ups]).toEqual([true, 0])
  })

  test('Off chosen while a try is failing: no message about it', async () => {
    for (const keep of ['always', 'after-restart'] as const) {
      const c = computer({ keep })
      c.up = 'refused'
      c.onUp = () => chooseKeep(c.home, 'off')
      await c.minutes(5)
      expect([c.ups, c.told]).toEqual([1, []])
    }
  })

  test('no Tailscale: nothing runs, is said or is saved; when it is installed later, it is looked at then', async () => {
    const c = computer()
    c.here = false
    await c.minutes(60)
    expect([c.ran, c.told, c.logged, readComputerSettings(c.home)]).toEqual([[], [], [], {}])
    expect(await keepTailscaleStatus(c.home, c.d)).toEqual({ here: false, setting: null, connected: null, last: null })
    Object.assign(c, { here: true, want: true })
    await c.minutes(1)
    expect(keepSetting(c.home)).toBe('after-restart')
  })

  test('a test run never gets the real one', () => {
    expect(process.env.SEEYOURAI_TEST_SANDBOX).toBe('1')
    expect(realParts.command()).toBeNull()
  })
})

describe('the default, when nobody chose', () => {
  test('connected at the first look: "after a restart", saved, whatever comes after', async () => {
    const c = computer({ on: true, age: 24 * 60 * MIN })
    await c.minutes(1)
    expect(keepSetting(c.home)).toBe('after-restart')
    c.disconnect()
    await c.minutes(60)
    expect([keepSetting(c.home), c.ups]).toEqual(['after-restart', 0])
  })

  test('not connected and the app has run for over 15 minutes: "off", saved', async () => {
    const c = computer({ age: START_MS + MIN })
    await c.minutes(1)
    c.want = true
    await c.minutes(3)
    expect([keepSetting(c.home), c.ups, c.told]).toEqual(['off', 0, []])
  })

  test('the first look is right after a bad start: not decided; connected by hand in time, it is "after a restart"', async () => {
    const c = computer()
    await c.minutes(10)
    expect([keepSetting(c.home), readComputerSettings(c.home), c.ups]).toEqual([null, {}, 0])
    c.want = true
    await c.minutes(1)
    expect(keepSetting(c.home)).toBe('after-restart')
    // And then switched off by hand within the same 15 minutes: that was seen, so it stays.
    c.disconnect()
    await c.minutes(2)
    expect(c.ups).toBe(0)
  })

  test('signed out: not decided, however long; connected later, it is "after a restart"', async () => {
    const c = computer({ age: 60 * MIN })
    c.loggedOut = true
    await c.minutes(60)
    expect([keepSetting(c.home), c.ups, c.told]).toEqual([null, 0, []])
    Object.assign(c, { loggedOut: false, want: true })
    await c.minutes(1)
    expect(keepSetting(c.home)).toBe('after-restart')
  })

  test('switched on but not connected yet, or no answer: not decided, however long', async () => {
    const c = computer({ on: true, age: 60 * MIN })
    c.state = 'Starting'
    await c.minutes(30)
    expect(keepSetting(c.home)).toBeNull()
  })

  test('the owner\'s choice is never written over, and survives an update', async () => {
    for (const keep of ['always', 'after-restart', 'off'] as const) {
      const c = computer({ keep, on: keep === 'off', age: 60 * MIN })
      writeComputerSetting(c.home, 'macSigning', true)
      await c.minutes(3)
      // The new release starts on the same home.
      const after = computer({ home: c.home, on: keep === 'off', age: 60 * MIN })
      await after.minutes(3)
      expect(readComputerSettings(c.home)).toEqual({ keepTailscale: keep, macSigning: true })
    }
  })

  test('a word of a newer release, or a damaged settings file, is left alone', async () => {
    const c = computer({ on: true })
    for (const text of ['{"keepTailscale":"weekdays"}', '{"macSigning": tru']) {
      writeFileSync(computerSettingsPath(c.home), text)
      await c.minutes(3)
      expect(readFileSync(computerSettingsPath(c.home), 'utf8')).toBe(text)
    }
    expect(c.ups).toBe(0)
  })
})

describe('what it remembers', () => {
  test('a damaged field counts as not there: it goes on, and the activity feed still reads', async () => {
    const c = computer({ keep: 'always' })
    await c.minutes(1)
    const file = join(machineWatchdogDir(c.home), 'keep-tailscale.json')
    const good = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    for (const bad of [{ nextTryAt: 'never', tries: null }, { nextTryAt: 1e300 }, { run: 7, outage: 'x', last: [] }, { outage: { why: 'constructor', nextTellAt: {} } }, { reconnected: [1e300, -1, 'x', null] }, { last: { at: 'x' } }]) {
      writeFileSync(file, JSON.stringify({ ...good, ...bad }))
      c.disconnect()
      const before = c.ups
      await gatherActivity({ hasSession: async () => false, seeyouraiHome: c.home, now: new Date(c.t), claudeProjectsDir: join(c.home, 'none') })
      await c.minutes(1)
      expect([bad, c.ups, c.want]).toEqual([bad, before + 1, true])
    }
    for (const text of ['[]', 'null', '7', '{']) { writeFileSync(file, text); expect(reconnectedAt(c.home)).toEqual([]) }
  })
})

describe('what is asked of Tailscale', () => {
  test('the app is the one without arguments, not the command line tool', () => {
    expect(appRun([row({ pid: 1, start: 5, command: `${APP} status` }), row({ pid: 2, start: 5, command: `/usr/bin/env TAILSCALE_BE_CLI=1 ${APP}` })])).toBeNull()
    expect(appRun([row({ pid: 1, start: 9, command: `${APP} up` }), row({ pid: 3, start: 5 })])).toEqual({ pid: 3, startedAt: 5 })
    expect(appRun([row({ pid: 4, start: 5, command: '/Volumes/My Disk/Tailscale.app/Contents/MacOS/Tailscale' })])?.pid).toBe(4)
  })

  test('tailscaled: not its ssh sessions, and the system\'s own before one in a container', () => {
    const own = row({ pid: 10, start: 100, command: '/usr/sbin/tailscaled --state=/var/lib/tailscale/tailscaled.state --port=41641' })
    expect(appRun([own, row({ pid: 11, ppid: 10, start: 900, command: '/usr/sbin/tailscaled be-child ssh --uid=1000' })])?.pid).toBe(10)
    expect(appRun([row({ pid: 11, ppid: 1, start: 900, command: '/usr/sbin/tailscaled be-child ssh --uid=1000' })])).toBeNull()
    expect(appRun([own, row({ pid: 12, ppid: 77, start: 900, command: 'tailscaled' })])?.pid).toBe(10)
    expect(appRun([row({ pid: 13, command: 'grep tailscaled' }), row({ pid: 14, start: NaN, command: 'tailscaled' })])).toBeNull()
  })

  test('an answer it cannot read, or a state in between, is not "off"', async () => {
    const say = (prefs: string, status: string) => look({ run: async cmd => ({ code: 0, stderr: '', stdout: cmd.includes('prefs') ? prefs : status }) }, ['tailscale'])
    const off = '{"WantRunning":false,"LoggedOut":false}'
    expect(await say(off, '{"BackendState":"Stopped"}')).toBe('off')
    // An account without a name: an older Tailscale could put its settings back to their defaults on `up`.
    const named = (LoginName: string) => JSON.stringify({ WantRunning: false, LoggedOut: false, Config: { UserProfile: { LoginName } } })
    expect([await say(named('demo@example.com'), '{"BackendState":"Stopped"}'), await say(named(''), '{"BackendState":"Stopped"}')]).toEqual(['off', 'no-account'])
    for (const [p, s] of [['', ''], ['null', '{}'], [off, 'not json'], [off, '{"BackendState":"NoState"}'], [off, '{"BackendState":"Stopped","HaveNodeKey":false}'], ['{}', '{"BackendState":"Stopped"}']] as const) expect(await say(p, s)).toBe('unsure')
    expect(await look({ run: async () => ({ code: 1, stdout: off, stderr: 'failed to connect' }) }, ['tailscale'])).toBe('unsure')
  })

  test('the time limit ends a command that is a script around the real one, as on a Mac', async () => {
    const script = join(mkdtempSync('sya-keep-script-'), 'tailscale')
    writeFileSync(script, '#!/bin/sh\n/bin/sleep 8 "$@"\n')
    chmodSync(script, 0o755)
    const began = Date.now()
    expect((await realParts.run([script], { timeoutMs: 300 })).code).toBeGreaterThan(128)
    expect(Date.now() - began).toBeLessThan(5000)
  })

  test('`up` has no flag at all: with one, Tailscale asks for every other setting too', async () => {
    const seen: string[][] = []
    await switchOn({ run: async cmd => { seen.push(cmd); return { code: 0, stdout: '', stderr: '' } } }, ['/usr/bin/env', 'TAILSCALE_BE_CLI=1', APP])
    expect(seen).toEqual([['/usr/bin/env', 'TAILSCALE_BE_CLI=1', APP, 'up']])
  })
})

describe('seeyourai tailscale', () => {
  const cli = async (args: string[], owner = true) => {
    const c = computer({ on: true })
    const said: string[] = []
    const asked: string[] = []
    const code = await runTailscale(args, { home: c.home, tailscale: c.d, say: l => { said.push(l) }, ownerCheck: async a => { asked.push(a); return owner ? null : 'only the owner may do this' } })
    return { code, said: said.join('\n'), asked, setting: keepSetting(c.home) }
  }

  test('the owner sets each of the three words', async () => {
    for (const [args, keep] of [[['always'], 'always'], [['after-restart'], 'after-restart'], [['After', 'a', 'restart'], 'after-restart'], [['off'], 'off']] as const) {
      expect(await cli([...args])).toMatchObject({ code: 0, setting: keep, asked: [expect.any(String)] })
    }
    expect((await cli(['always'])).said).toContain('To keep it off, run seeyourai tailscale off.')
  })

  test('an agent (anyone who is not the owner) changes nothing; another word is refused', async () => {
    expect(await cli(['off'], false)).toMatchObject({ code: 1, setting: null, said: 'only the owner may do this' })
    for (const bad of [['on'], ['always', 'off'], ['status', 'off']]) expect(await cli(bad)).toMatchObject({ code: 1, setting: null, asked: [] })
    expect(keepFromWords([])).toBeNull()
  })

  test('status asks nobody, and says the setting, Tailscale and the last time', async () => {
    const r = await cli([])
    expect(r).toMatchObject({ code: 0, asked: [], setting: null })
    expect(r.said).toContain('Keep Tailscale connected: not chosen yet')
    expect(r.said).toContain('Tailscale on this computer: connected')
    expect(r.said).toContain('Last time it had to act: never')
  })
})

const OWNER = { access: 'full', via: 'session', scope: 'owner', signIn: true } satisfies RouteCtx
/** Everyone who is not the owner: an agent or a program here, another computer, a lower device, a member, a worker. */
const OTHERS: [string, RouteCtx][] = [
  ['an agent on this computer', { access: 'full', via: 'loopback', signIn: true }], ['another computer', { access: 'host', via: 'host', signIn: true }],
  ['a full device', { ...OWNER, scope: 'full' }], ['a no-terminal phone', { ...OWNER, scope: 'no-terminal' }],
  ['a member', { ...OWNER, scope: 'member' }], ['the network', { access: 'full', via: 'perimeter', signIn: false }],
]

describe('the choice on this computer\'s page', () => {
  const rig = () => {
    const c = computer({ on: true })
    const ask = async (ctx: RouteCtx, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
      const req = new Request('http://127.0.0.1:4300/api/keep-tailscale', { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      const res = (await keepTailscaleRoute(req, new URL(req.url), ctx, { home: c.home, tailscale: c.d }))!
      return { status: res.status, body: await res.json() as Record<string, unknown> }
    }
    return { c, ask }
  }

  test('the owner reads and changes it; nothing is disconnected', async () => {
    const { c, ask } = rig()
    expect(await ask(OWNER)).toEqual({ status: 200, body: { here: true, setting: null, connected: true, last: null, isOwner: true } })
    for (const keep of ['always', 'after-restart', 'off']) expect((await ask(OWNER, { keep })).body).toMatchObject({ setting: keep, connected: true })
    expect(c.ups).toBe(0)
    for (const bad of [{ keep: 'on' }, { keep: true }, {}, null]) expect((await ask(OWNER, bad)).status).toBe(400)
    expect((await ask(OWNER, undefined, 'DELETE')).status).toBe(405)
    expect(keepSetting(c.home)).toBe('off')
  })

  test('nobody else changes it', async () => {
    const { c, ask } = rig()
    for (const [who, ctx] of OTHERS) expect([who, (await ask(ctx, { keep: 'off' })).status]).toEqual([who, 403])
    expect(keepSetting(c.home)).toBeNull()
    expect(classifyRoute('POST', '/api/keep-tailscale')).toBe('owner')
    expect(classifyRoute('GET', '/api/keep-tailscale')).toBe('no-terminal')
  })

  test('without Tailscale there is nothing to choose', async () => {
    const { c, ask } = rig()
    c.here = false
    expect((await ask(OWNER)).body).toMatchObject({ here: false })
    expect((await ask(OWNER, { keep: 'always' })).status).toBe(409)
    expect(readComputerSettings(c.home)).toEqual({})
  })
})

const INFO: WorkerInfo = {
  version: '2026.12.1', os: { platform: 'Linux', release: '6.8', arch: 'x64' }, cpuCores: 4, memory: { totalBytes: 8e9, freeBytes: 4e9 }, disk: null,
  harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [], uptimeSec: 60, collectedAt: 1_800_000_000_000,
}

describe('a worker\'s, from the main computer', () => {
  async function primary() {
    const home = mkdtempSync('sya-keep-primary-')
    const dir = authDir(home)
    const inv = await createInvite(dir, 'demo-linux')
    if (!inv.ok) throw new Error(inv.error)
    const got = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!got.ok) throw new Error(got.error)
    const commands = createWorkerCommandService({ home, authDirPath: dir, log: () => {} })
    const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null })
    const ask = async (keep: unknown, ctx: RouteCtx = OWNER) => {
      const req = new Request('http://127.0.0.1:4300/api/workers/demo-linux/keep-tailscale', { method: 'POST', body: JSON.stringify({ keep }) })
      return (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: home, jobs, identify: async () => null, workerCommands: commands, log: () => {} } as never))!
    }
    return { commands, ask, token: got.worker.tokenHash }
  }

  test('only the owner\'s signed-in session, only a worker that knows it, and exactly the word that was sent', async () => {
    const p = await primary()
    try {
      expect((await p.ask('always')).status).toBe(409) // never reported
      await p.commands.reportInfo('demo-linux', { ...INFO, commands: ['inspect', 'claude-account'] }, p.token)
      const old = await p.ask('always')
      expect([old.status, (await old.json() as { error: string }).error]).toEqual([409, 'demo-linux is on an older release (v2026.12.1) that does not keep Tailscale connected. Update it first: seeyourai worker update demo-linux'])
      await p.commands.reportInfo('demo-linux', { ...INFO, commands: [...WORKER_EXTRA_COMMANDS] }, p.token)
      for (const [who, ctx] of [...OTHERS, ['sign-in is off', { ...OWNER, signIn: false }] as const]) expect([who, (await p.ask('off', ctx)).status]).toEqual([who, 403])
      for (const bad of [undefined, 'on', true]) expect((await p.ask(bad)).status).toBe(400)
      expect(await p.commands.claimNext('demo-linux', p.token, 0)).toBeNull()
      expect((await p.ask('always')).status).toBe(202)
      const offer = (await p.commands.claimNext('demo-linux', p.token, 0))!
      expect(offer).toMatchObject({ kind: 'keep-tailscale', keep: 'always' })
      expect(await p.commands.authorize('demo-linux', p.token, { id: offer.id, kind: 'keep-tailscale', keep: 'off' }, offer.deliveryNonce!)).toBe(false)
      expect(await p.commands.authorize('demo-linux', p.token, { id: offer.id, kind: 'keep-tailscale', keep: 'always' }, offer.deliveryNonce!)).toBe(true)
    } finally { p.commands.close() }
  })

  test('the word is signed, and is in the audit line', () => {
    const proof = (keep: KeepTailscale) => commandProof('e', 'n', { id: 'c-0000000000', kind: 'keep-tailscale', keep }, 'd')
    expect(new Set([proof('always'), proof('after-restart'), proof('off')]).size).toBe(3)
    expect(describeCommand({ kind: 'keep-tailscale', keep: 'off' })).toBe('keep-tailscale off')
  })

  test('a report carries it, also when not decided; a bad one is left out and the rest still reads', () => {
    for (const setting of ['always', null] as const) expect(parseWorkerInfo({ ...INFO, keepTailscale: { setting } })?.keepTailscale).toEqual({ setting })
    for (const keepTailscale of [undefined, null, {}, { setting: 'on' }, 'always']) {
      const read = parseWorkerInfo({ ...INFO, keepTailscale })
      expect(read?.version).toBe('2026.12.1')
      expect(read).not.toHaveProperty('keepTailscale')
    }
  })

  test('the worker changes it when its primary confirms the command, and not otherwise; it reports it with its commands', async () => {
    const c = computer({ on: true, keep: 'after-restart' })
    const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    mkdirSync(join(c.home, 'worker'), { recursive: true })
    writeFileSync(primaryPath(c.home), JSON.stringify({ url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'np', name: 'demo-linux', joinedAt: 0 }))
    const file = (await loadPrimary(c.home))!
    const node = (nodeId: string, ip: string) => ({ nodeId, userId: 'u1', tagged: false, name: nodeId, hostname: nodeId, ips: [ip] })
    const reports: { keepTailscale?: unknown; commands?: string[] }[] = []
    const tell = async (keep: KeepTailscale, confirm: boolean) => {
      const finished: { ok: boolean; error?: string }[] = []
      await runManagementCommand({ id: 'c-0000000001', kind: 'keep-tailscale', keep }, 'a'.repeat(32), file, {
        home: c.home, userHome: c.home, env: {}, botDirs: [], pause: async () => {}, bins: { claude: null }, manage: { tailscale: c.d }, costBuckets: async () => ({}),
        tailnet: { whois: async () => node('np', '127.0.0.1'), status: async () => ({ self: node('nw', '100.64.0.2'), peers: [node('np', '127.0.0.1')] }) },
        fetch: async (url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}'))
          if (url.endsWith('/finish')) { finished.push(body); return Response.json({ ok: true }) }
          if (url.endsWith('/info')) { reports.push(body.info ?? body); return Response.json({ ok: true }) }
          return confirm ? Response.json({ proof: commandProof(await digest(file.token), body.nonce, body.command, body.deliveryNonce) }) : Response.json({ error: 'no such command' }, { status: 404 })
        },
      }, () => {})
      return finished
    }
    expect(await tell('off', false)).toMatchObject([{ ok: false, error: 'authorization_failed' }])
    expect(keepSetting(c.home)).toBe('after-restart')
    expect(await tell('off', true)).toMatchObject([{ ok: true }])
    expect([keepSetting(c.home), c.want, c.ups]).toEqual(['off', true, 0])
    expect(reports).toMatchObject([{ keepTailscale: { setting: 'off' }, commands: expect.arrayContaining(['keep-tailscale']) }])
    c.here = false
    expect(await tell('always', true)).toMatchObject([{ ok: false, error: 'tailscale_missing' }])
    expect(keepSetting(c.home)).toBe('off')
  })
})

describe('the select', () => {
  // Imported by a computed name: a browser file, outside the test tsconfig's libs.
  const ui = (f: string) => import(`../src/ui/${f}`)
  const html = async (part: string, props: Record<string, unknown>) => renderToStaticMarkup(createElement((await ui('components/KeepTailscale.tsx'))[part], props))
  const worker = (info: object | null) => ({ worker: { name: 'demo-linux', info: info && { ...INFO, ...info } }, isOwner: true, onChanged: () => {} })

  test('the line under it says what it does and how to keep Tailscale off', async () => {
    const line = async (value: KeepTailscale | null) => await html('KeepTailscaleChoice', { value, disabled: false, onChoose: () => {} })
    expect(await line('always')).toContain('To keep it off, choose Off here.')
    expect(await line('after-restart')).toContain('Reconnects Tailscale if it comes back switched off after a restart.')
    expect(await line('off')).toContain('disconnects nothing')
    expect(await line(null)).toContain('Not chosen yet')
  })

  test('a worker that reports it has it; one on an older release, without Tailscale or never heard from has none', async () => {
    expect(await html('WorkerKeepTailscale', worker({ keepTailscale: { setting: 'always' } }))).toContain('Keep Tailscale connected')
    for (const info of [{}, null]) expect(await html('WorkerKeepTailscale', worker(info))).toBe('')
    const seen = await html('WorkerKeepTailscale', { ...worker({ keepTailscale: { setting: 'always' } }), isOwner: false })
    expect(seen).toContain('disabled')
  })
})
