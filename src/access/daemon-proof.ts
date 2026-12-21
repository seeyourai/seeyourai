// Whose daemon answers on the port? Two accounts on one machine share it. The caller
// sends a random number; only a daemon with this home's key can answer for it. The
// answer says nothing to anyone without the key, and is given to loopback only.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const keyFile = (home: string) => join(home, '.watchdog', 'daemon-key')

/** This home's daemon key; null = there is none (yet), or it cannot be read. */
export function readDaemonKey(home: string): string | null {
  try {
    const k = readFileSync(keyFile(home), 'utf8').trim()
    return /^[0-9a-f]{64}$/.test(k) ? k : null
  } catch {
    return null
  }
}

/** The daemon's key, made at its first start. null = cannot be kept. */
export function ensureDaemonKey(home: string): string | null {
  const have = readDaemonKey(home)
  if (have) return have
  try {
    mkdirSync(dirname(keyFile(home)), { recursive: true })
    writeFileSync(keyFile(home), randomBytes(32).toString('hex') + '\n', { mode: 0o600, flag: 'wx' })
  } catch {
    // another start made it, or it cannot be written
  }
  return readDaemonKey(home)
}

export const NONCE_RE = /^[0-9a-f]{32}$/

export const daemonProof = (key: string, nonce: string): string => createHmac('sha256', key).update(`seeyourai daemon ${nonce}`).digest('hex')

/**
 * ours / other = another account's, or another home's / unknown = an older daemon that cannot say / none = nothing
 * answers / busy = something holds the port but did not answer in time, twice (a dashboard too busy to answer, not a
 * dashboard that is down: never start another one for it).
 */
export type DaemonOwner = 'ours' | 'other' | 'unknown' | 'none' | 'busy'

/** How long the second look waits, after the first got no answer in its short time: a busy dashboard still answers. */
export const BUSY_WAIT_MS = 15_000

/** What a command says when the dashboard is up but did not answer (DaemonOwner 'busy'). */
export const busyDaemon = (port: number): string =>
  `the dashboard on port ${port} is running but too busy to answer (no reply in ${BUSY_WAIT_MS / 1000} s); try again in a minute`

/** `slowMs`: how long a second look waits when the first got no answer in `timeoutMs` (0 = no second look: say busy at once, for a caller that can do without it). */
export async function daemonOwner(port: number, home: string, timeoutMs = 700, slowMs = BUSY_WAIT_MS): Promise<DaemonOwner> {
  const first = await ownerOnce(port, home, timeoutMs)
  // Nothing listening is refused at once; a dashboard that is busy takes the connection and answers late: wait for it.
  if (first !== 'slow') return first
  if (slowMs <= 0) return 'busy'
  const second = await ownerOnce(port, home, Math.max(timeoutMs, slowMs))
  return second === 'slow' ? 'busy' : second
}

async function ownerOnce(port: number, home: string, timeoutMs: number): Promise<DaemonOwner | 'slow'> {
  const nonce = randomBytes(16).toString('hex')
  try {
    const res = await fetch(`http://localhost:${port}/healthz?nonce=${nonce}`, { signal: AbortSignal.timeout(timeoutMs) })
    const j = (await res.json()) as { service?: string; proof?: unknown }
    if (!res.ok || j.service !== 'seeyourai') return 'none'
    if (typeof j.proof !== 'string') return 'unknown'
    const key = readDaemonKey(home)
    if (!key) return 'other'
    const [a, b] = [Buffer.from(j.proof), Buffer.from(daemonProof(key, nonce))]
    return a.length === b.length && timingSafeEqual(a, b) ? 'ours' : 'other'
  } catch (e) {
    return isTimeout(e) ? 'slow' : 'none'
  }
}

/**
 * What a command says when a call to its own dashboard broke before the answer came (Bun cuts a request that sends
 * nothing for 10 s: ECONNRESET), instead of the bare error: a refused connection is a dashboard that stopped, anything
 * else one that is up and too busy.
 */
export function callBroke(port: number, method: string, path: string, e: unknown): string {
  const what = `${method} ${path.replace(/\?.*$/, '')}`
  const code = typeof (e as { code?: unknown })?.code === 'string' ? (e as { code: string }).code : ''
  const said = `${code} ${e instanceof Error ? e.message : String(e)}`
  if (/ECONNREFUSED|ConnectionRefused|Unable to connect/i.test(said)) return `the dashboard on port ${port} stopped while answering ${what}: check it with seeyourai daemon status`
  return `the dashboard on port ${port} closed the connection before it answered ${what} (${code || (e instanceof Error ? e.message : String(e))}): it is running but busy; try again in a minute`
}

/** The wait ran out (AbortSignal.timeout), as opposed to a refused or broken connection. */
export const isTimeout = (e: unknown): boolean => { const n = (e as { name?: unknown } | null)?.name; return n === 'TimeoutError' || n === 'AbortError' }

/** True iff this home's daemon is running on `port` AND reports an active TLS listener. */
export async function daemonTlsServing(port: number, home: string, timeoutMs = 700): Promise<boolean> {
  const nonce = randomBytes(16).toString('hex')
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz?nonce=${nonce}`, { signal: AbortSignal.timeout(timeoutMs) })
    const j = (await res.json()) as { service?: string; proof?: unknown; tls?: unknown }
    if (!res.ok || j.service !== 'seeyourai' || typeof j.proof !== 'string') return false
    const key = readDaemonKey(home)
    if (!key) return false
    const [a, b] = [Buffer.from(j.proof), Buffer.from(daemonProof(key, nonce))]
    return a.length === b.length && timingSafeEqual(a, b) && j.tls === true
  } catch {
    return false
  }
}

/** Said wherever a link to a dashboard that is not this account's would mislead. */
export const otherDaemon = (port: number): string =>
  `Port ${port} is answered by another account's seeyourai (or another SEEYOURAI_HOME), which does not show these agents. Give this one its own port: set SEEYOURAI_PORT in your shell profile, then run ./install.sh --with-daemon (another account) or seeyourai dashboard (another home).`
