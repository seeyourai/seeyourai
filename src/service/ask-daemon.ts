// Who answers on the dashboard's port: seeyourai or not, and whether it is this home's own dashboard (it proves it holds the
// daemon key). Starting, stopping and updating it all ask this first.

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { daemonProof, readDaemonKey } from '../access/index.ts'

/** Which process answers on /healthz, on which commit and as which version; null fields = it does not say. */
export interface DaemonStatus { pid: number | null; sha: string | null; version?: string | null }

/** Ask the dashboard on `port` which process it is and which commit it started on. null = nothing
 *  answers as seeyourai; ours = it proved it holds this home's daemon key. */
export async function askDaemon(port: number, home: string, fetcher: typeof fetch = fetch): Promise<(DaemonStatus & { ours: boolean }) | null> {
  const nonce = randomBytes(16).toString('hex')
  try {
    const r = await fetcher(`http://localhost:${port}/healthz?nonce=${nonce}`, { signal: AbortSignal.timeout(2000) })
    const j = (await r.json()) as { service?: string; proof?: unknown; pid?: unknown; sha?: unknown; version?: unknown }
    if (!r.ok || j.service !== 'seeyourai') return null
    const key = readDaemonKey(home)
    const want = key ? Buffer.from(daemonProof(key, nonce)) : null
    const got = typeof j.proof === 'string' ? Buffer.from(j.proof) : null
    const ours = !!want && !!got && want.length === got.length && timingSafeEqual(want, got)
    return { ours, pid: ours && typeof j.pid === 'number' ? j.pid : null, sha: ours && typeof j.sha === 'string' ? j.sha : null, version: ours && typeof j.version === 'string' ? j.version : null }
  } catch {
    return null
  }
}
