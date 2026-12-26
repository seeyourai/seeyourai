// The Claude plan meter over time, per account: a small history of the 7-day meter, and what can
// be worked out from it (all estimates).
//
//   <home>/usage/plan-meter.jsonl   {at, account, computer, fiveHourPct, sevenDayPct, sevenDayResetsAt}
//   <home>/usage/plan-meter.archive/YYYY-MM.jsonl   finished months, read before it (lib/core/segments.ts)
//
// One line per account per change (plus a heartbeat so a flat meter still shows it was watched),
// kept 60 days. `account` is the masked label the AI setup shows, never an address.
//
// From the samples and the equivalent API cost of the same account's usage over the same windows:
//   - dollars per 1% of the weekly meter (calibration; hidden until there is enough to say),
//   - burn rate in % per day over the last 24 hours, and where that lands at the next reset,
//   - pace: % of the week used against % of the week gone.
// There is no one-to-one mapping between dollars and the meter; every derived number is an estimate
// and carries the window and sample size it came from. All the maths here is pure and takes `now`.

import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { archiveFilesSync } from '../lib/core/segments.ts'
import { recentUse, recentUseText, type RecentUseSpan } from './recent.ts'
import { hourlyWork, type HourlyWork } from './hourly.ts'
import { pacePerDay, pacePerDayWords, STEADY_WEEK, type PacePerDay } from './pace.ts'

export const RETENTION_DAYS = 60
/** An unchanged meter is written again after this long, so the history shows it was still watched. */
export const HEARTBEAT_MS = 60 * 60_000
/** The estimate stays hidden until the samples span this long ... */
export const MIN_SPAN_MS = 6 * 3_600_000
/** ... and the meter has risen this many points. */
export const MIN_RISE_PTS = 5
export const WEEK_MS = 7 * 86_400_000
const DAY_MS = 86_400_000
const BUCKET_MS = 10 * 60_000

export interface MeterSample {
  /** ISO time the meter was read. */
  at: string
  /** The masked account label the AI setup shows. */
  account: string
  computer: string
  fiveHourPct: number
  sevenDayPct: number
  sevenDayResetsAt: string | null
}

export const meterFile = (home: string): string => join(home, 'usage', 'plan-meter.jsonl')

const ms = (iso: string): number => Date.parse(iso)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function parseLine(line: string): MeterSample | null {
  try {
    const o = JSON.parse(line) as Record<string, unknown>
    const at = typeof o.at === 'string' && Number.isFinite(Date.parse(o.at)) ? o.at : null
    const seven = num(o.sevenDayPct)
    if (!at || typeof o.account !== 'string' || typeof o.computer !== 'string' || seven === null) return null
    return {
      at, account: o.account, computer: o.computer, fiveHourPct: num(o.fiveHourPct) ?? 0, sevenDayPct: seven,
      sevenDayResetsAt: typeof o.sevenDayResetsAt === 'string' ? o.sevenDayResetsAt : null,
    }
  } catch {
    return null // a torn last line
  }
}

/** The month an archive is named for (YYYY-MM) is over by this time; null when the name is no month. */
function archiveMonthEnd(file: string): number | null {
  const m = /(\d{4})-(\d{2})[^/]*\.jsonl$/.exec(file)
  return m ? Date.UTC(Number(m[1]), Number(m[2]), 1) : null
}

/**
 * The plan meter's samples, oldest first: the archives (plan-meter.archive/YYYY-MM.jsonl, finished
 * months) then the live file. An archive whose month ended before the retention window is skipped
 * without being read. With no archive folder it is the live file alone, as ever.
 */
export function readSamples(home: string, now = Date.now()): MeterSample[] {
  const live = meterFile(home)
  const out: MeterSample[] = []
  for (const f of archiveFilesSync(live)) {
    const end = archiveMonthEnd(f)
    if (end !== null && end < now - RETENTION_DAYS * DAY_MS) continue
    out.push(...readFileSamples(f))
  }
  out.push(...readFileSamples(live))
  return out
}

/** One file's samples. */
function readFileSamples(file: string): MeterSample[] {
  try {
    return readFileSync(file, 'utf8').split('\n').flatMap(l => (l.trim() ? parseLine(l) ?? [] : []))
  } catch {
    return []
  }
}

/** Samples inside the retention window (pure). */
export function pruneSamples(samples: readonly MeterSample[], now: number, days = RETENTION_DAYS): MeterSample[] {
  const from = now - days * DAY_MS
  return samples.filter(s => Date.parse(s.at) >= from)
}

function tail(file: string, bytes = 8192): string {
  const fd = openSync(file, 'r')
  try {
    const size = statSync(file).size
    const len = Math.min(size, bytes)
    const buf = Buffer.alloc(len)
    readSync(fd, buf, 0, len, size - len)
    return buf.toString('utf8')
  } finally {
    closeSync(fd)
  }
}

/** The newest line of `account` + `computer` in the file's tail, or null. */
function lastOf(file: string, account: string, computer: string): MeterSample | null {
  const lines = tail(file).split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const s = lines[i]!.trim() ? parseLine(lines[i]!) : null
    if (s && s.account === account && s.computer === computer) return s
  }
  return null
}

/** The newest sample of `account` + `computer`: in the live file's tail, else (a file just started) the newest archive's. */
function lastSample(live: string, account: string, computer: string): MeterSample | null {
  if (existsSync(live)) {
    const s = lastOf(live, account, computer)
    if (s) return s
  }
  const newest = archiveFilesSync(live).at(-1)
  return newest ? lastOf(newest, account, computer) : null
}

/** Two reset times are the same one when they differ by less than this (the API's own sub-second jitter). */
export const RESET_JITTER_MS = 5_000

const sameReset = (a: string, b: string): boolean => Math.abs(ms(a) - ms(b)) < RESET_JITTER_MS

/**
 * True when `next` cannot belong to the account whose newest sample is `last`: its reset time differs and the
 * window `last` described had not ended yet at `next`'s time. A genuine weekly reset (the old window is over)
 * is not a contradiction. Samples without a reset time say nothing.
 */
export function contradicts(last: MeterSample | null, next: MeterSample): boolean {
  if (!last?.sevenDayResetsAt || !next.sevenDayResetsAt) return false
  if (!Number.isFinite(ms(last.sevenDayResetsAt)) || !Number.isFinite(ms(next.sevenDayResetsAt))) return false
  return !sameReset(last.sevenDayResetsAt, next.sevenDayResetsAt) && ms(next.at) < ms(last.sevenDayResetsAt) - RESET_JITTER_MS
}

/** The newest recorded sample of `account` on `computer` (live file tail, else the newest archive). */
export function lastRecorded(home: string, account: string, computer: string): MeterSample | null {
  return lastSample(meterFile(home), account, computer)
}

/** True when `next` says nothing the last line did not, and that line is not yet old. */
export function unchanged(last: MeterSample | null, next: MeterSample): boolean {
  return !!last && last.fiveHourPct === next.fiveHourPct && last.sevenDayPct === next.sevenDayPct &&
    last.sevenDayResetsAt === next.sevenDayResetsAt && Date.parse(next.at) - Date.parse(last.at) < HEARTBEAT_MS
}

/** Append a sample unless nothing changed; drop what is past 60 days (checked on the first line, so
 *  the file is rewritten about once a day, not read every minute). True when a line was written. */
export function recordSample(home: string, sample: MeterSample, now = Date.parse(sample.at)): boolean {
  const file = meterFile(home)
  mkdirSync(join(home, 'usage'), { recursive: true })
  if (unchanged(lastSample(file, sample.account, sample.computer), sample)) return false
  // A torn last line (a write cut short) must not swallow this one.
  const torn = existsSync(file) && statSync(file).size > 0 && !tail(file, 1).endsWith('\n')
  appendFileSync(file, (torn ? '\n' : '') + JSON.stringify(sample) + '\n')
  pruneFile(home, now)
  return true
}

/** What a worker may send: the meter only. The computer is the worker's enrolled name, set by the primary. */
export type WireMeterSample = Omit<MeterSample, 'computer'>

/** At most this many samples travel in one report. */
export const MAX_WIRE_SAMPLES = 20

/** Samples from another machine, kept only if well formed (never trusted for anything else). */
export function parseWireSamples(value: unknown): WireMeterSample[] {
  if (!Array.isArray(value)) return []
  const out: WireMeterSample[] = []
  for (const v of value.slice(0, MAX_WIRE_SAMPLES)) {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    const pct = (x: unknown): number | null => { const n = num(x); return n !== null && n >= 0 && n <= 100 ? n : null }
    const seven = pct(o.sevenDayPct), five = pct(o.fiveHourPct)
    if (typeof o.at !== 'string' || !Number.isFinite(Date.parse(o.at)) || typeof o.account !== 'string' || !o.account || o.account.length > 128 || seven === null) continue
    const reset = typeof o.sevenDayResetsAt === 'string' && Number.isFinite(Date.parse(o.sevenDayResetsAt)) ? o.sevenDayResetsAt : null
    out.push({ at: o.at, account: o.account, fiveHourPct: five ?? 0, sevenDayPct: seven, sevenDayResetsAt: reset })
  }
  return out
}

/** Append a worker's samples under its computer name, skipping any (account, computer, sample time) already
 *  there. Returns how many lines were written. */
export function recordRemoteSamples(home: string, computer: string, samples: readonly WireMeterSample[], now = Date.now()): number {
  if (!samples.length) return 0
  const file = meterFile(home)
  mkdirSync(join(home, 'usage'), { recursive: true })
  const seen = new Set(readSamples(home).filter(s => s.computer === computer).map(s => `${s.account}\n${Date.parse(s.at)}`))
  const fresh: MeterSample[] = []
  for (const w of [...samples].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const key = `${w.account}\n${Date.parse(w.at)}`
    if (seen.has(key) || Date.parse(w.at) < now - RETENTION_DAYS * DAY_MS || Date.parse(w.at) > now + 3_600_000) continue
    seen.add(key)
    fresh.push({ ...w, computer })
  }
  if (!fresh.length) return 0
  const torn = existsSync(file) && statSync(file).size > 0 && !tail(file, 1).endsWith('\n')
  appendFileSync(file, (torn ? '\n' : '') + fresh.map(s => JSON.stringify(s)).join('\n') + '\n')
  pruneFile(home, now)
  return fresh.length
}

/** The worker's side: the oldest unsent samples taken on THIS computer (`computer`, as recordSample names it) after
 *  `afterMs`, oldest first, meter fields only. Oldest first so a backlog catches up over later reports; samples another
 *  computer sent here are never passed on. */
export function samplesToSend(home: string, afterMs: number, computer: string): WireMeterSample[] {
  return readSamples(home).filter(s => s.computer === computer && Date.parse(s.at) > afterMs).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(0, MAX_WIRE_SAMPLES)
    .map(({ at, account, fiveHourPct, sevenDayPct, sevenDayResetsAt }) => ({ at, account, fiveHourPct, sevenDayPct, sevenDayResetsAt }))
}

/** Rewrite the file without lines past retention, only when its first line is more than a day too old. */
export function pruneFile(home: string, now: number): void {
  const file = meterFile(home)
  let head: string
  try {
    const fd = openSync(file, 'r')
    try {
      const buf = Buffer.alloc(1024)
      head = buf.subarray(0, readSync(fd, buf, 0, 1024, 0)).toString('utf8').split('\n')[0]!
    } finally {
      closeSync(fd)
    }
  } catch {
    return
  }
  const first = parseLine(head)
  if (!first || Date.parse(first.at) >= now - (RETENTION_DAYS + 1) * DAY_MS) return
  // The live file only: finished months are not rewritten into it.
  const kept = pruneSamples(readFileSamples(file), now)
  writeFileAtomicSync(file, kept.map(s => JSON.stringify(s)).join('\n') + (kept.length ? '\n' : ''))
}

// ---- cost buckets from other computers ----
//
//   <home>/usage/plan-meter.costs/<computer>.json   {"<bucket start ms>": equivalent cost USD}
//
// A worker sends its own 10-minute equivalent-cost buckets (numbers only: no project, session, prompt or file
// name) so the meter's calibration can see the usage on that computer. Kept per worker, pruned to the window.

/** At most this many buckets travel in one report (about 3 days); a backlog catches up over later reports. */
export const MAX_WIRE_BUCKETS = 450

/** A worker not heard from in this long counts as not visible: its file is left out, so the estimate is withheld rather than built on old numbers. */
export const STALE_BUCKETS_MS = 6 * 3_600_000

export const costsDir = (home: string): string => join(home, 'usage', 'plan-meter.costs')
const safeComputer = (c: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(c)

/** Buckets from another machine, kept only if well formed: a bucket start that is a multiple of 10 minutes within the
 *  retention window, a finite cost between 0 and 100000, at most MAX_WIRE_BUCKETS of them. */
export function parseWireBuckets(value: unknown, now = Date.now()): CostBuckets {
  return parseBuckets(value, now, MAX_WIRE_BUCKETS)
}

/** The stored file holds up to the whole retention window (a bucket every 10 minutes), not just one request's worth. */
export const MAX_STORED_BUCKETS = RETENTION_DAYS * 144

function parseBuckets(value: unknown, now: number, cap: number): CostBuckets {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: CostBuckets = {}
  let n = 0
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (n >= cap) break
    const start = /^\d{1,15}$/.test(k) ? Number(k) : NaN
    if (!Number.isFinite(start) || start % BUCKET_MS !== 0 || start < now - RETENTION_DAYS * DAY_MS || start > now + 3_600_000) continue
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100_000) continue
    out[k] = v
    n++
  }
  return out
}

/** Merge a worker's buckets into its file (a bucket still filling can only grow, so the larger value wins), pruned to the window. Returns how many are kept. */
export function recordRemoteBuckets(home: string, computer: string, buckets: CostBuckets, now = Date.now()): number {
  if (!safeComputer(computer) || !Object.keys(buckets).length) return 0
  let kept: CostBuckets = {}
  try { kept = parseBuckets(JSON.parse(readFileSync(join(costsDir(home), `${computer}.json`), 'utf8')), now, MAX_STORED_BUCKETS) } catch { /* none yet, or torn */ }
  for (const [k, v] of Object.entries(buckets)) kept[k] = Math.max(kept[k] ?? 0, v)
  const from = now - RETENTION_DAYS * DAY_MS
  for (const k of Object.keys(kept)) if (Number(k) < from) delete kept[k]
  mkdirSync(costsDir(home), { recursive: true })
  writeFileAtomicSync(join(costsDir(home), `${computer}.json`), JSON.stringify(kept))
  return Object.keys(kept).length
}

/** Forget a worker's stored buckets (it was removed; one enrolled later under the same name starts clean). */
export function forgetRemoteBuckets(home: string, computer: string): void {
  if (!safeComputer(computer)) return
  try { rmSync(join(costsDir(home), `${computer}.json`), { force: true }) } catch { /* nothing stored */ }
}

/** Every worker's stored buckets, by computer name; a file that does not parse, or was last written more than STALE_BUCKETS_MS before `now`, is left out. */
export function readRemoteBuckets(home: string, now = Date.now()): Record<string, CostBuckets> {
  const out: Record<string, CostBuckets> = {}
  let names: string[] = []
  try { names = readdirSync(costsDir(home)) } catch { return out }
  for (const f of names) {
    const computer = f.replace(/\.json$/, '')
    if (!f.endsWith('.json') || !safeComputer(computer)) continue
    try {
      if (statSync(join(costsDir(home), f)).mtimeMs < now - STALE_BUCKETS_MS) continue
      out[computer] = parseBuckets(JSON.parse(readFileSync(join(costsDir(home), f), 'utf8')), now, MAX_STORED_BUCKETS)
    } catch { /* torn or foreign file */ }
  }
  return out
}

/** The worker's side: this computer's buckets from `afterMs` on (the bucket last sent is sent again, it may have grown), oldest first, capped. */
export function bucketsToSend(buckets: CostBuckets, afterMs: number): CostBuckets {
  const keys = Object.keys(buckets).filter(k => Number(k) >= afterMs && buckets[k]! >= 0 && Number.isFinite(buckets[k]!)).sort((a, b) => Number(a) - Number(b)).slice(0, MAX_WIRE_BUCKETS)
  return Object.fromEntries(keys.map(k => [k, buckets[k]!]))
}

// ---- the maths (pure) ----

/** Equivalent cost per 10-minute bucket (key = bucket start, epoch ms as text), one computer's. */
export type CostBuckets = Record<string, number>

export interface Calibration {
  /** Equivalent API dollars per 1% of the 7-day meter. */
  dollarsPer1Pct: number
  /** The windows it was measured over: first and last sample, ISO. */
  from: string
  to: string
  hours: number
  /** Points the meter rose across them. */
  risePts: number
  dollars: number
  samples: number
}

export interface AccountReport {
  account: string
  /** reportAccounts: the computers signed in to this account NOW (each one's newest sample is under it). In the Usage page's
   *  report (meter-run.ts): those whose new jobs and clones use it (plan-computers.ts). */
  computers: string[]
  /** Signed in to it, and new work there uses another account. */
  also?: string[]
  /** Signed in to it; which plan new work uses there is not known. */
  unsure?: string[]
  /** When a computer switched to this account (its first sample here after another account), last 7 days. */
  switches: { at: string; computer: string }[]
  /** The newest sample. */
  latest: MeterSample
  nowPct: number
  resetsAt: string | null
  /** % of the weekly meter used per day over the last 24 hours; null with under an hour of samples. */
  burnPerDay: number | null
  /** Where the meter lands at the next reset at that rate; null without a burn rate or a reset time. */
  projectedAtReset: number | null
  /** Used vs elapsed: `weekGonePct` of the 7 days have passed; ratio > 1 is ahead of an even pace. */
  pace: { usedPct: number; weekGonePct: number; ratio: number | null; perDay: PacePerDay } | null
  /** Meter points used in the last 1 h / 5 h / 24 h (see plan-recent.ts). */
  recentUse: RecentUseSpan[]
  calibration: Calibration | null
  /** Why `calibration` is missing, in words. */
  calibrationNote: string | null
  /** Up to ~84 points of the meter over the last 7 days. */
  spark: { at: string; pct: number }[]
  /** Work per hour over the meter window (168 hours up to the reset); absent when nothing is known. */
  hourly?: HourlyWork
  /** Computers on this account with no cost data here: the hourly bars leave their work out. */
  hourlyMissing?: string[]
  samples: number
}

/** A plan new work uses with no meter history here: no computer's first sign-in was on it this week. */
export interface UnmeteredPlan { account: string; computers: string[]; also: string[]; unsure: string[] }

function bucketsCost(b: CostBuckets, from: number, to: number): number {
  let t = 0
  for (let k = Math.floor(from / BUCKET_MS) * BUCKET_MS; k <= to; k += BUCKET_MS) t += b[String(k)] ?? 0
  return t
}

/** Samples of one reset period, keyed by the reset time rounded to the hour (the API's own jitters). */
function periods(samples: readonly MeterSample[]): MeterSample[][] {
  const by = new Map<number, MeterSample[]>()
  for (const s of samples) {
    if (!s.sevenDayResetsAt || !Number.isFinite(ms(s.sevenDayResetsAt))) continue
    const k = Math.round(ms(s.sevenDayResetsAt) / 3_600_000)
    by.set(k, [...(by.get(k) ?? []), s])
  }
  return [...by.values()].map(p => p.sort((a, b) => ms(a.at) - ms(b.at)))
}

/** The meter's rise over one period's samples: the sum of its upward steps. */
function rise(p: readonly MeterSample[]): number {
  let r = 0
  for (let i = 1; i < p.length; i++) r += Math.max(0, p[i]!.sevenDayPct - p[i - 1]!.sevenDayPct)
  return r
}

/**
 * Dollars per 1% of the 7-day meter: the equivalent cost of the account's usage over each reset
 * period's sampled window divided by the meter's rise over it, summed over the periods. Windows never
 * cross a reset. `costs` is per computer; a computer in the samples with no costs here (another
 * computer's usage this one cannot see) makes the estimate unavailable rather than wrong.
 */
export function calibrate(samples: readonly MeterSample[], costs: Readonly<Record<string, CostBuckets>>): { calibration: Calibration | null; note: string | null } {
  const blind = [...new Set(samples.map(s => s.computer))].filter(c => !costs[c])
  if (blind.length) {
    return { calibration: null, note: `Usage on ${blind.join(', ')} is not visible from here, so what this account costs per 1% cannot be told.` }
  }
  let spanMs = 0, risePts = 0, dollars = 0, n = 0
  let from = Infinity, to = -Infinity
  for (const p of periods(samples)) {
    if (p.length < 2) continue
    const a = ms(p[0]!.at), b = ms(p[p.length - 1]!.at)
    const r = rise(p)
    if (r <= 0 || b <= a) continue
    for (const c of new Set(p.map(s => s.computer))) dollars += bucketsCost(costs[c]!, a, b)
    spanMs += b - a
    risePts += r
    n += p.length
    from = Math.min(from, a)
    to = Math.max(to, b)
  }
  if (!n) return { calibration: null, note: 'Not enough yet: the meter has not moved across samples in one week.' }
  const hours = Math.round((spanMs / 3_600_000) * 10) / 10
  if (spanMs < MIN_SPAN_MS || risePts < MIN_RISE_PTS) {
    return { calibration: null, note: `Not enough yet: ${hours} h of samples and a ${Math.round(risePts * 10) / 10}-point rise; it needs ${MIN_SPAN_MS / 3_600_000} h and ${MIN_RISE_PTS} points.` }
  }
  if (dollars <= 0) return { calibration: null, note: 'No usage was costed over the sampled windows.' }
  return {
    calibration: { dollarsPer1Pct: dollars / risePts, from: new Date(from).toISOString(), to: new Date(to).toISOString(), hours, risePts: Math.round(risePts * 10) / 10, dollars, samples: n },
    note: null,
  }
}

/** Burn rate over the last 24 hours of the current reset period, and the pace against the week. */
export function burnAndPace(samples: readonly MeterSample[], now: number): Pick<AccountReport, 'burnPerDay' | 'projectedAtReset' | 'pace'> {
  const sorted = [...samples].sort((a, b) => ms(a.at) - ms(b.at))
  const last = sorted[sorted.length - 1]
  if (!last) return { burnPerDay: null, projectedAtReset: null, pace: null }
  const resetsMs = last.sevenDayResetsAt ? ms(last.sevenDayResetsAt) : NaN
  const hasReset = Number.isFinite(resetsMs) && resetsMs > now
  const key = hasReset ? Math.round(resetsMs / 3_600_000) : null
  const window = sorted.filter(s => ms(s.at) >= now - DAY_MS && (key === null || (s.sevenDayResetsAt !== null && Math.round(ms(s.sevenDayResetsAt) / 3_600_000) === key)))
  let burnPerDay: number | null = null
  if (window.length >= 2) {
    const span = ms(window[window.length - 1]!.at) - ms(window[0]!.at)
    if (span >= 3_600_000) burnPerDay = (rise(window) / span) * DAY_MS
  }
  const projectedAtReset = burnPerDay !== null && hasReset ? last.sevenDayPct + burnPerDay * ((resetsMs - now) / DAY_MS) : null
  let pace: AccountReport['pace'] = null
  if (hasReset) {
    const gone = Math.min(100, Math.max(0, (1 - (resetsMs - now) / WEEK_MS) * 100))
    pace = { usedPct: last.sevenDayPct, weekGonePct: gone, ratio: gone >= 1 ? last.sevenDayPct / gone : null, perDay: pacePerDay(last.sevenDayPct, resetsMs, now, burnPerDay) }
  }
  return { burnPerDay, projectedAtReset, pace }
}

/** At most `max` points, always keeping the first and last. */
export function downsample<T>(xs: readonly T[], max: number): T[] {
  if (xs.length <= max) return [...xs]
  const out: T[] = []
  for (let i = 0; i < max; i++) out.push(xs[Math.round((i * (xs.length - 1)) / (max - 1))]!)
  return out
}

/** How long a new reset time must hold to count as this account's own early reset. */
export const EARLY_RESET_MS = 15 * 60_000

/**
 * Drop samples that cannot belong to their account: after a login switch a sample of the NEW account's meter
 * could be filed under the old one. Per account, oldest first, the current window is the reset time of the
 * samples kept so far; a sample whose reset time disagrees (beyond the API's jitter) while that window has not
 * ended is dropped. Once the window is over, the new reset time is a genuine weekly reset and becomes current.
 * Nothing is reassigned: a dropped sample is not certainly anyone's.
 * A reset that comes early (the provider starts the week over) also looks foreign at first. What tells them apart
 * is time: a wrong label lasts minutes, so a new reset time this account still reports EARLY_RESET_MS later,
 * with the old one never seen again, is the account's own.
 */
export function dropForeignSamples(samples: readonly MeterSample[]): { kept: MeterSample[]; dropped: Set<MeterSample> } {
  const kept: MeterSample[] = []
  const dropped = new Set<MeterSample>()
  const current = new Map<string, string>() // account -> reset time of the window now
  const ordered = [...samples].sort((a, b) => ms(a.at) - ms(b.at))
  const isEarlyReset = (i: number, reset: string, old: string): boolean => {
    const later = ordered.slice(i + 1).filter(t => t.account === ordered[i]!.account && t.sevenDayResetsAt)
    return !later.some(t => sameReset(t.sevenDayResetsAt!, old)) &&
      later.some(t => sameReset(t.sevenDayResetsAt!, reset) && ms(t.at) - ms(ordered[i]!.at) >= EARLY_RESET_MS)
  }
  for (const [i, s] of ordered.entries()) {
    const reset = s.sevenDayResetsAt && Number.isFinite(ms(s.sevenDayResetsAt)) ? s.sevenDayResetsAt : null
    const cur = current.get(s.account)
    if (reset && cur && !sameReset(reset, cur) && ms(s.at) < ms(cur) - RESET_JITTER_MS && !isEarlyReset(i, reset, cur)) { dropped.add(s); continue }
    if (reset) current.set(s.account, reset)
    kept.push(s)
  }
  return { kept, dropped }
}

/** Where a computer's samples change over to `account` from another one (its first sample there), last 7 days. */
function switchesTo(account: string, samples: readonly MeterSample[], now: number): { at: string; computer: string }[] {
  const prev = new Map<string, string>()
  const out: { at: string; computer: string }[] = []
  for (const s of [...samples].sort((a, b) => ms(a.at) - ms(b.at))) {
    const before = prev.get(s.computer)
    if (s.account === account && before !== undefined && before !== account && ms(s.at) >= now - WEEK_MS) out.push({ at: s.at, computer: s.computer })
    prev.set(s.computer, s.account)
  }
  return out
}

/** Each computer's newest sample: who its first sign-in is. A computer whose newest one was dropped as foreign is in none until a sound one arrives. */
export function newestSamples(all: readonly MeterSample[], dropped: ReadonlySet<MeterSample>): Map<string, MeterSample> {
  const newest = new Map<string, MeterSample>()
  for (const s of [...all].sort((a, b) => ms(a.at) - ms(b.at))) newest.set(s.computer, s)
  for (const [c, s] of newest) if (dropped.has(s)) newest.delete(c)
  return newest
}

/** One report per account that has a sample in the last 7 days; most recently seen first. */
export function reportAccounts(all: readonly MeterSample[], costs: Readonly<Record<string, CostBuckets>>, now: number): AccountReport[] {
  const { kept: samples, dropped } = dropForeignSamples(pruneSamples(all, now))
  const newestOf = newestSamples(all, dropped)
  const signedInNow = (account: string): string[] => [...newestOf].filter(([, s]) => s.account === account).map(([c]) => c)
  const accounts = [...new Set(samples.map(s => s.account))]
  const out: AccountReport[] = []
  for (const account of accounts) {
    const mine = samples.filter(s => s.account === account).sort((a, b) => ms(a.at) - ms(b.at))
    if (ms(mine[mine.length - 1]!.at) < now - WEEK_MS) continue
    const latest = mine[mine.length - 1]!
    const { calibration, note } = calibrate(mine, costs)
    const { hourly, missing } = hourlyWork(account, samples, costs, latest.sevenDayResetsAt)
    out.push({
      account,
      computers: signedInNow(account),
      switches: switchesTo(account, samples, now),
      latest,
      nowPct: latest.sevenDayPct,
      resetsAt: latest.sevenDayResetsAt,
      ...burnAndPace(mine, now),
      recentUse: recentUse(mine.map(m => ({ at: m.at, pct: m.sevenDayPct, resetsAt: m.sevenDayResetsAt })), now),
      calibration,
      calibrationNote: note,
      spark: downsample(mine.filter(s => ms(s.at) >= now - WEEK_MS).map(s => ({ at: s.at, pct: s.sevenDayPct })), 84),
      ...(hourly ? { hourly } : {}),
      ...(missing.length ? { hourlyMissing: missing } : {}),
      samples: mine.length,
    })
  }
  return out.sort((a, b) => ms(b.latest.at) - ms(a.latest.at))
}

/** "≈ 3% of week" for a cost; null when the account has no calibration yet. */
export function shareOfWeek(costUsd: number, calibration: Calibration | null): number | null {
  if (!calibration || !(costUsd >= 0)) return null
  return costUsd / calibration.dollarsPer1Pct
}

export function shareText(pct: number | null): string {
  if (pct === null) return ''
  if (pct < 0.1) return '≈ <0.1% of week'
  return `≈ ${pct < 10 ? pct.toFixed(1) : Math.round(pct)}% of week`
}

// ---- the printed form (`seeyourai limits --history`) ----

const planComputersWords = (r: { computers: string[]; also?: string[]; unsure?: string[] }): string => [
  r.computers.length ? `new work: ${r.computers.join(', ')}` : '',
  r.also?.length ? `also signed in on ${r.also.join(', ')}` : '',
  r.unsure?.length ? `plan for new work not known on ${r.unsure.join(', ')}` : '',
].filter(Boolean).join('; ')

const pct1 = (n: number): string => `${Math.round(n * 10) / 10}%`

export function formatHistory(reports: readonly AccountReport[], unmetered: readonly UnmeteredPlan[] = []): string {
  if (!reports.length && !unmetered.length) return 'No plan meter history yet. The tick records a sample about once a minute while Claude is signed in.'
  const lines: string[] = []
  for (const r of reports) {
    lines.push(`${r.account}  (${planComputersWords(r) || 'no computer signed in now'})`)
    lines.push(`  7-day meter   ${pct1(r.nowPct)}${r.resetsAt ? ` (resets ${r.resetsAt})` : ''}`)
    lines.push(`  burn rate     ${r.burnPerDay === null ? 'not enough samples yet' : `≈ ${pct1(r.burnPerDay)} per day over the last 24 h (estimate)`}`)
    if (r.projectedAtReset !== null) lines.push(`  at the reset  ≈ ${pct1(r.projectedAtReset)} if it keeps this pace (estimate)${r.projectedAtReset > 100 ? ' — over the cap' : ''}`)
    lines.push(`  recent use    ${recentUseText(r.recentUse)}`)
    if (r.pace) {
      lines.push(`  pace          ${pct1(r.pace.usedPct)} used, ${pct1(r.pace.weekGonePct)} of the week gone${r.pace.ratio === null ? '' : ` (${r.pace.ratio.toFixed(2)}x an even pace)`}`)
      const w = pacePerDayWords(r.pace.perDay, r.pace.usedPct)
      lines.push(`  steady week   ${STEADY_WEEK}`, `  so far        ${w.average}`, `  to use it all ${w.needed}`)
    }
    if (r.calibration) {
      const c = r.calibration
      lines.push(`  $ per 1%      ≈ $${c.dollarsPer1Pct.toFixed(2)} (estimate: $${c.dollars.toFixed(2)} of equivalent API cost for a ${pct1(c.risePts)} rise over ${c.hours} h, ${c.samples} samples, ${c.from.slice(0, 16)} to ${c.to.slice(0, 16)})`)
    } else lines.push(`  $ per 1%      ${r.calibrationNote ?? 'unknown'}`)
    lines.push('')
  }
  for (const u of unmetered) lines.push(`${u.account}  (${planComputersWords(u)})`, '  no meter history this week (it is recorded for first sign-ins only)', '')
  return lines.join('\n').trimEnd()
}
