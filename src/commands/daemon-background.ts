// The dashboard as a background process: how it runs where it has no service (none is
// installed, or there is no working systemd --user, as in a container, WSL without systemd or
// a minimal VM). Its pid is in <home>/.watchdog/daemon.pid and its output in daemon.log beside
// it. Every `seeyourai` command and the every-minute tick start it again when it is down
// (ensureDaemonRunning), so the tick is what keeps it running, and brings it back after a reboot.

import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { execCapture } from '../lib/system/proc.ts'
import { machineWatchdogDir } from './ops-alert.ts'

export const daemonPidFile = (home: string) => join(machineWatchdogDir(home), 'daemon.pid')
export const daemonLogFile = (home: string) => join(machineWatchdogDir(home), 'daemon.log')

export interface BackgroundDeps {
  /** Starts `cmd` in its own session, its output appended to `log`; its pid. */
  spawn: (cmd: string[], log: string) => number
  alive: (pid: number) => boolean
  /** Is `pid` a seeyourai dashboard (`… internal daemon`)? A pid can be reused. */
  isDaemon: (pid: number) => Promise<boolean>
  kill: (pid: number) => void
  /** Does the dashboard answer on the port? */
  running: () => Promise<boolean>
  /** Waits a moment between two looks. */
  pause: () => Promise<void>
  /** How many looks before giving up: 40 × 250 ms. */
  tries?: number
}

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

async function isDaemonProcess(pid: number): Promise<boolean> {
  let cmdline = ''
  try {
    cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ')
  } catch {
    const r = await execCapture(['ps', '-o', 'command=', '-p', String(pid)])
    cmdline = r.code === 0 ? r.stdout : ''
  }
  return /\binternal daemon\b/.test(cmdline)
}

export function backgroundDeps(running: () => Promise<boolean>): BackgroundDeps {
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
    isDaemon: isDaemonProcess,
    kill: pid => process.kill(pid, 'SIGTERM'),
    running,
    pause: () => Bun.sleep(250),
  }
}

/** The pid of this home's background dashboard, when it is running; null when it is not. */
export async function backgroundPid(home: string, d: Pick<BackgroundDeps, 'alive' | 'isDaemon'>): Promise<number | null> {
  let pid: number
  try {
    pid = Number(readFileSync(daemonPidFile(home), 'utf8').trim())
  } catch {
    return null
  }
  return Number.isInteger(pid) && pid > 0 && d.alive(pid) && (await d.isDaemon(pid)) ? pid : null
}

/** Starts it, and writes down its pid. With `wait`, until it answers; throws if it does not. */
export async function startBackground(o: { home: string; selfRun: string[]; port: number; wait: boolean }, d: BackgroundDeps): Promise<number> {
  mkdirSync(machineWatchdogDir(o.home), { recursive: true })
  const log = daemonLogFile(o.home)
  const pid = d.spawn([...o.selfRun, 'internal', 'daemon', '--port', String(o.port)], log)
  writeFileSync(daemonPidFile(o.home), `${pid}\n`)
  if (!o.wait) return pid
  for (let i = 0; i < (d.tries ?? 40); i++) {
    if (await d.running()) return pid
    if (!d.alive(pid)) break
    await d.pause()
  }
  throw new Error(`the dashboard did not start (pid ${pid}); what it said is in ${log}`)
}

/** Stops it; its pid, or null when none of this home's was running. */
export async function stopBackground(home: string, d: BackgroundDeps): Promise<number | null> {
  const pid = await backgroundPid(home, d)
  if (pid !== null) {
    d.kill(pid)
    for (let i = 0; i < (d.tries ?? 40) && d.alive(pid); i++) await d.pause()
    if (d.alive(pid)) throw new Error(`the dashboard (pid ${pid}) did not stop; stop it with: kill -9 ${pid}`)
  }
  if (existsSync(daemonPidFile(home))) unlinkSync(daemonPidFile(home))
  return pid
}
