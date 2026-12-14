// JOBS ON THIS COMPUTER: the primary runs its own jobs, with no second computer enrolled.
//
// It is a worker in everything but the wire: the same job store, the same sandbox (commands/
// worker-agent.ts runJob), the same events, timeout, cancel and run record. Its name is reserved,
// so no enrolled worker can take it, and a job is "on" it like on any worker. Off until the
// owner turns it on, unless the owner marked this computer trusted (trusted-computers.ts): then on
// until the owner turns it off.
//
// How many at once is not a count: a share of the machine (Auto). A new job starts only while the
// memory in use and the load average, with one more job's estimated cost added, stay under the
// owner's shares (80% of each by default). autoRoom() decides, from numbers read at that moment.
//
//   <home>/local-jobs.json   { "enabled": true, "memoryPct": 80, "cpuPct": 80 }   (0600)
//   A file from an older release may hold "max": it is ignored (Auto at the shares above).

import { execFile } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { cpus, loadavg, totalmem } from 'node:os'
import { join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { computerTrustedFor } from './trusted-computers.ts'

import { LOCAL_WORKER } from './run-record.ts'
export { LOCAL_WORKER, computerLabel } from './run-record.ts'

/** The default share of memory and of CPU local jobs may take the machine up to. */
export const DEFAULT_SHARE_PCT = 80
export const MIN_SHARE_PCT = 10
export const MAX_SHARE_PCT = 95
/** Folders for jobs running at once (one per job). Not a setting: Auto decides; this only bounds the folders. */
export const LOCAL_SLOTS = 32
/** The most local jobs at once, whatever Auto reads: a safety net, not a setting (a misread machine cannot start dozens). */
export const MAX_LOCAL_AT_ONCE = 16

export interface LocalJobsConfig {
  enabled: boolean
  /** Set by the owner (true) or the default (false: off, or on for a trusted computer). */
  enabledByOwner: boolean
  /** Use up to this share of memory, and of CPU (the load average against the cores). */
  memoryPct: number
  cpuPct: number
}

export const localJobsPath = (home: string): string => join(home, 'local-jobs.json')

/** A share the owner sent or the file holds: a whole percentage, 10-95, else the default. */
export const clampShare = (n: unknown): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(MIN_SHARE_PCT, Math.min(MAX_SHARE_PCT, Math.round(n))) : DEFAULT_SHARE_PCT

/** Anything unreadable or unexpected is the default: off (on for a computer the owner trusts), at the default shares. */
export async function loadLocalJobs(home: string): Promise<LocalJobsConfig> {
  const text = await readFile(localJobsPath(home), 'utf8').catch(() => null)
  let r: Record<string, unknown> = {}
  try { r = text ? (JSON.parse(text) as Record<string, unknown>) : {} } catch { r = {} }
  if (typeof r !== 'object' || r === null || Array.isArray(r)) r = {}
  const byOwner = typeof r.enabled === 'boolean'
  return {
    enabled: byOwner ? r.enabled === true : await computerTrustedFor(home, LOCAL_WORKER),
    enabledByOwner: byOwner,
    memoryPct: clampShare(r.memoryPct),
    cpuPct: clampShare(r.cpuPct),
  }
}

export async function saveLocalJobs(home: string, patch: { enabled?: boolean; memoryPct?: number; cpuPct?: number }): Promise<LocalJobsConfig> {
  const cur = await loadLocalJobs(home)
  const enabledByOwner = patch.enabled !== undefined || cur.enabledByOwner
  const next = {
    ...(enabledByOwner ? { enabled: patch.enabled ?? cur.enabled } : {}),
    memoryPct: patch.memoryPct === undefined ? cur.memoryPct : clampShare(patch.memoryPct),
    cpuPct: patch.cpuPct === undefined ? cur.cpuPct : clampShare(patch.cpuPct),
  }
  await mkdir(home, { recursive: true, mode: 0o700 })
  await writeFileAtomic(localJobsPath(home), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
  return loadLocalJobs(home)
}

// ---------------------------------------------------------------- Auto: is there room for one more job?

/** The machine at one moment. */
export interface MachineSample {
  totalMemBytes: number
  /** Memory the system could hand out now without swapping (macOS: free + inactive + speculative pages; Linux: MemAvailable). */
  availableMemBytes: number
  cores: number
  /** The 1-minute load average. */
  load1: number
}

/** What one more job is expected to take. */
export interface JobCost { memBytes: number; cores: number }
export const DEFAULT_JOB_COST: JobCost = { memBytes: 2 * 1024 ** 3, cores: 1 }

const gb = (b: number) => `${(b / 1024 ** 3).toFixed(1)} GB`

/**
 * How many more jobs may start now, and when none may, why (said to whoever waits). Pure.
 * `starting`: jobs started so recently that the sample does not show them yet; each counts at its estimated cost.
 * `running`: the local jobs running now (the ones starting included). With none running, one job may always start: a small
 * machine (one core at 80% is less than one job's cost) or one busy with other work would otherwise never run a job at all.
 * Never more than MAX_LOCAL_AT_ONCE at once.
 */
export function autoRoom(m: MachineSample, share: { memoryPct: number; cpuPct: number }, o: { starting?: number; running?: number; cost?: JobCost } = {}): { room: number; why: string | null } {
  const cost = o.cost ?? DEFAULT_JOB_COST
  const starting = Math.max(0, o.starting ?? 0)
  const running = Math.max(starting, o.running ?? starting)
  const ceiling = Math.max(0, MAX_LOCAL_AT_ONCE - running)
  if (ceiling === 0) return { room: 0, why: `waiting for one of the ${MAX_LOCAL_AT_ONCE} jobs running here to end (the most at once on one computer)` }
  const used = Math.max(0, m.totalMemBytes - m.availableMemBytes) + starting * cost.memBytes
  const memLimit = m.totalMemBytes * share.memoryPct / 100
  const cpuLimit = m.cores * share.cpuPct / 100
  const load = m.load1 + starting * cost.cores
  const byMem = Math.floor((memLimit - used) / cost.memBytes)
  const byCpu = Math.floor((cpuLimit - load) / cost.cores)
  const room = Math.min(ceiling, Math.max(running === 0 ? 1 : 0, Math.min(byMem, byCpu)))
  if (room > 0) return { room, why: null }
  const memWhy = byMem < 1 ? `memory: ${gb(used)} of ${gb(m.totalMemBytes)} in use, and one more job (about ${gb(cost.memBytes)}) would pass ${share.memoryPct}%` : null
  const cpuWhy = byCpu < 1 ? `CPU: load ${load.toFixed(1)} on ${m.cores} cores, and one more job would pass ${share.cpuPct}%` : null
  return { room: 0, why: `waiting for room on this computer (${[memWhy, cpuWhy].filter(Boolean).join('; ')})` }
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

/** Linux `/proc/meminfo`: MemAvailable in bytes, or null. */
export function availableFromMeminfo(text: string): number | null {
  const kb = /^MemAvailable:\s+(\d+) kB$/m.exec(text)?.[1]
  return kb === undefined ? null : Number(kb) * 1024
}

/** Both harnesses use the same sandboxed Claude Code runner. */
export const LOCAL_HARNESSES: readonly string[] = ['claude', 'ollama']

/** Where local jobs get their folders: apart from the job store (`<home>/jobs`), one root per runner slot. */
export const localRunRoot = (home: string, slot: number): string => join(home, 'local-jobs', `run-${slot}`)

/** Names no enrolled worker may take: the runner's own, and the words the CLI takes for it. */
export const RESERVED_WORKER_NAMES: readonly string[] = [LOCAL_WORKER, 'local', 'this']

/** This computer's memory and load now: vm_stat on macOS, /proc/meminfo on Linux; null when neither answers. */
export async function readMachine(): Promise<MachineSample | null> {
  const available = process.platform === 'darwin'
    ? availableFromVmStat(await run('/usr/bin/vm_stat', []))
    : process.platform === 'linux' ? availableFromMeminfo(await readFile('/proc/meminfo', 'utf8').catch(() => '')) : null
  if (available === null) return null
  return { totalMemBytes: totalmem(), availableMemBytes: available, cores: Math.max(1, cpus().length), load1: loadavg()[0] ?? 0 }
}

const run = (cmd: string, args: string[]): Promise<string> => new Promise(res => {
  execFile(cmd, args, { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }, (_err, out) => res(out ?? ''))
})

