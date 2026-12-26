// How busy each computer has been: a rolling week of CPU, memory and jobs, one small file per computer, kept by the primary.
//
//   <home>/computer-history/<name>.ndjson   (0600)   {"t":1796223000,"c":41,"h":87,"m":62,"j":3}
//   one line per 5 minutes: when it began (seconds), CPU average and highest, memory average (percent), the most jobs running
//
// A FIXED SIZE. At most BUSY_MAX_POINTS lines (7 days), then the oldest goes, so a file stays under 100 KB for ever; one over
// MAX_FILE_BYTES is not ours and is read as empty. Readings are held in memory and one line is written when its 5 minutes are
// over, by putting a whole new file in place: at most one write per computer in 5 minutes, and a crash loses at most those 5
// minutes. A computer that is off adds no line, so its time is missing from the file, never a zero.
//
// Only figures: no job, program or agent is named. It is this computer's own data, beside its other files: never in the brain
// (git), never in an agent's folder or package, and not in a backup (backup/index.ts).

import { mkdir, open, readdir, readFile, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { LOCAL_WORKER } from '../lib/core/local-worker.ts'
import { BUSY_MAX_POINTS, BUSY_SLOT_MS, type BusyNow, type BusyPoint } from './busy-view.ts'
import type { JobService } from './job-files.ts'
import { takesSlot } from './job-store.ts'
import { type MachineSample, readMachine } from './local-jobs.ts'
import { usageOf } from './worker-commands.ts'
import { sanitizeWorkers, WORKER_NAME_RE, workersPath } from './worker-tokens.ts'

export const MAX_FILE_BYTES = 1024 * 1024
/** An older worker says its figures only every 10 minutes: its last reading stands for "now" this long. */
const LAST_READING_MS = 11 * 60_000

export const busyHistoryDir = (home: string): string => join(home, 'computer-history')
export const busyHistoryPath = (home: string, computer: string): string => join(busyHistoryDir(home), `${computer}.ndjson`)

/** One reading of a computer, with the jobs running there then. */
export interface BusyReading { machine: MachineSample; jobs: number; /** Disk free on the computer's home volume, when this reading has it. */ diskFreeBytes?: number }

export interface BusyHistory {
  /** A reading of this computer or of a worker. `enrollment`: the worker's, so one enrolled again under a name starts anew. */
  note(computer: string, reading: BusyReading, enrollment?: string): Promise<void>
  /** Its points of the last `days`, oldest first, the 5 minutes under way included. */
  points(computer: string, days: number): Promise<BusyPoint[]>
  now(computer: string): BusyNow | null
  /** Write down what is over, and drop the computers that are not enrolled any more. `all`: also the 5 minutes under way (a stopping dashboard). */
  sweep(o?: { all?: boolean }): Promise<void>
}

const pct = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100

function parsePoint(line: string): BusyPoint | null {
  try {
    const { t, c, h, m, j, d } = JSON.parse(line) as Record<string, unknown>
    if (typeof t !== 'number' || !Number.isSafeInteger(t) || t <= 0 || typeof j !== 'number' || !Number.isInteger(j) || j < 0 || j > 99) return null
    return { t, ...(pct(c) ? { c } : {}), ...(pct(h) ? { h } : {}), ...(pct(m) ? { m } : {}), j, ...(typeof d === 'number' && Number.isFinite(d) && d >= 0 ? { d } : {}) }
  } catch { return null }
}

/** The points in a computer's file, in order of time. A missing or damaged file, or a line that is not a point, is nothing. */
export async function readBusyPoints(home: string, computer: string): Promise<BusyPoint[]> {
  if (!WORKER_NAME_RE.test(computer)) return []
  const fh = await open(busyHistoryPath(home, computer), constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null)
  if (!fh) return []
  try {
    const st = await fh.stat()
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return []
    const out: BusyPoint[] = []
    for (const line of (await fh.readFile('utf8')).split('\n')) {
      const p = line ? parsePoint(line) : null
      if (p && p.t > (out.at(-1)?.t ?? 0)) out.push(p)
    }
    return out.slice(-BUSY_MAX_POINTS)
  } catch { return [] } finally { await fh.close().catch(() => {}) }
}

/** A computer was removed: its history goes with it. */
export async function forgetBusyHistory(home: string, computer: string): Promise<void> {
  if (WORKER_NAME_RE.test(computer)) await rm(busyHistoryPath(home, computer), { force: true }).catch(() => {})
}

/** The names a history may be kept for; null when the list of workers cannot be read (then nothing is removed). */
async function knownComputers(authDirPath: string): Promise<Set<string> | null> {
  try {
    const text = await readFile(workersPath(authDirPath), 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return '{}'; throw e })
    return new Set([LOCAL_WORKER, ...sanitizeWorkers(JSON.parse(text)).workers.map(w => w.name)])
  } catch { return null }
}

/** The readings of the 5 minutes under way. */
interface Open { slot: number; cpu: number[]; memory: number[]; jobs: number; disk?: number }
interface Computer { enrollment?: string; open: Open | null; recent: { at: number; cpu?: number; memory: number; total: number; cores: number }[] }

const average = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length

function pointOf(o: Open): BusyPoint {
  return {
    t: o.slot / 1000,
    ...(o.cpu.length ? { c: Math.round(average(o.cpu)), h: Math.round(Math.max(...o.cpu)) } : {}),
    ...(o.memory.length ? { m: Math.round(average(o.memory)) } : {}),
    j: Math.min(99, o.jobs),
    ...(o.disk !== undefined ? { d: Math.round(o.disk / 1024 ** 3 * 10) / 10 } : {}),
  }
}

/** Two halves of the same 5 minutes (the dashboard started again in between). */
function joined(a: BusyPoint, b: BusyPoint): BusyPoint {
  const mean = (x?: number, y?: number) => x === undefined ? y : y === undefined ? x : Math.round((x + y) / 2)
  const c = mean(a.c, b.c), m = mean(a.m, b.m)
  return { t: a.t, ...(c !== undefined ? { c, h: Math.max(a.h ?? c, b.h ?? c) } : {}), ...(m !== undefined ? { m } : {}), j: Math.max(a.j, b.j), ...(b.d ?? a.d) !== undefined ? { d: b.d ?? a.d } : {} }
}

/** `points` with `p` as the newest. Points at or after it were written by a clock that was ahead and has been set back: they go, or time would run backwards. */
function withPoint(points: readonly BusyPoint[], p: BusyPoint): BusyPoint[] {
  const same = points.find(x => x.t === p.t)
  return [...points.filter(x => x.t < p.t), same ? joined(same, p) : p].slice(-BUSY_MAX_POINTS)
}

export function createBusyHistory(o: { home: string; authDirPath: string; now?: () => number; log?: (line: string) => void }): BusyHistory {
  const now = o.now ?? Date.now
  const log = o.log ?? ((l: string) => console.error(`daemon: computer history: ${l}`))
  const computers = new Map<string, Computer>()
  const slotOf = (t: number) => Math.floor(t / BUSY_SLOT_MS) * BUSY_SLOT_MS
  let saidWhy = ''

  // One write at a time, and none while the sweep removes files.
  let chain: Promise<unknown> = Promise.resolve()
  const serial = (fn: () => Promise<void>): Promise<void> => {
    const run = chain.then(fn).then(() => { saidWhy = '' }, (e: unknown) => {
      // A full disk must not fill the log too: the same reason is said once.
      const why = e instanceof Error ? e.message : String(e)
      if (why !== saidWhy) log(`could not be written: ${why}`)
      saidWhy = why
    })
    chain = run
    return run
  }

  const write = (computer: string, done: Open) => serial(async () => {
    const points = withPoint(await readBusyPoints(o.home, computer), pointOf(done))
    await mkdir(busyHistoryDir(o.home), { recursive: true, mode: 0o700 })
    await writeFileAtomic(busyHistoryPath(o.home, computer), points.map(p => `${JSON.stringify(p)}\n`).join(''), { mode: 0o600 })
  })

  return {
    note: async (computer, { machine, jobs, diskFreeBytes }, enrollment) => {
      const use = usageOf({ memory: { totalBytes: machine.totalMemBytes, freeBytes: machine.availableMemBytes }, cpuCores: machine.cores, load1: machine.load1, cpuBusy: machine.cpuBusy })
      if (!use || !WORKER_NAME_RE.test(computer)) return
      const at = now()
      const slot = slotOf(at)
      let c = computers.get(computer)
      if (!c || c.enrollment !== enrollment) computers.set(computer, c = { ...(enrollment ? { enrollment } : {}), open: null, recent: [] })
      const over = c.open && c.open.slot !== slot ? c.open : null
      if (!c.open || over) c.open = { slot, cpu: [], memory: [], jobs: 0 }
      if (use.cpuPct !== null) c.open.cpu.push(use.cpuPct)
      c.open.memory.push(use.memoryPct)
      c.open.jobs = Math.max(c.open.jobs, jobs)
      // The newest: what is left now, not an average.
      if (diskFreeBytes !== undefined && Number.isFinite(diskFreeBytes) && diskFreeBytes >= 0) c.open.disk = diskFreeBytes
      c.recent = [...c.recent.filter(r => r.at <= at && at - r.at < BUSY_SLOT_MS), { at, ...(use.cpuPct !== null ? { cpu: use.cpuPct } : {}), memory: use.memoryPct, total: machine.totalMemBytes, cores: machine.cores }]
      if (over) await write(computer, over)
    },
    points: async (computer, days) => {
      const at = now()
      const kept = await readBusyPoints(o.home, computer)
      const open = computers.get(computer)?.open
      const all = open ? withPoint(kept, pointOf(open)) : kept
      return all.filter(p => p.t * 1000 > at - days * 86_400_000 && p.t * 1000 <= at)
    },
    now: computer => {
      const at = now()
      const heard = (computers.get(computer)?.recent ?? []).filter(r => r.at <= at)
      const last = heard.at(-1)
      if (!last || at - last.at > LAST_READING_MS) return null
      const lately = heard.filter(r => at - r.at < BUSY_SLOT_MS)
      const from = lately.length ? lately : [last]
      const cpu = from.flatMap(r => r.cpu === undefined ? [] : [r.cpu])
      return { at: last.at, ...(cpu.length ? { cpuPct: Math.round(average(cpu)) } : {}), memoryPct: Math.round(average(from.map(r => r.memory))), memoryTotalBytes: last.total, cores: last.cores }
    },
    sweep: async ({ all } = {}) => {
      const slot = slotOf(now())
      const known = await knownComputers(o.authDirPath)
      for (const [computer, c] of computers) {
        if (known && !known.has(computer)) { computers.delete(computer); continue }
        const done = c.open
        if (!done || (!all && done.slot === slot)) continue
        c.open = null
        void write(computer, done)
      }
      // Removed in another process (`seeyourai worker revoke`), or left by a write that was cut off.
      if (known) await serial(async () => {
        for (const n of await readdir(busyHistoryDir(o.home)).catch(() => [] as string[])) {
          if (!known.has(n.replace(/\.ndjson$/, ''))) await rm(join(busyHistoryDir(o.home), n), { force: true })
        }
      })
      await chain
    },
  }
}

/** The dashboard's part: a reading of this computer every minute, and the sweep. */
export function keepBusyHistory(o: { history: BusyHistory; jobs: Pick<JobService, 'list'>; machine?: () => Promise<MachineSample | null>; everyMs?: number; /** Disk free here, in bytes (the home volume); absent = not kept. */ diskFree?: () => Promise<number | null> }): { cancel: () => void; /** A stopping dashboard: what is not written yet is written. */ stop: () => Promise<void> } {
  let looking = false
  const look = async () => {
    if (looking) return
    looking = true
    try {
      const machine = await (o.machine ?? readMachine)().catch(() => null)
      const disk = await o.diskFree?.().catch(() => null)
      if (machine) await o.history.note(LOCAL_WORKER, { machine, jobs: (await o.jobs.list({ worker: LOCAL_WORKER })).filter(takesSlot).length, ...(typeof disk === 'number' ? { diskFreeBytes: disk } : {}) })
      await o.history.sweep()
    } catch { /* the next look tries again */ } finally { looking = false }
  }
  // The first soon after the start, so the page has something to say; then once a minute.
  const first = setTimeout(() => void look(), Math.min(5_000, o.everyMs ?? 60_000))
  const timer = setInterval(() => void look(), o.everyMs ?? 60_000)
  first.unref?.()
  timer.unref?.()
  const end = () => { clearTimeout(first); clearInterval(timer) }
  return { cancel: end, stop: async () => { end(); await o.history.sweep({ all: true }) } }
}
