// The dashboard as a background process: how it runs where it has no service (none is
// installed, or there is no working systemd --user, as in a container, WSL without systemd or
// a minimal VM). Its pid is in <home>/.watchdog/daemon.pid and its output in daemon.log beside
// it. Every `seeyourai` command and the every-minute tick start it again when it is down
// (ensureDaemonRunning), so the tick is what keeps it running, and brings it back after a reboot.
//
// Starting it is atomic, so the tick and a command starting it in the same second cannot leave
// a wrong pid behind:
// - A starter holds daemon-start.lock while it decides and spawns, until the new process has
//   claimed daemon.lock. A second starter meanwhile is told it is already starting.
// - The background dashboard holds daemon.lock for as long as it runs, and only the holder
//   writes the pid file, with its OWN pid (claimBackground). One that cannot take it exits
//   without touching the pid file.
// Both are OS file locks (machine-lock.ts): the kernel drops them when the holder dies, so
// nothing stale is left to clean up.
//
// Stopping it trusts processes, not the file: the dashboard answering on the port, proven this
// home's and started as a background one (--background), and the pid file's pid when that is
// alive and a dashboard. It removes a stale pid file only under daemon-start.lock, as a
// starter's new process may be writing it.

import { existsSync, openSync, closeSync, readFileSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { execCapture } from '../lib/core/proc.ts'
import { machineLockHeld, tryMachineLock } from '../lib/core/machine-lock.ts'
import { machineWatchdogDir } from '../lib/core/clock-stamp.ts'
import { askDaemon } from './ask-daemon.ts'

export const daemonPidFile = (home: string) => join(machineWatchdogDir(home), 'daemon.pid')
export const daemonLogFile = (home: string) => join(machineWatchdogDir(home), 'daemon.log')
/** Held by the running background dashboard. */
const runLock = (home: string) => join(machineWatchdogDir(home), 'daemon.lock')
/** Held by whoever is starting it, until it has taken runLock. */
const startLock = (home: string) => join(machineWatchdogDir(home), 'daemon-start.lock')

/** In a background dashboard's command line: `internal daemon --port N --background`. */
export const BACKGROUND_FLAG = '--background'

export interface BackgroundDeps {
  /** Starts `cmd` in its own session, its output appended to `log`; its pid. */
  spawn: (cmd: string[], log: string) => number
  alive: (pid: number) => boolean
  /** What `pid` runs, its command line; '' when that cannot be told. A pid can be reused. */
  command: (pid: number) => Promise<string>
  kill: (pid: number) => void
  /** Does a dashboard answer on the port? */
  running: () => Promise<boolean>
  /** The pid of the dashboard answering on the port when it proves it is this home's; else null. */
  portPid: () => Promise<number | null>
  /** Waits a moment between two looks. */
  pause: () => Promise<void>
  /** How many looks before giving up: 40 × 250 ms. */
  tries?: number
}

export const isDaemonCommand = (cmd: string): boolean => /\binternal daemon\b/.test(cmd)
export const isBackgroundCommand = (cmd: string): boolean => isDaemonCommand(cmd) && cmd.split(/\s+/).includes(BACKGROUND_FLAG)

function spawnDetached(cmd: string[], log: string): number {
  const fd = openSync(log, 'a')
  try {
    const p = Bun.spawn(cmd, { stdin: 'ignore', stdout: fd, stderr: fd, detached: true })
    p.unref()
    return p.pid
  } finally {
    closeSync(fd)
  }
}

async function commandOf(pid: number): Promise<string> {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim()
  } catch {
    const r = await execCapture(['ps', '-o', 'command=', '-p', String(pid)])
    return r.code === 0 ? r.stdout.trim() : ''
  }
}

export function backgroundDeps(port: number, home: string): BackgroundDeps {
  return {
    spawn: spawnDetached,
    alive: pid => {
      try {
        process.kill(pid, 0)
        return true
      } catch {
        return false
      }
    },
    command: commandOf,
    kill: pid => process.kill(pid, 'SIGTERM'),
    running: async () => (await askDaemon(port, home)) !== null,
    portPid: async () => {
      const a = await askDaemon(port, home)
      return a?.ours ? a.pid : null
    },
    pause: () => Bun.sleep(250),
  }
}

function readPid(home: string): number | null {
  try {
    const pid = Number(readFileSync(daemonPidFile(home), 'utf8').trim())
    return Number.isInteger(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

/**
 * Run by the background dashboard as it starts: hold daemon.lock for as long as it runs, and
 * write its own pid. null = another one holds it; this one must exit, and has left the pid
 * file alone.
 */
export function claimBackground(home: string, pid = process.pid): (() => void) | null {
  const release = tryMachineLock(runLock(home))
  if (!release) return null
  writeFileSync(daemonPidFile(home), `${pid}\n`)
  return release
}

/** The pid in the pid file, when that process is alive and a dashboard; null when it is not. */
export async function backgroundPid(home: string, d: Pick<BackgroundDeps, 'alive' | 'command'>): Promise<number | null> {
  const pid = readPid(home)
  return pid !== null && d.alive(pid) && isDaemonCommand(await d.command(pid)) ? pid : null
}

/** This home's background dashboards: the one answering on the port, then the pid file's. */
export async function backgroundPids(home: string, d: BackgroundDeps): Promise<number[]> {
  const pids: number[] = []
  const onPort = await d.portPid()
  if (onPort !== null && d.alive(onPort) && isBackgroundCommand(await d.command(onPort))) pids.push(onPort)
  const fromFile = await backgroundPid(home, d)
  if (fromFile !== null && !pids.includes(fromFile)) pids.push(fromFile)
  return pids
}

/**
 * started: this call started it (`pid`). starting: another seeyourai command, or the tick, is
 * starting it right now. running: a background dashboard of this home's is already up.
 */
export type BackgroundStart = { state: 'started'; pid: number } | { state: 'starting' | 'running'; pid: number | null }

/** Starts it, unless one is already starting or running. With `wait`, until it answers; throws if it does not. */
export async function startBackground(o: { home: string; selfRun: string[]; port: number; wait: boolean }, d: BackgroundDeps): Promise<BackgroundStart> {
  mkdirSync(machineWatchdogDir(o.home), { recursive: true })
  const log = daemonLogFile(o.home)
  const tries = d.tries ?? 40
  const already = async (): Promise<BackgroundStart> => ({ state: (await d.running()) ? 'running' : 'starting', pid: await backgroundPid(o.home, d) })
  const release = tryMachineLock(startLock(o.home))
  if (!release) return { state: 'starting', pid: null }
  let pid: number
  try {
    if (machineLockHeld(runLock(o.home))) return await already()
    pid = d.spawn([...o.selfRun, 'internal', 'daemon', '--port', String(o.port), BACKGROUND_FLAG], log)
    // Nobody else may start one until it holds daemon.lock, which it shows by writing its pid.
    for (let i = 0; readPid(o.home) !== pid; i++) {
      if (!d.alive(pid)) {
        if (machineLockHeld(runLock(o.home))) return await already() // one from before these locks won
        throw new Error(`the dashboard did not start (pid ${pid}); what it said is in ${log}`)
      }
      if (i >= tries) throw new Error(`the dashboard did not start (pid ${pid}); what it said is in ${log}`)
      await d.pause()
    }
  } finally {
    release()
  }
  if (!o.wait) return { state: 'started', pid }
  for (let i = 0; i < tries; i++) {
    if (await d.running()) return { state: 'started', pid }
    if (!d.alive(pid)) break
    await d.pause()
  }
  throw new Error(`the dashboard did not start (pid ${pid}); what it said is in ${log}`)
}

/** Stops it; the pid stopped, or null when none of this home's was running. */
export async function stopBackground(home: string, d: BackgroundDeps): Promise<number | null> {
  const pids = await backgroundPids(home, d)
  for (const pid of pids) d.kill(pid)
  for (const pid of pids) {
    for (let i = 0; i < (d.tries ?? 40) && d.alive(pid); i++) await d.pause()
    if (d.alive(pid)) throw new Error(`the dashboard (pid ${pid}) did not stop; stop it with: kill -9 ${pid}`)
  }
  // The tick may have started a new one meanwhile: its pid file stays. Looked at only under the
  // start lock, so no new one can claim the file between the look and the unlink; while another
  // command holds it, one is being started and the file is about to be (or is) its own.
  const release = tryMachineLock(startLock(home))
  if (release) {
    try {
      const left = readPid(home)
      if (existsSync(daemonPidFile(home)) && (left === null || !d.alive(left))) unlinkSync(daemonPidFile(home))
    } finally {
      release()
    }
  }
  return pids[0] ?? null
}
