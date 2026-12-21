// `worker inspect`: a read-only look at an enrolled worker's health, sent over the same signed
// command path as info, update and restart (worker-commands.ts). The worker answers with a fixed
// set of facts about itself; the request carries no path and no argument, and nothing on the
// worker walks a folder to answer it. The answer is redacted and capped on BOTH sides: the
// worker sends it that way, and the primary checks it again before keeping or showing it.

import { maskSecrets } from '../lib/core/mask-secrets.ts'
import { redactSecrets } from '../lib/core/redact-secrets.ts'

export interface WorkerInspectAgent {
  name: string
  status: string
}

export interface WorkerInspect {
  version: string
  /** The worker's check of the release it runs (worker-self-check.ts); absent when none has run. */
  selfCheck?: { status: 'running' | 'passed' | 'failed'; version: string; reason?: string }
  /** The volume its seeyourai home is on. */
  disk: { totalBytes: number; freeBytes: number } | null
  /** A job holds the worker's job lock right now. */
  jobRunning: boolean
  /** How many job slots are in use (absent from a worker that runs one job at a time). */
  jobsRunning?: number
  /** Paused (a failed self-check, or `worker stop`): it takes no jobs. */
  paused: boolean
  uptimeSec: number
  agents: WorkerInspectAgent[]
  /** The last lines of the worker's own manage log, secrets redacted, oldest first. */
  log: string[]
  /** Some of the log or the agent list was left out to stay under INSPECT_MAX_BYTES. */
  truncated?: true
  collectedAt: number
}

/** The whole answer, as JSON, is never bigger than this. */
export const INSPECT_MAX_BYTES = 16 * 1024
/** How many log lines the worker sends at most. */
export const INSPECT_LOG_LINES = 50
/** A longer log line is cut to this many characters. */
export const INSPECT_LINE_MAX = 400
const MAX_AGENTS = 200
/** How much of the end of the log file is read to find the last lines: the file is never read whole. */
export const INSPECT_LOG_READ_BYTES = 64 * 1024

/** Control characters (a terminal escape included) become spaces: the CLI prints these lines as they are. */
const plain = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')

/** One log line as it may leave the worker: secrets masked, no control characters, cut to INSPECT_LINE_MAX. */
export function redactLogLine(line: string): string {
  const masked = redactSecrets(maskSecrets(plain(line), { strict: true }))
  return masked.length > INSPECT_LINE_MAX ? `${masked.slice(0, INSPECT_LINE_MAX - 1)}…` : masked
}

/** The last `n` non-empty lines of a log's tail (the bytes read from its end; a first partial line is dropped when cut). */
export function lastLines(tail: string, n: number, cut: boolean): string[] {
  const lines = tail.replace(/\r/g, '').split('\n')
  if (cut) lines.shift()
  return lines.filter(l => l.trim() !== '').slice(-n)
}

const size = (i: WorkerInspect) => Buffer.byteLength(JSON.stringify(i), 'utf8')

/**
 * Redact and cap an answer: the last INSPECT_LOG_LINES lines, each redacted and cut, then the
 * oldest lines and finally the last agents dropped until the JSON fits in INSPECT_MAX_BYTES.
 */
export function boundInspect(i: WorkerInspect): WorkerInspect {
  const text = (s: string) => plain(s).slice(0, 128)
  const log = i.log.slice(-INSPECT_LOG_LINES).map(redactLogLine)
  const agents = i.agents.slice(0, MAX_AGENTS).map(a => ({ name: text(a.name), status: text(a.status) }))
  let truncated = i.truncated === true || i.log.length > log.length || i.agents.length > agents.length
  const out: WorkerInspect = {
    version: text(i.version),
    ...(i.selfCheck ? { selfCheck: { status: i.selfCheck.status, version: text(i.selfCheck.version), ...(i.selfCheck.reason ? { reason: redactLogLine(i.selfCheck.reason).slice(0, 200) } : {}) } } : {}),
    disk: i.disk, jobRunning: i.jobRunning, ...(typeof i.jobsRunning === 'number' ? { jobsRunning: i.jobsRunning } : {}), paused: i.paused, uptimeSec: i.uptimeSec, agents, log, collectedAt: i.collectedAt,
  }
  // Room for the flag itself, so adding it never pushes the answer over.
  const room = INSPECT_MAX_BYTES - 20
  while (size(out) > room && out.log.length) { out.log.shift(); truncated = true }
  while (size(out) > room && out.agents.length) { out.agents.pop(); truncated = true }
  return truncated ? { ...out, truncated: true } : out
}

/** The answer comes from another machine: check every field, then redact and cap it again. Null = unreadable. */
export function parseWorkerInspect(value: unknown): WorkerInspect | null {
  const record = (v: unknown) => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
  const text = (v: unknown): v is string => typeof v === 'string' && v.length <= 128
  const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
  const r = record(value)
  if (!r) return null
  const { version, selfCheck, disk, jobRunning, paused, uptimeSec, agents, log, truncated, collectedAt } = r
  if (!text(version) || typeof jobRunning !== 'boolean' || typeof paused !== 'boolean' || !number(uptimeSec) || !number(collectedAt)) return null
  if (!Array.isArray(agents) || agents.length > 10_000 || !Array.isArray(log) || log.length > 10_000) return null
  let storage: WorkerInspect['disk'] = null
  if (disk !== null) {
    const d = record(disk)
    if (!d || !number(d.totalBytes) || !number(d.freeBytes)) return null
    storage = { totalBytes: d.totalBytes, freeBytes: d.freeBytes }
  }
  const agentList: WorkerInspectAgent[] = []
  for (const a of agents) {
    const ar = record(a)
    if (!ar || !text(ar.name) || !text(ar.status)) return null
    agentList.push({ name: ar.name, status: ar.status })
  }
  if (!log.every((l): l is string => typeof l === 'string' && l.length <= 64 * 1024)) return null
  // Lenient, as in worker info: a malformed check is left out.
  const sc = record(selfCheck)
  const check = sc && ['running', 'passed', 'failed'].includes(sc.status as string) && text(sc.version)
    ? { status: sc.status as 'running' | 'passed' | 'failed', version: sc.version, ...(typeof sc.reason === 'string' ? { reason: sc.reason.slice(0, 2000) } : {}) }
    : undefined
  return boundInspect({
    version, ...(check ? { selfCheck: check } : {}), disk: storage, jobRunning, ...(number(r.jobsRunning) ? { jobsRunning: Math.min(10, Math.floor(r.jobsRunning)) } : {}), paused, uptimeSec,
    agents: agentList, log, ...(truncated === true ? { truncated: true as const } : {}), collectedAt,
  })
}

/** Why the primary will not send `inspect` to a worker, from what it last reported; null = it may. */
export function inspectRefusal(worker: string, info: { version: string; commands?: string[] } | null): string | null {
  if (!info) return `${worker} has not reported to this computer yet, so it cannot be inspected. Check it is running: seeyourai worker status (on that computer)`
  if (info.commands?.includes('inspect')) return null
  return `${worker} is on an older release (v${info.version}) that cannot be inspected. Update it first: seeyourai worker update ${worker}`
}

const fmtBytes = (n: number) => n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${Math.round(n / 1024 ** 2)} MB` : `${Math.round(n / 1024)} KB`
const fmtUptime = (sec: number) => {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60)
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`
}

/** The answer in plain lines, for the CLI (and anything else that shows it as text). */
export function inspectLines(worker: string, i: WorkerInspect): string[] {
  const check = i.selfCheck
    ? `${i.selfCheck.status} on v${i.selfCheck.version}${i.selfCheck.reason ? ` (${i.selfCheck.reason})` : ''}`
    : 'none yet'
  return [
    `Worker: ${worker}`,
    `Version: v${i.version}`,
    `Self-check: ${check}`,
    `Disk: ${i.disk ? `${fmtBytes(i.disk.freeBytes)} free / ${fmtBytes(i.disk.totalBytes)} total` : 'unknown'}`,
    `Job: ${i.jobRunning ? (i.jobsRunning && i.jobsRunning > 1 ? `${i.jobsRunning} are running` : 'one is running') : 'none running'}${i.paused ? ' (paused: takes no jobs)' : ''}`,
    `Uptime: ${fmtUptime(i.uptimeSec)}`,
    `Agents: ${i.agents.length ? i.agents.map(a => `${a.name} (${a.status.toLowerCase()})`).join(', ') : 'none'}`,
    `Log (last ${i.log.length} line${i.log.length === 1 ? '' : 's'} of its manage log, secrets redacted${i.truncated ? ', shortened to fit' : ''}):`,
    ...(i.log.length ? i.log.map(l => `  ${l}`) : ['  (empty)']),
  ]
}
