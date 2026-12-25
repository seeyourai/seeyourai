// JOBS ON THIS COMPUTER: the primary runs its own jobs, with no second computer enrolled.
//
// It is a worker in everything but the wire: the same job store, the same sandbox (commands/
// worker-agent.ts runJob), the same events, timeout, cancel and run record. Its name is reserved,
// so no enrolled worker can take it, and a job is "on" it like on any worker. Off until the
// owner turns it on, unless the owner marked this computer trusted (trusted-computers.ts): then on
// until the owner turns it off.
//
// How many at once: a share of the machine (Auto). A new job starts only while the memory in use
// and the CPU in use, with one more job's estimated cost added, stay under the owner's shares (80%
// of each by default), and fewer jobs run than the owner's count (16 unless they lowered it).
// autoRoom() decides, from numbers read at that moment.
// CPU is measured over a short sample (macOS: `top`'s idle share; Linux: /proc/stat); the load
// average is only the fallback, since it counts threads waiting on disk or the network and reads
// far above the real use on a Mac running agents.
//
//   <home>/local-jobs.json   { "enabled": true, "memoryPct": 80, "cpuPct": 80, "maxAtOnce": 16 }   (0600)
//   "off": true is there when the owner switched this computer off (switched-off.ts): no job and no clone starts here. Jobs merely
//   never turned on, or turned off by an older release, have no "off": clones start here then.
//   "autoRoute": false is there when the owner keeps this computer for jobs that name it.
//   A file from an older release may hold "max": it is ignored.

import { execFile } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { cpus, loadavg, totalmem } from 'node:os'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { withMachineLock } from '../lib/core/machine-lock.ts'
import { computerTrustedFor } from './trusted-computers.ts'

import { LOCAL_WORKER, MAX_LOCAL_AT_ONCE } from '../lib/core/local-worker.ts'
export { LOCAL_WORKER, MAX_LOCAL_AT_ONCE, computerLabel, RESERVED_WORKER_NAMES } from '../lib/core/local-worker.ts'

/** The default share of memory and of CPU local jobs may take the machine up to. */
export const DEFAULT_SHARE_PCT = 80
export const MIN_SHARE_PCT = 10
export const MAX_SHARE_PCT = 95
/** Folders for jobs running at once (one per job). Not a setting: it only bounds the folders. */
export const LOCAL_SLOTS = 32

export interface LocalJobsConfig {
  enabled: boolean
  /** Set by the owner (true) or the default (false: off, or on for a trusted computer). */
  enabledByOwner: boolean
  /** Use up to this share of memory, and of CPU (the load average against the cores). */
  memoryPct: number
  cpuPct: number
  /** At most this many jobs at once (1-16; 16 when not set), on top of the shares. */
  maxAtOnce: number
  /** The owner keeps this computer for jobs that name it. Absent = jobs nobody placed may run here. */
  autoRoute?: false
  /** The owner switched it off in full: no jobs and no clones. `enabled` is false with it. */
  off?: true
}

export const localJobsPath = (home: string): string => join(home, 'local-jobs.json')

/** A share the owner sent or the file holds: a whole percentage, 10-95, else the default. */
export const clampShare = (n: unknown): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(MIN_SHARE_PCT, Math.min(MAX_SHARE_PCT, Math.round(n))) : DEFAULT_SHARE_PCT

/** The count the owner sent or the file holds: a whole number 1-16, else 16. */
export const clampAtOnce = (n: unknown): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(1, Math.min(MAX_LOCAL_AT_ONCE, Math.round(n))) : MAX_LOCAL_AT_ONCE

/** Anything unreadable or unexpected is the default: off (on for a computer the owner trusts), at the default shares. */
export async function loadLocalJobs(home: string): Promise<LocalJobsConfig> {
  const text = await readFile(localJobsPath(home), 'utf8').catch(() => null)
  let r: Record<string, unknown> = {}
  try { r = text ? (JSON.parse(text) as Record<string, unknown>) : {} } catch { r = {} }
  if (typeof r !== 'object' || r === null || Array.isArray(r)) r = {}
  const byOwner = typeof r.enabled === 'boolean'
  const off = r.off === true
  return {
    enabled: off ? false : byOwner ? r.enabled === true : await computerTrustedFor(home, LOCAL_WORKER),
    enabledByOwner: off || byOwner,
    memoryPct: clampShare(r.memoryPct),
    cpuPct: clampShare(r.cpuPct),
    maxAtOnce: clampAtOnce(r.maxAtOnce),
    ...(r.autoRoute === false ? { autoRoute: false as const } : {}),
    ...(off ? { off: true as const } : {}),
  }
}

export async function saveLocalJobs(home: string, patch: { enabled?: boolean; memoryPct?: number; cpuPct?: number; maxAtOnce?: number; autoRoute?: boolean }): Promise<LocalJobsConfig> {
  // Read, change and write as one step: two settings saved at once would otherwise lose one.
  return withMachineLock(`${localJobsPath(home)}.lock`, async () => {
    const cur = await loadLocalJobs(home)
    const enabledByOwner = patch.enabled !== undefined || cur.enabledByOwner
    // Only the owner's own "off" (a patch that says so) marks it; "on" takes the mark away.
    const off = patch.enabled === undefined ? cur.off === true : !patch.enabled
    const next = {
      ...(off ? { off: true } : {}),
      ...(enabledByOwner ? { enabled: patch.enabled ?? cur.enabled } : {}),
      memoryPct: patch.memoryPct === undefined ? cur.memoryPct : clampShare(patch.memoryPct),
      cpuPct: patch.cpuPct === undefined ? cur.cpuPct : clampShare(patch.cpuPct),
      maxAtOnce: patch.maxAtOnce === undefined ? cur.maxAtOnce : clampAtOnce(patch.maxAtOnce),
      ...((patch.autoRoute ?? cur.autoRoute !== false) ? {} : { autoRoute: false }),
    }
    await mkdir(home, { recursive: true, mode: 0o700 })
    await writeFileAtomic(localJobsPath(home), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
    return loadLocalJobs(home)
  })
}

// ---------------------------------------------------------------- Auto: is there room for one more job?

/** The machine at one moment. */
export interface MachineSample {
  totalMemBytes: number
  /** Memory the system could hand out now without swapping (macOS: free + inactive + speculative pages; Linux: MemAvailable). */
  availableMemBytes: number
  cores: number
  /** The 1-minute load average: the fallback when `cpuBusy` could not be measured. */
  load1: number
  /** The share of all cores in use over a short sample just now (0 to 1); absent when it could not be measured. */
  cpuBusy?: number
}

/** The header a worker sends its reading in, with the call that asks for management commands (worker-agent.ts). */
export const MACHINE_HEADER = 'x-worker-machine'

export const machineHeader = (m: MachineSample): string =>
  new URLSearchParams({ total: String(m.totalMemBytes), available: String(m.availableMemBytes), cores: String(m.cores), load: String(m.load1), ...(m.cpuBusy !== undefined ? { cpu: m.cpuBusy.toFixed(3) } : {}) }).toString()

/** It comes from another machine: anything that is not a plain reading is null. */
export function parseMachineHeader(raw: string | null): MachineSample | null {
  if (!raw || raw.length > 200) return null
  const kv = new URLSearchParams(raw)
  const num = (k: string): number => { const v = kv.get(k); return v && /^\d{1,18}(\.\d{1,18})?$/.test(v) ? Number(v) : NaN }
  const [totalMemBytes, availableMemBytes, cores, load1, cpuBusy] = [num('total'), num('available'), num('cores'), num('load'), num('cpu')]
  if (!(totalMemBytes > 0) || !(availableMemBytes >= 0) || !(cores >= 1 && cores <= 4096) || !(load1 >= 0) || (kv.has('cpu') && !(cpuBusy <= 1))) return null
  return { totalMemBytes, availableMemBytes, cores, load1, ...(kv.has('cpu') ? { cpuBusy } : {}) }
}

/** Which share holds the next job back, each with the percent in use now. */
export interface MachineOver { memory?: number; cpu?: number }

/** What one more job is expected to take. */
export interface JobCost { memBytes: number; cores: number }
export const DEFAULT_JOB_COST: JobCost = { memBytes: 2 * 1024 ** 3, cores: 1 }

const gb = (b: number) => `${(b / 1024 ** 3).toFixed(1)} GB`

/**
 * How many more jobs may start now, and when none may, why (said to whoever waits). Pure.
 * `starting`: jobs started so recently that the sample does not show them yet; each counts at its estimated cost.
 * `running`: the local jobs running now (the ones starting included). With none running, one job may always start: a small
 * machine (one core at 80% is less than one job's cost) or one busy with other work would otherwise never run a job at all.
 * Never more than `share.maxAtOnce` (the owner's count) at once, nor than MAX_LOCAL_AT_ONCE. `beside`: the job is the reviewer of one
 * running here that only waits for it, so the CPU share is not asked; the memory and the count are. `where` names the computer in the reason (default "this computer").
 */
export function autoRoom(m: MachineSample, share: { memoryPct: number; cpuPct: number; maxAtOnce?: number }, o: { starting?: number; running?: number; cost?: JobCost; where?: string; beside?: boolean } = {}): { room: number; why: string | null; over?: MachineOver } {
  const cost = o.cost ?? DEFAULT_JOB_COST
  const starting = Math.max(0, o.starting ?? 0)
  const running = Math.max(starting, o.running ?? starting)
  const most = clampAtOnce(share.maxAtOnce)
  // The count is of jobs running now: one that started and already ended holds its estimated cost below, never a place.
  const ceiling = Math.max(0, most - (o.running ?? starting))
  if (ceiling === 0) {
    return { room: 0, why: most < MAX_LOCAL_AT_ONCE
      ? `waiting: ${o.where ?? 'this computer'} runs at most ${most} job${most === 1 ? '' : 's'} at once`
      : `waiting for one of the ${MAX_LOCAL_AT_ONCE} jobs running here to end (the most at once on one computer)` }
  }
  const used = Math.max(0, m.totalMemBytes - m.availableMemBytes) + starting * cost.memBytes
  const memLimit = m.totalMemBytes * share.memoryPct / 100
  const cpuLimit = m.cores * share.cpuPct / 100
  // Cores in use: measured when it could be, else the load average (which overstates it, so it only ever holds back more).
  const measured = typeof m.cpuBusy === 'number' && Number.isFinite(m.cpuBusy)
  const inUse = measured ? Math.min(1, Math.max(0, m.cpuBusy!)) * m.cores : m.load1
  const load = inUse + starting * cost.cores
  const byMem = Math.floor((memLimit - used) / cost.memBytes)
  const byCpu = o.beside ? Infinity : Math.floor((cpuLimit - load) / cost.cores)
  const room = Math.min(ceiling, Math.max(running === 0 ? 1 : 0, Math.min(byMem, byCpu)))
  if (room > 0) return { room, why: null }
  const memWhy = byMem < 1 ? `memory: ${gb(used)} of ${gb(m.totalMemBytes)} in use, and one more job (about ${gb(cost.memBytes)}) would pass ${share.memoryPct}%` : null
  const cpuWhy = byCpu < 1 ? (measured
    ? `CPU: ${Math.round(m.cpuBusy! * 100)}% in use on ${m.cores} cores${starting ? `, plus ${starting} job${starting > 1 ? 's' : ''} just started` : ''}, and one more job would pass ${share.cpuPct}%`
    : `CPU: load ${load.toFixed(1)} on ${m.cores} cores, and one more job would pass ${share.cpuPct}%`) : null
  // What is in use now, of whichever share holds it back.
  const over: MachineOver = {
    ...(memWhy ? { memory: (m.totalMemBytes - m.availableMemBytes) / m.totalMemBytes * 100 } : {}),
    ...(cpuWhy ? { cpu: inUse / m.cores * 100 } : {}),
  }
  return { room: 0, why: `waiting for room on ${o.where ?? 'this computer'} (${[memWhy, cpuWhy].filter(Boolean).join('; ')})`, over }
}

/** macOS `vm_stat`: memory that can be handed out now (free, inactive and speculative pages), or null. */
export function availableFromVmStat(text: string): number | null {
  const page = Number(/page size of (\d+) bytes/.exec(text)?.[1])
  if (!Number.isFinite(page) || page <= 0) return null
  const pages = (name: string) => { const v = new RegExp(`^Pages ${name}:\\s+(\\d+)\\.?$`, 'm').exec(text)?.[1]; return v === undefined ? null : Number(v) }
  const free = pages('free')
  const inactive = pages('inactive')
  if (free === null || inactive === null) return null
  return (free + inactive + (pages('speculative') ?? 0)) * page
}

/** macOS `top -l 2 -n 0`: the share of CPU in use (0 to 1) from the LAST "CPU usage" line (the first covers no interval), or null. */
export function cpuBusyFromTop(text: string): number | null {
  const all = [...text.matchAll(/^CPU usage:.*?([\d.]+)% idle/gm)]
  const idle = Number(all.at(-1)?.[1])
  return all.length && Number.isFinite(idle) && idle >= 0 && idle <= 100 ? (100 - idle) / 100 : null
}

/** Linux `/proc/stat`: the all-CPU line's idle time (idle + iowait) and total, in ticks, or null. */
export function cpuTimesFromProcStat(text: string): { idle: number; total: number } | null {
  const line = /^cpu\s+(.+)$/m.exec(text)?.[1]
  if (!line) return null
  // user nice system idle iowait irq softirq steal (guest time is already inside user and nice).
  const v = line.trim().split(/\s+/).slice(0, 8).map(Number)
  if (v.length < 4 || v.some(x => !Number.isFinite(x) || x < 0)) return null
  return { idle: v[3]! + (v[4] ?? 0), total: v.reduce((a, b) => a + b, 0) }
}

/** The share of CPU in use between two /proc/stat readings (0 to 1), or null when no time passed. */
export function cpuBusyBetween(a: { idle: number; total: number }, b: { idle: number; total: number }): number | null {
  const total = b.total - a.total
  if (!(total > 0)) return null
  return Math.min(1, Math.max(0, 1 - (b.idle - a.idle) / total))
}

/** How long one CPU sample lasts. */
export const CPU_SAMPLE_S = 2
/** A sample is reused this long: the room check and the info report may both ask within a few seconds. */
const CPU_REUSE_MS = 5_000
let lastCpu: { at: number; busy: number | null } | null = null
let cpuNow: Promise<number | null> | null = null

/** The share of CPU in use over CPU_SAMPLE_S seconds just now (0 to 1), or null when it cannot be measured here. */
export async function readCpuBusy(): Promise<number | null> {
  if (lastCpu && Date.now() - lastCpu.at < CPU_REUSE_MS) return lastCpu.busy
  cpuNow ??= (async () => {
    let busy: number | null = null
    if (process.platform === 'darwin') busy = cpuBusyFromTop(await run('/usr/bin/top', ['-l', '2', '-n', '0', '-s', String(CPU_SAMPLE_S)]))
    else if (process.platform === 'linux') {
      const a = cpuTimesFromProcStat(await readFile('/proc/stat', 'utf8').catch(() => ''))
      await new Promise(r => setTimeout(r, CPU_SAMPLE_S * 1000))
      const b = cpuTimesFromProcStat(await readFile('/proc/stat', 'utf8').catch(() => ''))
      busy = a && b ? cpuBusyBetween(a, b) : null
    }
    lastCpu = { at: Date.now(), busy }
    return busy
  })().finally(() => { cpuNow = null })
  return cpuNow
}

/** Linux `/proc/meminfo`: MemAvailable in bytes, or null. */
export function availableFromMeminfo(text: string): number | null {
  const kb = /^MemAvailable:\s+(\d+) kB$/m.exec(text)?.[1]
  return kb === undefined ? null : Number(kb) * 1024
}

/** Both harnesses use the same sandboxed Claude Code runner. */
export const LOCAL_HARNESSES: readonly string[] = ['claude', 'ollama']

/** Where local jobs get their folders: apart from the job store (`<home>/jobs`), one root per runner slot. */
export const localRunRoot = (home: string, slot: number): string => join(home, 'local-jobs', `run-${slot}`)


/** This computer's memory, CPU in use (sampled over CPU_SAMPLE_S) and load now: vm_stat and top on macOS, /proc on Linux; null when memory cannot be read. */
export async function readMachine(): Promise<MachineSample | null> {
  const available = process.platform === 'darwin'
    ? availableFromVmStat(await run('/usr/bin/vm_stat', []))
    : process.platform === 'linux' ? availableFromMeminfo(await readFile('/proc/meminfo', 'utf8').catch(() => '')) : null
  if (available === null) return null
  const busy = await readCpuBusy().catch(() => null)
  return { totalMemBytes: totalmem(), availableMemBytes: available, cores: Math.max(1, cpus().length), load1: loadavg()[0] ?? 0, ...(busy !== null ? { cpuBusy: busy } : {}) }
}

const run = (cmd: string, args: string[]): Promise<string> => new Promise(res => {
  execFile(cmd, args, { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }, (_err, out) => res(out ?? ''))
})

