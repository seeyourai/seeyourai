// What `seeyourai worker list` shows per worker, read from the files the daemon already keeps: the last info report
// the worker sent (worker-commands/info/<name>.json) and the jobs folder. Nothing here reads a key, a token hash or an
// address; only a name, a time, a job id, a version and which tools are installed.
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commandsDir, parseWorkerInfo, readSeen, usageWords, type WorkerInfo } from './worker-commands.ts'
import { autoRoom } from './local-jobs.ts'
import { heldInUse, type InUse, inUseWords, mostNow } from './in-use.ts'
import type { WorkerCapacity } from './worker-tokens.ts'
import { factsOfInfo, metNeeds, type JobNeed } from './needs.ts'
import { selfCheckWords } from './worker-self-check.ts'
import { jobsDir } from './job-files.ts'
import type { Unreachable } from './lost-words.ts'
import { unreachableFrom } from './repo-access.ts'
import { WORKER_NAME_RE } from './worker-tokens.ts'
import { aboutOfJob } from '../harness/which.ts'

/** A worker heard from this recently counts as connected (the same window the dashboard uses). */
export const CONNECTED_MS = 60_000
/**
 * A worker not connected now but heard from within this long (or with a job of its own open) is away for a moment: a
 * reconnect, a restart, a long poll in between. A job placed while it is away waits in its queue instead of being refused.
 */
export const BRIEFLY_AWAY_MS = 10 * 60_000

export interface WorkerLine { connected: boolean; lastSeen: number | null; jobId: string | null; /** Jobs open on it now (live instances left out). */ busy: number; /** "memory 41% · CPU 12%" from its last report. */ usage: string | null; version: string | null; harnesses: string[]; selfCheck: string | null; /** The `--needs` words it meets (workers/needs.ts). */ needs: JobNeed[]; /** What its jobs cannot reach now (repo-access.ts). */ unreachable?: Unreachable[]; /** Someone is using it, by its last report. */ inUse?: InUse }

const ACTIVE = new Set(['claimed', 'running'])

export async function workerLines(home: string, workers: ReadonlyArray<{ name: string; tokenHash: string }>, now: number): Promise<Map<string, WorkerLine>> {
  const out = new Map<string, WorkerLine>()
  const jobs: Array<{ id: string; worker: string; status: string; beatAt: number; instance: boolean }> = []
  for (const n of await readdir(jobsDir(home)).catch(() => [] as string[])) {
    const m = /^(j-[a-z0-9]+)\.json$/.exec(n)
    if (!m) continue
    try {
      const j = JSON.parse(await readFile(join(jobsDir(home), n), 'utf8')) as { worker?: unknown; status?: unknown; beatAt?: unknown; claimedAt?: unknown; instance?: unknown }
      if (typeof j.worker === 'string' && typeof j.status === 'string') jobs.push({ id: m[1]!, worker: j.worker, status: j.status, beatAt: typeof j.beatAt === 'number' ? j.beatAt : typeof j.claimedAt === 'number' ? j.claimedAt : 0, instance: typeof j.instance === 'string' })
    } catch { /* torn or unreadable: skip */ }
  }
  const polled = await readSeen(home)
  const cut = await unreachableFrom(home, now)
  for (const w of workers) {
    let version: string | null = null
    let harnesses: string[] = []
    let selfCheck: string | null = null
    let usage: string | null = null
    let needs: JobNeed[] = []
    let inUse: InUse | undefined
    let seen = 0
    if (WORKER_NAME_RE.test(w.name)) {
      try {
        const p = JSON.parse(await readFile(join(commandsDir(home), 'info', `${w.name}.json`), 'utf8')) as { info?: unknown; enrollment?: unknown; savedAt?: unknown }
        const info = p.enrollment === w.tokenHash ? parseWorkerInfo(p.info) : null
        if (info) {
          version = /^[0-9A-Za-z.+-]{1,40}$/.test(info.version) ? info.version : 'unknown'
          harnesses = (Object.entries(info.harnesses) as [string, boolean][]).filter(([, ok]) => ok).map(([k]) => aboutOfJob(k)?.bin ?? k)
          selfCheck = selfCheckWords(info.selfCheck)
          usage = usageWords(info)
          needs = metNeeds(factsOfInfo(info))
          inUse = info.inUse ?? undefined
          seen = typeof p.savedAt === 'number' ? p.savedAt : 0
        }
      } catch { /* never reported */ }
    }
    seen = Math.max(seen, polled[w.tokenHash] ?? 0)
    const active = jobs.filter(j => j.worker === w.name && ACTIVE.has(j.status)).sort((a, b) => b.beatAt - a.beatAt)[0]
    if (active) seen = Math.max(seen, active.beatAt)
    out.set(w.name, { connected: seen > 0 && now - seen < CONNECTED_MS, lastSeen: seen || null, jobId: active?.id ?? null, busy: jobs.filter(j => j.worker === w.name && ACTIVE.has(j.status) && !j.instance).length, usage, version, harnesses, selfCheck, needs, ...(cut.has(w.name) ? { unreachable: cut.get(w.name)! } : {}), ...(inUse ? { inUse } : {}) })
  }
  return out
}

/** The worker's machine as its last report has it, or null when the report does not say enough. */
export const sampleOf = (info: WorkerInfo | null) => info && (typeof info.load1 === 'number' || typeof info.cpuBusy === 'number') && info.cpuCores > 0 && info.memory.totalBytes > 0
  ? { totalMemBytes: info.memory.totalBytes, availableMemBytes: info.memoryAvailableBytes ?? info.memory.freeBytes, cores: info.cpuCores, load1: info.load1 ?? 0, ...(typeof info.cpuBusy === 'number' ? { cpuBusy: info.cpuBusy } : {}) }
  : null
const lowDisk = (info: WorkerInfo | null, c: WorkerCapacity): boolean => !!info?.disk && info.disk.freeBytes < c.minFreeDiskGb * 1024 ** 3

/** Would this worker take one more job now, by its setting and its last report? In Auto with jobs running and nothing reported: no (it runs one at a time). `beside`: as in autoRoom; the job it is for only waits, so the limit of a computer in use does not count it (the worker itself decides). */
export function workerHasRoom(o: { busy: number; capacity: WorkerCapacity; info: WorkerInfo | null; beside?: boolean }): boolean {
  const { busy, capacity: c, info } = o
  if (busy >= (o.beside ? c.cap : mostNow(c, info))) return false
  if (!c.auto) return true
  if (lowDisk(info, c)) return false
  const m = sampleOf(info)
  return busy === 0 || (!!m && autoRoom(m, c, { running: busy, ...(o.beside ? { beside: true } : {}) }).room > 0)
}

/**
 * Why a job queued on a connected worker has not started while that worker still has free job slots (null when every slot is
 * taken: then it truly waits behind the jobs there). In Auto the worker itself asks for another job only while its memory,
 * load and free disk stay inside the owner's shares (worker-agent.ts roomForAnotherJob), so the primary hands nothing out
 * and the queue looks stuck behind whatever runs there, a job blocked on a question included. Said from the worker's last
 * report, with its age; a fixed setting with a free slot says only that the worker has not asked yet. While someone is using it, that is why.
 */
export function workerHoldWords(o: { worker: string; busy: number; capacity: WorkerCapacity; info: WorkerInfo | null; now: number }): string | null {
  const { worker, busy, capacity: c, info } = o
  const held = heldInUse(c, info)
  if (held !== null && busy >= held) return inUseWords(worker, held)
  // Every slot taken, or nothing running (with none running the worker always asks for one): nothing to explain here.
  if (busy >= c.cap || busy === 0) return null
  const slots = `${busy} of up to ${c.cap} running`
  if (!c.auto) return `${worker} has a free slot (${slots}) but has not asked for this job yet`
  const age = info ? `its report ${ago(o.now - info.collectedAt)}` : 'no report from it yet'
  if (lowDisk(info, c)) {
    return `waiting for room on ${worker} (disk: ${(info!.disk!.freeBytes / 1024 ** 3).toFixed(1)} GB free, under the ${c.minFreeDiskGb} GB kept free; ${slots}; ${age})`
  }
  const m = sampleOf(info)
  if (m) {
    const r = autoRoom(m, c, { running: busy, where: worker })
    if (r.why) return `${r.why.replace(/\)$/, '')}; ${slots}; ${age})`
  }
  return `waiting for room on ${worker} (${slots}; in Auto it takes another job only while memory stays under ${c.memoryPct}% and CPU under ${c.cpuPct}%, with disk left for the jobs that just started${info ? `; ${age}${usageWords(info) ? `: ${usageWords(info)}` : ''}` : ''})`
}

export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 90) return `${s}s ago`
  if (s < 5400) return `${Math.round(s / 60)}m ago`
  if (s < 129600) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86400)}d ago`
}
