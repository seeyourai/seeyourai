// REGISTRY CHECK-IN: an optional, OUTBOUND-ONLY summary this computer sends to a registry service
// about once a minute (off unless REGISTRY_URL and REGISTRY_KEY are both set in <home>/config).
//
// THE RULE: nothing in a reply is ever acted on. The only thing read from a reply is whether the
// check-in was RECEIVED: an HTTP 2xx whose body (at most 4 KB) is JSON with `ok` exactly `true`.
// Every other byte of the reply is dropped on the floor: not stored, not logged, not shown, not
// passed anywhere. There is no reply field that runs, opens, fetches or changes anything. Adding
// one is a deliberate design decision (and a security review), not a convenience: do not do it here.
//
// What leaves is in `buildCheckin`. By default only the computer (name, tailnet name, dashboard
// address, version). With REGISTRY_SHARE=queue also each bot's name, up/down and task TITLES (cut
// short) with counts; boards are not even read otherwise. No descriptions, chat, paths, tokens or usage. The key is sent as a bearer header and appears nowhere else.

import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '../core/atomic-write.ts'
import type { Board } from '../bot/board-model.ts'
import { waitingOnHuman } from '../bot/board.ts'

export const REGISTRY_URL_KEY = 'REGISTRY_URL'
export const REGISTRY_KEY_KEY = 'REGISTRY_KEY'
/** Optional: `queue` also shares each bot's name, up/down and queue titles. Anything else = the computer only. */
export const REGISTRY_SHARE_KEY = 'REGISTRY_SHARE'
/** Optional: the address people open for this computer's dashboard, when it is not http://<tailnet name>:<port>. */
export const REGISTRY_DASHBOARD_URL_KEY = 'REGISTRY_DASHBOARD_URL'

export const MAX_TITLES = 20
export const MAX_TITLE_CHARS = 120
export const MAX_REPLY_BYTES = 4096
export const TIMEOUT_MS = 10_000
/** Back-off after repeated failures: 1, 2, 4, 8, 16 minutes, then every 30. */
export const MAX_BACKOFF_MS = 30 * 60_000

export interface RegistryConfig { url: string; key: string }
export type ConfigRead = { state: 'off' } | { state: 'bad'; error: string } | { state: 'on'; config: RegistryConfig }

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost'])

/** Both values set and the URL acceptable = on; neither set = off; a URL we refuse = bad (nothing is sent). */
export function readRegistryConfig(cfg: Readonly<Record<string, string | undefined>>): ConfigRead {
  const url = (cfg[REGISTRY_URL_KEY] ?? '').trim()
  const key = (cfg[REGISTRY_KEY_KEY] ?? '').trim()
  if (!url || !key) return { state: 'off' }
  let u: URL
  try { u = new URL(url) } catch { return { state: 'bad', error: `${REGISTRY_URL_KEY} is not a web address` } }
  if (u.username || u.password) return { state: 'bad', error: `${REGISTRY_URL_KEY} must not contain a user name or password` }
  const local = u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname)
  if (u.protocol !== 'https:' && !local) return { state: 'bad', error: `${REGISTRY_URL_KEY} must start with https:// (http:// is only allowed for localhost)` }
  return { state: 'on', config: { url: `${u.origin}${u.pathname.replace(/\/+$/, '')}`, key } }
}

export interface Share { queue: boolean; unknown: boolean }

/** What is shared: only REGISTRY_SHARE=queue opts in. A value we do not know is treated as unset (and doctor says so). */
export function readShare(cfg: Readonly<Record<string, string | undefined>>): Share {
  const v = (cfg[REGISTRY_SHARE_KEY] ?? '').trim().toLowerCase()
  return { queue: v === 'queue', unknown: v !== '' && v !== 'queue' }
}

/**
 * The address a person opens to reach this computer's dashboard: the override when it is a plain
 * http(s) address (no user name, password, query or fragment), else http://<tailnet name>:<port>,
 * else null. A bad override sends null and says why in `problem`.
 */
export function dashboardUrl(cfg: Readonly<Record<string, string | undefined>>, tailnetName: string | null, port: number): { url: string | null; problem?: string } {
  const raw = (cfg[REGISTRY_DASHBOARD_URL_KEY] ?? '').trim()
  if (raw) {
    try {
      const u = new URL(raw)
      if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password && !u.search && !u.hash) return { url: `${u.origin}${u.pathname.replace(/\/+$/, '')}` }
    } catch { /* falls to the problem below */ }
    return { url: null, problem: `${REGISTRY_DASHBOARD_URL_KEY} must be an http:// or https:// address with no user name, password, query or fragment; sending none` }
  }
  return { url: tailnetName ? `http://${tailnetName}:${port}` : null }
}

// ------------------------------------------------------------------ what is sent

export interface CheckinBot { name: string; up: boolean; board: Board }
export interface CheckinComputer { name: string; address: string | null; url: string | null; version: string }

export interface QueueList { now: string[]; queued: string[]; waiting: string[] }
export interface CheckinBody {
  v: 1
  computer: CheckinComputer
  /** Only when the operator opted in (REGISTRY_SHARE=queue). */
  bots?: { name: string; up: boolean; queue: QueueList & { counts: { now: number; queued: number; waiting: number } } }[]
}

const cut = (title: string): string => {
  const chars = Array.from(title.replace(/\s+/g, ' ').trim())
  return chars.length > MAX_TITLE_CHARS ? chars.slice(0, MAX_TITLE_CHARS).join('') : chars.join('')
}
const titles = (all: string[]): string[] => all.slice(0, MAX_TITLES).map(cut)

/** The whole body. Only these fields are ever read off a task: its title, status and assignee. */
export function buildCheckin(computer: CheckinComputer, bots: readonly CheckinBot[] | null): CheckinBody {
  const head = { v: 1 as const, computer: { name: computer.name, address: computer.address, url: computer.url, version: computer.version } }
  if (bots === null) return head
  return {
    ...head,
    bots: bots.map(({ name, up, board }) => {
      const status = (t: { status: string }) => t.status.trim().toLowerCase()
      const now = board.tasks.filter(t => status(t) === 'in progress').map(t => t.title)
      const queued = board.tasks.filter(t => status(t) === 'to do').map(t => t.title)
      const waiting = waitingOnHuman([{ bot: name, board }]).map(w => w.task.title)
      return {
        name, up,
        queue: { now: titles(now), queued: titles(queued), waiting: titles(waiting), counts: { now: now.length, queued: queued.length, waiting: waiting.length } },
      }
    }),
  }
}

// ------------------------------------------------------------------ sending

export interface SendResult { received: boolean; error?: string }
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

/** Read at most MAX_REPLY_BYTES; null when the reply is longer. */
async function readCapped(res: Response): Promise<string | null> {
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_REPLY_BYTES) { void res.body?.cancel().catch(() => {}); return null }
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_REPLY_BYTES) { void reader.cancel().catch(() => {}); return null }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** Was it received? The reply is judged and forgotten: only the fixed words below ever come out. */
export async function sendCheckin(config: RegistryConfig, body: CheckinBody, doFetch: FetchLike = (u, i) => fetch(u, i)): Promise<SendResult> {
  const checked = readRegistryConfig({ [REGISTRY_URL_KEY]: config.url, [REGISTRY_KEY_KEY]: config.key })
  if (checked.state !== 'on') return { received: false, error: checked.state === 'bad' ? checked.error : 'the registry is not set up' }
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  try {
    const res = await doFetch(`${checked.config.url}/api/checkin`, {
      method: 'POST',
      redirect: 'manual',
      signal: ctl.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${checked.config.key}` },
      body: JSON.stringify(body),
    })
    if (res.status >= 300 && res.status < 400) { void res.body?.cancel().catch(() => {}); return { received: false, error: 'the registry answered with a redirect, which is not followed' } }
    if (res.status < 200 || res.status > 299) { void res.body?.cancel().catch(() => {}); return { received: false, error: `the registry did not accept the check-in (HTTP ${res.status})` } }
    const text = await readCapped(res)
    if (text === null) return { received: false, error: 'the registry\'s reply was too long, so it is not counted' }
    let ok = false
    try {
      const parsed: unknown = JSON.parse(text)
      ok = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) && (parsed as { ok?: unknown }).ok === true
    } catch { /* not JSON */ }
    return ok ? { received: true } : { received: false, error: 'the registry\'s reply did not confirm the check-in' }
  } catch {
    return { received: false, error: 'could not reach the registry' }
  } finally {
    clearTimeout(timer)
  }
}

// ------------------------------------------------------------------ status (what the operator sees)

export interface CheckinRecord {
  /** ms since epoch of the last received check-in. */
  lastOk?: number
  lastError?: string
  failures: number
  /** Do not try again before this (ms since epoch): the back-off. */
  nextAt?: number
}

export const recordFile = (home: string): string => join(home, 'registry-checkin.json')

export async function readRecord(home: string): Promise<CheckinRecord> {
  try {
    const r = JSON.parse(await readFile(recordFile(home), 'utf8')) as Partial<CheckinRecord>
    return {
      failures: Number.isFinite(r.failures) ? Number(r.failures) : 0,
      ...(Number.isFinite(r.lastOk) ? { lastOk: Number(r.lastOk) } : {}),
      ...(typeof r.lastError === 'string' ? { lastError: r.lastError } : {}),
      ...(Number.isFinite(r.nextAt) ? { nextAt: Number(r.nextAt) } : {}),
    }
  } catch { return { failures: 0 } }
}

export const writeRecord = (home: string, r: CheckinRecord): Promise<void> => writeFileAtomic(recordFile(home), JSON.stringify(r) + '\n')

export const backoffMs = (failures: number): number => (failures <= 0 ? 0 : Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** (failures - 1)))

const ago = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 90 ? `${s}s ago` : s < 90 * 60 ? `${Math.round(s / 60)} min ago` : s < 36 * 3600 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)} days ago`
}

export interface RegistryStatus { state: 'ok' | 'warn'; detail: string }

/** One plain line for doctor: on or off, the last received check-in, the last error. Never the key or the address. */
export function describeRegistry(read: ConfigRead, rec: CheckinRecord, now: number, share: Share = { queue: false, unknown: false }): RegistryStatus {
  if (read.state === 'off') return { state: 'ok', detail: `Off. Set ${REGISTRY_URL_KEY} and ${REGISTRY_KEY_KEY} in the config file to turn it on.` }
  if (read.state === 'bad') return { state: 'warn', detail: `Off: ${read.error}.` }
  const what = `sharing ${share.queue ? 'this computer and its agents\' queues' : 'this computer only'}${share.unknown ? ` (${REGISTRY_SHARE_KEY} is not a value we know, so it is ignored; the only one is "queue")` : ''}`
  const last = rec.lastOk !== undefined ? `last check-in received ${ago(now - rec.lastOk)}` : 'no check-in received yet'
  return rec.lastError
    ? { state: 'warn', detail: `On, ${what}, ${last}. Last problem: ${rec.lastError}.` }
    : { state: 'ok', detail: `On, ${what}, ${last}.` }
}
