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

/** ours / other = another account's, or another home's / unknown = an older daemon that cannot say / none = nothing answers. */
export type DaemonOwner = 'ours' | 'other' | 'unknown' | 'none'

export async function daemonOwner(port: number, home: string, timeoutMs = 700): Promise<DaemonOwner> {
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
  } catch {
    return 'none'
  }
}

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
