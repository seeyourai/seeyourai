// PHONE LOCATION SHARING, opt-in. A phone posts a fix to /api/location; this host keeps
// the latest one and appends every one to a log, under <home>/location/. Nothing else
// is sent anywhere.
//
// OFF unless `SEEYOURAI_LOCATION=on` is set in <home>/config (~/.seeyourai/config). While
// off, every location path answers like a path that does not exist and LOCATION_TOKEN
// opens nothing.
//
// LOCATION_TOKEN (same file): a shared secret the phone sends in the
// `x-location-token` header (or `?token=`). With sign-in required, it is the only way a
// phone gets in, and only to POST a fix. Without sign-in, the network decides who comes
// near, and a set token is still required to post.

import { createHash, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { parseEnvFile } from '../bot/env-file.ts'

export type LocationSettings = {
  /** SEEYOURAI_LOCATION is on: the routes, the map page and the token exist. */
  on: boolean
  /** LOCATION_TOKEN; '' = none set. */
  token: string
}

const ON_WORDS = new Set(['on', '1', 'true', 'yes'])

/**
 * Read from the config file on every call, so turning it on or off, or changing the
 * token, needs no restart. Only the file: the daemon and the CLI see the same answer.
 */
export async function locationSettings(home: string): Promise<LocationSettings> {
  let cfg: Record<string, string> = {}
  try {
    cfg = parseEnvFile(await readFile(join(home, 'config'), 'utf8'))
  } catch {
    // No file, or unreadable: off.
  }
  const read = (key: string) => (cfg[key] ?? '').trim()
  return { on: ON_WORDS.has(read('SEEYOURAI_LOCATION').toLowerCase()), token: read('LOCATION_TOKEN') }
}

/** Constant time, whatever the lengths: both sides are hashed to the same size first. */
export function tokenMatches(given: string | null | undefined, want: string): boolean {
  if (!want || typeof given !== 'string' || !given) return false
  const a = createHash('sha256').update(given).digest()
  const b = createHash('sha256').update(want).digest()
  return timingSafeEqual(a, b)
}

/** The token a request carries where the gate looks: the header, else `?token=`. Never the body. */
export function tokenOfRequest(req: Request, url: URL): string {
  return req.headers.get('x-location-token') ?? url.searchParams.get('token') ?? ''
}

/** One stored fix. The same shape as before, so an older location folder can be copied over. */
export type Fix = {
  lat: number
  lng: number
  accuracy: number | null
  ts: number
  battery: number | null
  source: string | null
  device: string
  name: string | null
  deviceId: string | null
  receivedAt: number
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v ? v.slice(0, max) : null)

/** A posted body made into a fix, or why it cannot be one. Fields it does not know are dropped. */
export function toFix(body: unknown, now = Date.now()): Fix | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'expected a JSON body' }
  const p = body as Record<string, unknown>
  const lat = num(p.lat)
  const lng = num(p.lng)
  if (lat === null || lat < -90 || lat > 90 || lng === null || lng < -180 || lng > 180) return { error: 'lat/lng missing or out of range' }
  return {
    lat,
    lng,
    accuracy: num(p.accuracy),
    ts: num(p.ts) ?? now,
    battery: num(p.battery),
    source: text(p.source, 20),
    device: text(p.device, 60) ?? 'unknown',
    name: text(p.name, 40),
    deviceId: text(p.deviceId, 60),
    receivedAt: now,
  }
}

export const locationDir = (home: string) => join(home, 'location')

/** latest.json is replaced whole; history.jsonl gets one line per fix. */
export async function saveFix(home: string, fix: Fix): Promise<void> {
  const dir = locationDir(home)
  await mkdir(dir, { recursive: true })
  await writeFileAtomic(join(dir, 'latest.json'), JSON.stringify(fix, null, 2))
  await writeFile(join(dir, 'history.jsonl'), JSON.stringify(fix) + '\n', { flag: 'a' })
}

export async function readLatest(home: string): Promise<string | null> {
  return readFile(join(locationDir(home), 'latest.json'), 'utf8').catch(() => null)
}

/** Every fix in the log, oldest first; a line that does not parse is skipped. */
export async function readHistory(home: string): Promise<Record<string, unknown>[]> {
  const raw = await readFile(join(locationDir(home), 'history.jsonl'), 'utf8').catch(() => '')
  const out: Record<string, unknown>[] = []
  for (const line of raw.split('\n')) {
    if (!line) continue
    try {
      const f = JSON.parse(line) as unknown
      if (f && typeof f === 'object' && !Array.isArray(f)) out.push(f as Record<string, unknown>)
    } catch {
      // a torn or hand-edited line
    }
  }
  return out
}

/** Fixes from one device or one person; no filter = all. */
export function filterFixes(fixes: Record<string, unknown>[], deviceId: string | null, name: string | null): Record<string, unknown>[] {
  return fixes.filter(f => (!deviceId || f.deviceId === deviceId) && (!name || f.name === name))
}

/** The newest by when the fix was taken, not when it arrived: a phone that was offline sends old fixes late. */
export function newestFix(fixes: Record<string, unknown>[]): Record<string, unknown> | undefined {
  return fixes.length ? fixes.reduce((a, b) => (Number(b.ts ?? 0) >= Number(a.ts ?? 0) ? b : a)) : undefined
}

const tsOf = (f: Record<string, unknown>) => Number(f.ts) || 0
const keyOf = (f: Record<string, unknown>) => String(f.deviceId ?? f.name ?? f.device ?? 'unknown')

export type HistoryQuery = {
  /** Epoch ms, inclusive, on `ts` (when the fix was taken). null = from the first. */
  since: number | null
  /** Epoch ms, inclusive. null = up to now. */
  until: number | null
  /** The newest this many in the window; null = all of them. */
  limit: number | null
  /** One fix per device per UTC day or hour (the most accurate one), or every fix. */
  sample: Sample
  /** At most about this many points back, thinned evenly per device; null = no thinning. */
  max: number | null
}

export type Sample = 'none' | 'hour' | 'day'
const BUCKET_MS: Record<Exclude<Sample, 'none'>, number> = { hour: 3_600_000, day: 86_400_000 }

export type HistoryAnswer = {
  /** Fixes returned. */
  count: number
  /** Fixes in the window, before thinning. */
  total: number
  /** How it was sampled. */
  sample: Sample
  /** Some fixes were left out to stay under `max`. */
  thinned: boolean
  fixes: Record<string, unknown>[]
}

/**
 * A window of the log, sorted by when each fix was TAKEN: a phone that was offline sends
 * its queue later, so the log's own order (arrival) is not the order of the trip. The
 * sort is stable, so fixes with the same `ts` keep their arrival order.
 *
 * Sampling (`hour`, `day`): per device and per UTC hour or day of `ts`, the fix with the
 * best (lowest) accuracy; one with no accuracy counts as worst, and a tie goes to the
 * earliest. Each device's newest fix is kept as well, so the map still shows where it is.
 *
 * Thinning (`max`) then keeps every device's first and last fix and an even spread between.
 */
export function historyWindow(fixes: Record<string, unknown>[], q: HistoryQuery): HistoryAnswer {
  let list = fixes.filter(f => (q.since === null || tsOf(f) >= q.since) && (q.until === null || tsOf(f) <= q.until))
  list = list.map((f, i) => [f, i] as const).sort((a, b) => tsOf(a[0]) - tsOf(b[0]) || a[1] - b[1]).map(([f]) => f)
  if (q.limit !== null && list.length > q.limit) list = list.slice(-q.limit)
  const total = list.length
  if (q.sample !== 'none') list = sampleFixes(list, BUCKET_MS[q.sample])
  if (q.max === null || list.length <= q.max) return { count: list.length, total, sample: q.sample, thinned: false, fixes: list }
  const out = thin(list, q.max)
  return { count: out.length, total, sample: q.sample, thinned: true, fixes: out }
}

const accuracyOf = (f: Record<string, unknown>) => (typeof f.accuracy === 'number' && Number.isFinite(f.accuracy) ? f.accuracy : Infinity)

/** `sorted` is in `ts` order; so is the answer. */
function sampleFixes(sorted: Record<string, unknown>[], bucketMs: number): Record<string, unknown>[] {
  const best = new Map<string, number>()
  const newest = new Map<string, number>()
  sorted.forEach((f, i) => {
    const k = keyOf(f)
    newest.set(k, i)
    const b = `${k}\u0000${Math.floor(tsOf(f) / bucketMs)}`
    const cur = best.get(b)
    if (cur === undefined || accuracyOf(f) < accuracyOf(sorted[cur]!)) best.set(b, i)
  })
  const keep = new Set([...best.values(), ...newest.values()])
  return sorted.filter((_, i) => keep.has(i))
}

/** Per device, a share of `max` in proportion to its fixes (at least its two ends). */
function thin(sorted: Record<string, unknown>[], max: number): Record<string, unknown>[] {
  const byKey = new Map<string, number[]>()
  sorted.forEach((f, i) => {
    const k = keyOf(f)
    const idx = byKey.get(k)
    if (idx) idx.push(i)
    else byKey.set(k, [i])
  })
  const keep = new Set<number>()
  for (const idx of byKey.values()) {
    const share = Math.max(2, Math.floor((max * idx.length) / sorted.length))
    if (idx.length <= share) { for (const i of idx) keep.add(i); continue }
    const step = (idx.length - 1) / (share - 1)
    for (let j = 0; j < share; j++) keep.add(idx[Math.round(j * step)]!)
  }
  return sorted.filter((_, i) => keep.has(i))
}

export type DeviceSummary ={ deviceId: string | null; name: string | null; device: string | null; count: number; lastTs: number }

/** Everyone who has reported, newest first. */
export function deviceRoster(fixes: Record<string, unknown>[]): DeviceSummary[] {
  const roster = new Map<string, DeviceSummary>()
  const str = (v: unknown) => (typeof v === 'string' ? v : null)
  for (const f of fixes) {
    const key = String(f.deviceId ?? f.name ?? f.device ?? 'unknown')
    const cur = roster.get(key) ?? { deviceId: str(f.deviceId), name: str(f.name), device: str(f.device), count: 0, lastTs: 0 }
    cur.count += 1
    const ts = Number(f.ts) || 0
    if (ts >= cur.lastTs) {
      cur.lastTs = ts
      cur.name = str(f.name) ?? cur.name
      cur.device = str(f.device) ?? cur.device
    }
    roster.set(key, cur)
  }
  return [...roster.values()].sort((a, b) => b.lastTs - a.lastTs)
}
