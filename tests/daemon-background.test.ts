// The dashboard as a background process, where it has no service: a container, WSL without
// systemd, a minimal VM. Every collaborator is injected: no process is started or signalled,
// no port is asked and nothing waits on a clock.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { backgroundPid, claimBackground, daemonPidFile, startBackground, stopBackground, type BackgroundDeps } from '../src/commands/daemon-background.ts'
import { daemonAction, daemonHow, type DaemonActionDeps } from '../src/commands/daemon-service.ts'
import { tryMachineLock } from '../src/lib/system/machine-lock.ts'
import { NO_USER_SYSTEMD, userServicesUp } from '../src/lib/system/service-manager.ts'
import type { DaemonUnit } from '../src/lib/system/daemon-unit.ts'
import { mkdtempSync } from './tmp'

let home: string
/** Locks the pretend processes hold: a real process's go when it dies. */
const held: (() => void)[] = []
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'syai-bg-')) })
afterEach(() => {
  for (const release of held.splice(0)) release()
  rmSync(home, { recursive: true, force: true })
})

const SERVICE_CMD = '/x/seeyourai internal daemon --port 4300'

/**
 * A pretend process table: what was started, what is alive, what answers on the port and
 * whose it is. A started dashboard claims daemon.lock as the real one does (claimBackground,
 * real file locks): at once, when the test says (`later`), or never.
 */
function fake(o: { answers?: boolean; startsAnswering?: boolean; diesAtOnce?: boolean; claims?: 'at-once' | 'later' | 'never' } = {}) {
  const t = {
    spawned: [] as { cmd: string[]; log: string }[],
    alive: new Set<number>(),
    cmd: new Map<number, string>(),
    locks: new Map<number, () => void>(),
    killed: [] as number[],
    answering: o.answers ?? false,
    /** The pid that answers on the port as this home's; null = none, or not ours. */
    owner: null as number | null,
    pauses: 0,
    /** Started, not yet claimed (claims: 'later'). */
    waiting: [] as number[],
  }
  /** What a started dashboard does first: take daemon.lock, or exit. */
  const claim = (pid: number): boolean => {
    const release = claimBackground(home, pid)
    if (!release) {
      t.alive.delete(pid)
      return false
    }
    held.push(release)
    t.locks.set(pid, release)
    return true
  }
  /** Start a pretend process that is not one of ours, e.g. the service's dashboard. */
  const run = (pid: number, cmd: string) => { t.alive.add(pid); t.cmd.set(pid, cmd) }
  const deps: BackgroundDeps = {
    spawn: (cmd, log) => {
      t.spawned.push({ cmd, log })
      const pid = 1000 + t.spawned.length
      t.cmd.set(pid, cmd.join(' '))
      if (o.diesAtOnce) return pid
      t.alive.add(pid)
      if (o.claims === 'later') t.waiting.push(pid)
      else if (o.claims !== 'never') claim(pid)
      return pid
    },
    alive: pid => t.alive.has(pid),
    command: async pid => (t.alive.has(pid) ? t.cmd.get(pid) ?? '' : ''),
    kill: pid => {
      t.killed.push(pid)
      t.alive.delete(pid)
      t.locks.get(pid)?.()
      if (t.owner === pid) { t.owner = null; t.answering = false }
    },
    running: async () => t.answering,
    portPid: async () => (t.answering ? t.owner : null),
    // The one holding daemon.lock comes up on the second look.
    pause: async () => {
      t.pauses++
      const up = [...t.locks.keys()].find(pid => t.alive.has(pid))
      if (o.startsAnswering !== false && up !== undefined) { t.owner = up; t.answering = true }
    },
    tries: 5,
  }
  return { t, deps, claim, run }
}

const start = (deps: BackgroundDeps, wait = true) => startBackground({ home, selfRun: ['/x/seeyourai'], port: 4300, wait }, deps)
const pidInFile = () => readFileSync(daemonPidFile(home), 'utf8').trim()

describe('startBackground', () => {
  test('starts `internal daemon --background` on the port; the process writes its own pid; waits until it answers', async () => {
    const { t, deps } = fake()
    expect(await start(deps)).toEqual({ state: 'started', pid: 1001 })
    expect(t.spawned).toEqual([{ cmd: ['/x/seeyourai', 'internal', 'daemon', '--port', '4300', '--background'], log: join(home, '.watchdog', 'daemon.log') }])
    expect(pidInFile()).toBe('1001')
    expect(t.pauses).toBe(1)
  })

  test('one that exits at once is reported with where its output is', async () => {
    const { deps } = fake({ diesAtOnce: true })
    await expect(start(deps)).rejects.toThrow(join(home, '.watchdog', 'daemon.log'))
  })

  test('one that never answers is given up on', async () => {
    const { t, deps } = fake({ startsAnswering: false })
    await expect(start(deps)).rejects.toThrow('did not start')
    expect(t.pauses).toBe(5)
  })

  test('one that never takes its lock is given up on, even without waiting for it to answer', async () => {
    const { deps } = fake({ claims: 'never' })
    await expect(start(deps, false)).rejects.toThrow('did not start (pid 1001)')
    expect(existsSync(daemonPidFile(home))).toBe(false)
  })
})

// The race: the tick and a command start the dashboard in the same second.
describe('two starters at once', () => {
  test('while one is starting it, the other is told so and starts nothing', async () => {
    const { t, deps, claim } = fake({ claims: 'later' })
    let second: Awaited<ReturnType<typeof start>> | undefined
    // The command starts it; while its process is still coming up, the tick looks.
    const first = start({
      ...deps,
      pause: async () => {
        if (!second) {
          second = await start({ ...deps, pause: async () => {} }, false)
          claim(t.waiting.shift()!)
        }
        await deps.pause()
      },
    })
    expect(await first).toEqual({ state: 'started', pid: 1001 })
    expect(second).toEqual({ state: 'starting', pid: null })
    expect(t.spawned).toHaveLength(1)
    expect(pidInFile()).toBe('1001')
  })

  test('once it holds its lock, a later starter is told it is starting, then running, with its pid', async () => {
    const { t, deps } = fake()
    expect(await start(deps, false)).toEqual({ state: 'started', pid: 1001 })
    expect(await start(deps, false)).toEqual({ state: 'starting', pid: 1001 })
    await deps.pause()
    expect(await start(deps, false)).toEqual({ state: 'running', pid: 1001 })
    expect(t.spawned).toHaveLength(1)
  })

  test('two processes that both got started: only the first to take the lock writes the pid file; the other exits', async () => {
    const first = claimBackground(home, 2001)
    expect(first).not.toBeNull()
    expect(claimBackground(home, 2002)).toBeNull()
    expect(pidInFile()).toBe('2001')
    first!() // it ends: the kernel drops its lock
    const next = claimBackground(home, 2003)
    expect(next).not.toBeNull()
    held.push(next!)
    expect(pidInFile()).toBe('2003')
  })

  test('a starter whose process lost the lock to another reports that one, and leaves its pid file', async () => {
    const { t, deps, claim, run } = fake({ claims: 'later' })
    // Its process is still coming up when one started by an older seeyourai (which took no
    // start lock) takes daemon.lock; then its own finds the lock taken, and exits.
    const r = await start({
      ...deps,
      pause: async () => {
        run(900, '/x/seeyourai internal daemon --port 4300 --background')
        claim(900)
        t.owner = 900
        t.answering = true
        expect(claim(t.waiting.shift()!)).toBe(false)
      },
    })
    expect(r).toEqual({ state: 'running', pid: 900 })
    expect(t.alive.has(1001)).toBe(false)
    expect(pidInFile()).toBe('900')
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
    expect(await backgroundPid(home, { alive: () => true, command: async () => 'vim notes.txt' })).toBeNull()
    expect(await backgroundPid(home, { alive: () => true, command: async () => SERVICE_CMD })).toBeNull() // '-1' is not a pid
    pidfile('77\n')
    expect(await backgroundPid(home, { alive: () => true, command: async () => SERVICE_CMD })).toBe(77)
  })

  test('stop ends it and removes the pid file; a stale one is just removed', async () => {
    const { t, deps } = fake()
    const { pid } = (await start(deps)) as { pid: number }
    expect(await stopBackground(home, deps)).toBe(pid)
    expect(t.killed).toEqual([pid])
    expect(existsSync(daemonPidFile(home))).toBe(false)
    pidfile('99\n')
    expect(await stopBackground(home, deps)).toBeNull()
    expect(t.killed).toEqual([pid])
    expect(existsSync(daemonPidFile(home))).toBe(false)
  })

  test('the pid file names the one that lost (dead): stop still ends the one answering on the port', async () => {
    const { t, deps, run } = fake()
    run(1001, '/x/seeyourai internal daemon --port 4300 --background')
    t.owner = 1001
    t.answering = true
    pidfile('1002\n')
    expect(await stopBackground(home, deps)).toBe(1001)
    expect(t.killed).toEqual([1001])
    expect(existsSync(daemonPidFile(home))).toBe(false)
  })

  test("the service's dashboard on the port is never stopped as a background one, though it is this home's", async () => {
    const { t, deps, run } = fake()
    run(1500, SERVICE_CMD)
    t.owner = 1500
    t.answering = true
    expect(await stopBackground(home, deps)).toBeNull()
    expect(t.killed).toEqual([])
  })

  test('a pid file written meanwhile by a new one (the tick) is kept', async () => {
    const { t, deps, claim, run } = fake()
    run(1001, '/x/seeyourai internal daemon --port 4300 --background')
    claim(1001)
    // While it waits for 1001 to end, the tick starts another, which writes its pid.
    const slow = { ...deps, kill: (pid: number) => { t.killed.push(pid) }, pause: async () => { t.alive.delete(1001); t.locks.get(1001)?.(); run(1002, t.cmd.get(1001)!); claim(1002) } }
    expect(await stopBackground(home, slow)).toBe(1001)
    expect(pidInFile()).toBe('1002')
  })

  test('a pid file claimed by a start running in another command, between the look and the unlink, is kept', async () => {
    const { t, deps, claim, run } = fake()
    run(1001, '/x/seeyourai internal daemon --port 4300 --background')
    claim(1001)
    // The interleaving: as 1001 is killed, another command starts one (holding the start
    // lock), and its process claims the pid file just after stop has read the old pid from it.
    let starter: (() => void) | null = null
    let looks = 0
    const startNew = () => { run(1002, t.cmd.get(1001)!); claim(1002); starter?.() }
    const racing = {
      ...deps,
      kill: (pid: number) => { deps.kill(pid); starter = tryMachineLock(join(dirname(daemonPidFile(home)), 'daemon-start.lock')); if (starter) held.push(starter) },
      // After the kill, looks 1-2 wait for 1001 to end; a 3rd is stop checking the pid it read from the file.
      alive: (pid: number) => { if (pid === 1001 && starter && ++looks === 3) startNew(); return deps.alive(pid) },
    }
    expect(await stopBackground(home, racing)).toBe(1001)
    if (!t.alive.has(1002)) startNew() // stop left the file alone: the start finishes after it
    expect(pidInFile()).toBe('1002')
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
  const action = (how: Awaited<ReturnType<typeof daemonHow>>, f = fake(), tickRunning = true) => {
    const asked: string[] = []
    const d: DaemonActionDeps = {
      how: async () => how,
      service: async a => { asked.push(a); return `daemon ${a} → seeyourai-daemon (systemd --user)` },
      background: f.deps, home, selfRun: ['/x/seeyourai'], port: 4300, tickRunning: () => tickRunning,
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
    const { pid } = (await start(d.background)) as { pid: number }
    expect(await daemonAction('start', d)).toContain(`stopped the background dashboard, pid ${pid}`)
    expect(t.killed).toEqual([pid])
  })

  test('with no tick installed: it says so and points to the fix, and never claims the tick restarts it', async () => {
    const { d } = action(bg, fake(), false)
    const said = await daemonAction('restart', d)
    expect(said).toContain('The every-minute tick is not running')
    expect(said).toContain('install.sh')
    expect(said).toContain('seeyourai install-cron')
    expect(said).not.toContain('tick starts it again')
  })

  test('with no systemd --user: start runs it in the background and says why and what keeps it up', async () => {
    const { d, asked, t } = action(bg)
    const said = await daemonAction('start', d)
    expect(said).toMatch(/^daemon start → a background process \(pid 1001\) at http:\/\/localhost:4300/)
    expect(said).toContain('no working systemd --user')
    expect(said).toContain('The every-minute tick starts it again')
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

  test('while another command or the tick is starting it, start says so and starts nothing', async () => {
    const { d, t } = action(bg)
    held.push(tryMachineLock(join(home, '.watchdog', 'daemon-start.lock'))!)
    expect(await daemonAction('start', d)).toMatch(/^daemon: already starting: another seeyourai command, or the tick, is starting it\. It answers at http:\/\/localhost:4300/)
    expect(t.spawned).toEqual([])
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
