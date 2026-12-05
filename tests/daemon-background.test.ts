// The dashboard as a background process, where it has no service: a container, WSL without
// systemd, a minimal VM. Every collaborator is injected: no process is started or signalled,
// no port is asked and nothing waits on a clock.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backgroundPid, daemonPidFile, startBackground, stopBackground, type BackgroundDeps } from '../src/commands/daemon-background.ts'
import { daemonAction, daemonHow, type DaemonActionDeps } from '../src/commands/daemon-service.ts'
import { NO_USER_SYSTEMD, userServicesUp } from '../src/lib/system/service-manager.ts'
import type { DaemonUnit } from '../src/lib/system/daemon-unit.ts'

let home: string
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'syai-bg-')) })
afterEach(() => rmSync(home, { recursive: true, force: true }))

/** A pretend process table: what was started, what is alive, what answers. */
function fake(o: { answers?: boolean; startsAnswering?: boolean; diesAtOnce?: boolean } = {}) {
  const t = { spawned: [] as { cmd: string[]; log: string }[], alive: new Set<number>(), killed: [] as number[], answering: o.answers ?? false, pauses: 0 }
  const deps: BackgroundDeps = {
    spawn: (cmd, log) => {
      t.spawned.push({ cmd, log })
      const pid = 1000 + t.spawned.length
      if (!o.diesAtOnce) t.alive.add(pid)
      return pid
    },
    alive: pid => t.alive.has(pid),
    isDaemon: async pid => t.alive.has(pid),
    kill: pid => { t.killed.push(pid); t.alive.delete(pid); t.answering = false },
    running: async () => t.answering,
    // The dashboard comes up on the second look.
    pause: async () => { t.pauses++; if (o.startsAnswering !== false && t.alive.size) t.answering = true },
    tries: 5,
  }
  return { t, deps }
}

describe('startBackground', () => {
  test('starts `internal daemon` on the port, writes its pid, and waits until it answers', async () => {
    const { t, deps } = fake()
    const pid = await startBackground({ home, selfRun: ['/x/seeyourai'], port: 4300, wait: true }, deps)
    expect(t.spawned).toEqual([{ cmd: ['/x/seeyourai', 'internal', 'daemon', '--port', '4300'], log: join(home, '.watchdog', 'daemon.log') }])
    expect(readFileSync(daemonPidFile(home), 'utf8').trim()).toBe(String(pid))
    expect(t.pauses).toBe(1)
  })

  test('one that exits at once is reported with where its output is', async () => {
    const { deps } = fake({ diesAtOnce: true })
    await expect(startBackground({ home, selfRun: ['/x/seeyourai'], port: 4300, wait: true }, deps)).rejects.toThrow(join(home, '.watchdog', 'daemon.log'))
  })

  test('one that never answers is given up on', async () => {
    const { t, deps } = fake({ startsAnswering: false })
    await expect(startBackground({ home, selfRun: ['/x/seeyourai'], port: 4300, wait: true }, deps)).rejects.toThrow('did not start')
    expect(t.pauses).toBe(5)
  })
})

describe('backgroundPid and stopBackground', () => {
  const pidfile = (text: string) => { mkdirSync(join(home, '.watchdog'), { recursive: true }); writeFileSync(daemonPidFile(home), text) }
  test('only a live dashboard counts: not a dead pid, a reused one, or garbage', async () => {
    const { deps } = fake()
    expect(await backgroundPid(home, deps)).toBeNull()
    for (const text of ['1234\n', 'nonsense', '-1']) {
      pidfile(text)
      expect(await backgroundPid(home, deps)).toBeNull()
    }
    expect(await backgroundPid(home, { alive: () => true, isDaemon: async () => false })).toBeNull()
    expect(await backgroundPid(home, { alive: () => true, isDaemon: async () => true })).toBeNull() // '-1' is not a pid
    pidfile('77\n')
    expect(await backgroundPid(home, { alive: () => true, isDaemon: async () => true })).toBe(77)
  })

  test('stop ends it and removes the pid file; a stale one is just removed', async () => {
    const { t, deps } = fake()
    const pid = await startBackground({ home, selfRun: ['/x/seeyourai'], port: 4300, wait: true }, deps)
    expect(await stopBackground(home, deps)).toBe(pid)
    expect(t.killed).toEqual([pid])
    expect(existsSync(daemonPidFile(home))).toBe(false)
    pidfile('99\n')
    expect(await stopBackground(home, deps)).toBeNull()
    expect(t.killed).toEqual([pid])
    expect(existsSync(daemonPidFile(home))).toBe(false)
  })
})

describe('daemonHow', () => {
  const ours: DaemonUnit = { whose: 'ours', file: '/u/seeyourai-daemon.service', port: 4300, why: '' }
  test('a service when it is installed and the service manager answers', async () => {
    expect(await daemonHow({ unit: ours, servicesUp: async () => true })).toEqual({ how: 'service' })
  })
  test('a background process with no systemd --user, installed or not; or with no service installed', async () => {
    expect(await daemonHow({ unit: ours, servicesUp: async () => false })).toEqual({ how: 'background', why: NO_USER_SYSTEMD })
    expect(await daemonHow({ unit: { ...ours, file: null }, servicesUp: async () => false })).toEqual({ how: 'background', why: NO_USER_SYSTEMD })
    expect(await daemonHow({ unit: { ...ours, file: null }, servicesUp: async () => true })).toMatchObject({ how: 'background', why: expect.stringContaining('not installed as a service') })
  })
  test("another home's service is left to the service path, which refuses it", async () => {
    expect(await daemonHow({ unit: { ...ours, whose: 'other', why: 'theirs' }, servicesUp: async () => false })).toEqual({ how: 'service' })
  })
  test('a home of its own with no service file (a custom SEEYOURAI_HOME) runs in the background, not through a service', async () => {
    const custom: DaemonUnit = { whose: 'other', file: null, port: null, why: 'This harness home (/h) has no dashboard service.' }
    expect(await daemonHow({ unit: custom, servicesUp: async () => false })).toEqual({ how: 'background', why: NO_USER_SYSTEMD })
    expect(await daemonHow({ unit: custom, servicesUp: async () => true })).toMatchObject({ how: 'background', why: expect.stringContaining('not installed as a service') })
  })
})

describe('daemonAction', () => {
  const action = (how: Awaited<ReturnType<typeof daemonHow>>, f = fake()) => {
    const asked: string[] = []
    const d: DaemonActionDeps = {
      how: async () => how,
      service: async a => { asked.push(a); return `daemon ${a} → seeyourai-daemon (systemd --user)` },
      background: f.deps, home, selfRun: ['/x/seeyourai'], port: 4300,
    }
    return { d, asked, t: f.t }
  }
  const bg = { how: 'background', why: NO_USER_SYSTEMD } as const

  test('with a service: the service manager does it', async () => {
    const { d, asked, t } = action({ how: 'service' })
    expect(await daemonAction('start', d)).toBe('daemon start → seeyourai-daemon (systemd --user)')
    expect(asked).toEqual(['start'])
    expect(t.spawned).toEqual([])
  })

  test('with a service: a background one that holds the port is stopped first', async () => {
    const { d, t } = action({ how: 'service' })
    const pid = await startBackground({ home, selfRun: ['/x/seeyourai'], port: 4300, wait: true }, d.background)
    expect(await daemonAction('start', d)).toContain(`stopped the background dashboard, pid ${pid}`)
    expect(t.killed).toEqual([pid])
  })

  test('with no systemd --user: start runs it in the background and says why and what keeps it up', async () => {
    const { d, asked, t } = action(bg)
    const said = await daemonAction('start', d)
    expect(said).toMatch(/^daemon start → a background process \(pid 1001\) at http:\/\/localhost:4300/)
    expect(said).toContain('no working systemd --user')
    expect(said).toContain('every-minute tick')
    expect(asked).toEqual([])
    expect(t.spawned).toHaveLength(1)
    // Started again, it is already running.
    expect(await daemonAction('start', d)).toBe('daemon: already running at http://localhost:4300')
    expect(t.spawned).toHaveLength(1)
  })

  test('with no systemd --user: stop and restart act on its pid', async () => {
    const { d, t } = action(bg)
    await daemonAction('start', d)
    expect(await daemonAction('restart', d)).toContain('daemon restart → a background process (pid 1002)')
    expect(t.killed).toEqual([1001])
    expect(await daemonAction('stop', d)).toContain('stopped the background dashboard (pid 1002)')
    expect(await daemonAction('stop', d)).toBe('daemon: not running; nothing to stop')
  })

  test('a dashboard it did not start is never killed: stop says how to find it', async () => {
    const { d, t } = action(bg, fake({ answers: true }))
    await expect(daemonAction('stop', d)).rejects.toThrow('lsof -nP -iTCP:4300')
    expect(t.killed).toEqual([])
  })
})

describe('userServicesUp', () => {
  test('launchd always; systemd --user only when it answers', async () => {
    const exec = (code: number) => async () => ({ code, stdout: '', stderr: code ? 'Failed to connect to user scope bus' : '' })
    expect(await userServicesUp({ platform: 'darwin', exec: exec(1) })).toBe(true)
    expect(await userServicesUp({ platform: 'linux', exec: exec(0) })).toBe(true)
    expect(await userServicesUp({ platform: 'linux', exec: exec(1) })).toBe(false)
    expect(await userServicesUp({ platform: 'linux', exec: exec(127) })).toBe(false) // no systemctl at all
    expect(await userServicesUp({ platform: 'win32', exec: exec(0) })).toBe(false)
  })
})
