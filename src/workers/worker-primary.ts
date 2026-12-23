// A worker's side of the conversation with its primary: where the primary is kept, the pinned identity, signed calls, the link a running job reports through.

import { TOOL_CALL_ID_RE } from './job-terminal-view.ts'
import { cleanOrder } from './take-over-view.ts'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createNodeIdentifier, sameOwner } from '../access/index.ts'
import { pinnedTls, signWorkerRequest } from './worker-trust.ts'
import { type ToolResult } from './job-tools.ts'
import { PACKAGE_LIMITS } from '../link/agent-package.ts'
import type { InboxFile } from './job-files.ts'
import { BUNDLE_MAX_BYTES } from './job-bundle.ts'
import { lateAnswerOf, type LateAnswer, type LateSender } from './late-delivery.ts'
import { Fetch, JobLink, JoinDeps, PrimaryFile, RunDeps, WorkerJobPayload } from './worker-types.ts'
import { POLL_GRACE_MS } from './worker-kit.ts'

export const primaryPath = (home: string): string => join(home, 'worker', 'primary.json')

export async function loadPrimary(home: string): Promise<PrimaryFile | null> {
  const text = await readFile(primaryPath(home), 'utf8').catch(() => null)
  if (!text) return null
  try {
    const p = JSON.parse(text) as Partial<PrimaryFile>
    // An older file (plain http, no pin, no key) is not a primary this worker may talk to: join again.
    return typeof p.url === 'string' && p.url.startsWith('https://') && typeof p.pin === 'string' && typeof p.cert === 'string' &&
      typeof p.privateKey === 'string' && typeof p.token === 'string' && typeof p.primaryNodeId === 'string' && typeof p.name === 'string'
      ? {
          url: p.url, pin: p.pin, cert: p.cert, token: p.token, privateKey: p.privateKey, primaryNodeId: p.primaryNodeId, name: p.name, joinedAt: typeof p.joinedAt === 'number' ? p.joinedAt : 0,
          ...(p.otherAccount && typeof p.otherAccount === 'object' && typeof p.otherAccount.login === 'string' ? { otherAccount: { login: p.otherAccount.login } } : {}),
        } : null
  } catch {
    return null
  }
}

/** The line shown on a worker whose primary.json predates join links (plain http, no pin, no key). */
export const LEGACY_PRIMARY_NOTE = 'This computer joined its primary before join links, so it is no longer accepted: ask the owner to revoke it there and add it again, then join with the new link.'

/** A primary.json is there but loadPrimary refuses it. */
export async function hasLegacyPrimary(home: string): Promise<boolean> {
  const text = await readFile(primaryPath(home), 'utf8').catch(() => null)
  return !!text && (await loadPrimary(home)) === null
}

/**
 * How a worker calls its primary, and the only way: to that origin only (so never plain http),
 * trusting only the pinned certificate, with the bearer token and a fresh signature on every call.
 */
export function primaryFetch(primary: PrimaryFile, base: Fetch = fetch, now: () => number = Date.now): Fetch {
  const tls = pinnedTls(primary.cert, primary.pin)
  return async (url, init = {}) => {
    const u = new URL(url)
    if (u.protocol !== 'https:' || u.origin !== primary.url) throw new Error(`refused: ${u.origin} is not the primary this worker joined (${primary.url})`)
    if (init.body !== undefined && typeof init.body !== 'string' && !(init.body instanceof Uint8Array)) throw new Error('a worker sends text or byte bodies only')
    const headers = new Headers(init.headers)
    headers.set('authorization', `Bearer ${primary.token}`)
    const signed = signWorkerRequest(primary.privateKey, init.method ?? 'GET', u.pathname + u.search, (init.body as string | Uint8Array | undefined) ?? '', now())
    for (const [k, v] of Object.entries(signed)) headers.set(k, v)
    return base(url, { ...init, headers, redirect: 'error', tls } as RequestInit)
  }
}

export async function checkPrimaryIdentity(primary: PrimaryFile, d: Pick<JoinDeps, 'tailnet' | 'resolve'>): Promise<void> {
  if (await primaryIdentity(primary, d) !== 'ok') throw new Error('the primary no longer matches the enrolled Tailscale node')
}

/**
 * Is the primary still the machine this worker enrolled with? 'unknown' when Tailscale (or the
 * name lookup) cannot say right now, as at startup or under load: nothing is sent to the primary
 * then, but nothing is given up either. 'mismatch' when Tailscale names another machine (or one that fails the owner checks); 'unknown' only for a lookup that failed.
 */
export async function primaryIdentity(primary: PrimaryFile, d: Pick<JoinDeps, 'tailnet' | 'resolve'>): Promise<'ok' | 'unknown' | 'mismatch'> {
  const url = new URL(primary.url)
  const pin = await pinPrimary(url, d, primary.otherAccount ? { otherAccount: { nodeId: primary.primaryNodeId } } : {}).catch(() => ({ error: 'lookup failed' }))
  if ('error' in pin) return 'answered' in pin ? 'mismatch' : 'unknown'
  return pin.nodeId === primary.primaryNodeId && pin.ip === bareHost(url) ? 'ok' : 'mismatch'
}

/** The most a worker loop waits for Tailscale to say who the primary is before it takes the answer as 'unknown' and asks again. */
export const IDENTITY_DEADLINE_MS = 20_000

/**
 * primaryIdentity for the worker loop: never waits past `deadline` or `signal` (then 'unknown'). A Tailscale
 * lookup that hung (its CLI waiting on the app) once wedged the loop before it sent anything: no poll, no
 * log line, a restart that could not end it, and the primary never heard from it again until the process restarted.
 */
export function boundedIdentity(primary: PrimaryFile, d: Pick<JoinDeps, 'tailnet' | 'resolve'>, signal: AbortSignal, deadline: AbortSignal): Promise<'ok' | 'unknown' | 'mismatch'> {
  if (signal.aborted || deadline.aborted) return Promise.resolve('unknown')
  return new Promise(resolve => {
    const done = (v: 'ok' | 'unknown' | 'mismatch') => {
      signal.removeEventListener('abort', gaveUp)
      deadline.removeEventListener('abort', gaveUp)
      resolve(v)
    }
    const gaveUp = () => done('unknown')
    signal.addEventListener('abort', gaveUp, { once: true })
    deadline.addEventListener('abort', gaveUp, { once: true })
    primaryIdentity(primary, d).then(done, () => done('unknown'))
  })
}

/** How long an older primary's bare 401s (no `revoked` in the answer) must go on before the worker takes them as a revocation. */
export const LEGACY_REFUSAL_MS = 3 * 60_000

/**
 * What a 401 from the primary means. A current primary says `revoked: true` only when it no longer
 * knows this worker's token; any other refusal (Tailscale could not vouch for this machine just
 * then, a signature from a clock that is off) is passing, so the worker waits and tries again.
 */
export async function refusalOf(res: Response): Promise<'revoked' | 'refused' | 'legacy'> {
  const b = await res.clone().json().catch(() => null) as { revoked?: unknown } | null
  return b?.revoked === true ? 'revoked' : b?.revoked === false ? 'refused' : 'legacy'
}

export const REFUSAL_BACKOFF_MIN_MS = 15_000

export const REFUSAL_BACKOFF_MAX_MS = 5 * 60_000

/** Counts a run of refusals: revoked at once, an older primary's bare 401s only once they last LEGACY_REFUSAL_MS. */
export function refusals(now: () => number) {
  let since: number | null = null
  let wait = REFUSAL_BACKOFF_MIN_MS
  let legacy = false
  return {
    ok: () => { since = null; wait = REFUSAL_BACKOFF_MIN_MS },
    /** How long to wait after a passing refusal (an older primary's bare 401s stay at 15 s so its revocation lands on time): 15 s, doubling to 5 min, back to 15 s on a good answer. */
    nextWait(): number { if (legacy) return REFUSAL_BACKOFF_MIN_MS; const w = wait; wait = Math.min(wait * 2, REFUSAL_BACKOFF_MAX_MS); return w },
    async revoked(res: Response): Promise<boolean> {
      const kind = await refusalOf(res)
      legacy = kind === 'legacy'
      if (kind === 'revoked') return true
      if (kind === 'refused') { since = null; return false }
      since ??= now()
      return now() - since >= LEGACY_REFUSAL_MS
    },
  }
}

const bareHost = (u: URL) => u.hostname.replace(/^\[|\]$/g, '')

/**
 * Which tailnet machine the address is: it must be the owner's own (same as this one), untagged, and not this one.
 * `otherAccount`: a machine on ANOTHER person's Tailscale account in this same tailnet (host-credential.ts otherAccountPeer:
 * untagged, not shared in) is accepted too: 'join' any such machine (the caller then asks the person here), `{ nodeId }`
 * exactly that one machine (every check after a join that said yes to it), and no other machine of that account.
 */
export async function pinPrimary(u: URL, d: Pick<JoinDeps, 'tailnet' | 'resolve'>, o: { otherAccount?: 'join' | { nodeId: string } } = {}): Promise<{ ip: string; nodeId: string; otherAccount?: { login: string; name: string } } | { error: string; answered?: true }> {
  const host = bareHost(u)
  const ip = isIP(host) ? host : await (d.resolve ?? (async (h: string) => (await lookup(h)).address))(host).catch(() => '')
  if (!ip) return { error: `cannot find the address of ${host}` }
  const want = o.otherAccount
  const who = await createNodeIdentifier(d.tailnet, want ? { otherAccounts: n => want === 'join' || n.nodeId === want.nodeId } : {})(ip)
  if (!who) {
    // `answered`: Tailscale did name a machine at this address, and it fails the owner checks (someone else's, or tagged), as against a
    // lookup that failed. Two lookups stand behind `who` (that machine, and this one): one that was slow says nothing about the other
    // machine, so without both answers it is only unknown, and the worker asks again instead of ending its jobs.
    const [named, me] = await Promise.all([d.tailnet.whois(ip).catch(() => null), d.tailnet.status().then(s => s?.self ?? null, () => null)])
    const another = !!named?.ips.includes(ip) && (named.tagged || (!!me && !sameOwner(named, me)))
    const theirs = another && !!me && !named!.tagged && !me.tagged && !named!.shared
    const why = theirs
      ? want === undefined
        ? `${host} (${ip}) is signed in to another person's Tailscale account${named!.login ? ` (${named!.login})` : ''}: join it from this computer's terminal (seeyourai worker join), which asks you first`
        : `${host} (${ip}) is signed in to another person's Tailscale account, and is not the machine this computer agreed to work for`
      : `${host} (${ip}) is not one of your own untagged computers on this tailnet (or Tailscale is not running here)`
    return { error: why, ...(another ? { answered: true as const } : {}) }
  }
  if (who.node.nodeId === who.me.nodeId) return { error: `${host} is this computer: a worker joins another one`, answered: true }
  return { ip, nodeId: who.node.nodeId, ...(who.otherAccount ? { otherAccount: { login: who.node.login ?? '', name: who.node.name || host } } : {}) }
}

/** The late delivery's calls (workers/late-delivery.ts): the same routes and key as a job's own end, over the pinned link. */
export function latePrimarySender(primary: PrimaryFile, d: Pick<RunDeps, 'fetch'>, stop: AbortSignal): LateSender {
  const f = primaryFetch(primary, d.fetch)
  const call = async (step: 'bundle' | 'finish', id: string, init: RequestInit): Promise<LateAnswer> => {
    const res = await f(`${primary.url}/api/worker/jobs/${id}/${step}`, init)
    if (res.status === 401) return await refusalOf(res) === 'revoked' ? 'revoked' : 'retry'
    return lateAnswerOf(res.status, step)
  }
  return {
    // Stopping the worker stops an upload in progress.
    bundle: async (e, data) => {
      if (!e.bundle) return 'over'
      return call('bundle', e.id, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-job-key': e.jobKey, 'x-commits': String(e.bundle.commits) }, body: data, signal: AbortSignal.any([stop, AbortSignal.timeout(5 * 60_000)]) })
    },
    finish: e => call('finish', e.id, { method: 'POST', headers: { 'content-type': 'application/json', 'x-job-key': e.jobKey }, body: JSON.stringify(e.body), signal: AbortSignal.any([stop, AbortSignal.timeout(20_000)]) }),
  }
}

/** The link of a worker: its calls to the primary it joined. */
export function primaryLink(primary: PrimaryFile, job: WorkerJobPayload, d: Pick<RunDeps, 'fetch'>): JobLink {
  const f = primaryFetch(primary, d.fetch)
  const headers = { 'content-type': 'application/json', 'x-job-key': job.jobKey }
  const base = `${primary.url}/api/worker/jobs/${job.id}`
  return {
    report: async batch => {
      const res = await f(`${base}/events`, { method: 'POST', headers, body: JSON.stringify(batch), signal: AbortSignal.timeout(20_000) })
      if (res.status === 401) return await refusalOf(res) === 'refused' ? { cancel: false } : 'revoked'
      if (res.status === 404 || res.status === 403) return 'gone'
      const b = (await res.json().catch(() => null)) as { cancel?: unknown; timedOut?: unknown; stopCommand?: { id?: unknown; at?: unknown }; takeOver?: unknown } | null
      const order = cleanOrder(b?.takeOver)
      const s = b?.stopCommand
      return { cancel: b?.cancel === true, ...(b?.timedOut === true ? { timedOut: true as const } : {}), ...(typeof s?.id === 'string' && TOOL_CALL_ID_RE.test(s.id) && typeof s.at === 'number' ? { stopCommand: { id: s.id, at: s.at } } : {}), ...(order ? { takeOver: order } : {}) }
    },
    terminal: async batch => {
      const res = await f(`${base}/terminal`, { method: 'POST', headers, body: JSON.stringify(batch), signal: AbortSignal.timeout(15_000) })
      if (res.ok) return 'ok'
      // It could not take them just now: again later. Any other no (the job is over there, an older primary) ends the feed, never the job.
      if (res.status >= 500 || res.status === 408 || res.status === 429 || (res.status === 401 && await refusalOf(res) !== 'revoked')) throw new Error(`the primary answered ${res.status}`)
      return 'off'
    },
    finish: async body => {
      const res = await f(`${base}/finish`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
      // No real answer (the primary is starved or restarting): thrown, so a job whose primary takes ends late keeps it for later.
      if (res.status >= 500 || res.status === 408 || res.status === 429 || (res.status === 401 && await refusalOf(res) !== 'revoked')) throw new Error(`the primary answered ${res.status}`)
    },
    tool: async call => {
      const res = await f(`${base}/tool`, { method: 'POST', headers, body: JSON.stringify(call), signal: AbortSignal.timeout(50_000) })
      const b = (await res.json().catch(() => null)) as Record<string, unknown> | null
      if (res.ok && b && b.ok === true) return b as ToolResult
      return { ok: false, error: typeof b?.error === 'string' ? b.error : `the primary answered ${res.status}`, status: res.status }
    },
    inbox: async (after, waitS, signal, turnDone) => {
      const res = await f(`${base}/inbox?after=${after}&wait=${waitS}${turnDone ? '&done=1' : ''}`, { method: 'GET', headers: { 'x-job-key': job.jobKey }, signal: AbortSignal.any([AbortSignal.timeout(waitS * 1000 + POLL_GRACE_MS), ...(signal ? [signal] : [])]) })
      if (res.status === 401) return await refusalOf(res) === 'refused' ? { messages: [], ended: false } : 'revoked'
      if (res.status === 404 || res.status === 403) return 'gone'
      if (!res.ok) throw new Error(`the primary answered ${res.status}`)
      const b = (await res.json().catch(() => null)) as { messages?: unknown; ended?: unknown; timedOut?: unknown } | null
      const messages = Array.isArray(b?.messages) ? (b!.messages as unknown[]).flatMap(m => { const r = m as { n?: unknown; text?: unknown; files?: unknown }; const files = Array.isArray(r?.files) ? (r.files as InboxFile[]).filter(x => x && typeof x.name === 'string' && typeof x.type === 'string' && typeof x.data === 'string') : []; return typeof r?.n === 'number' && typeof r.text === 'string' ? [{ n: r.n, text: r.text, ...(files.length ? { files } : {}) }] : [] }) : []
      return { messages, ended: b?.ended === true, ...(b?.timedOut === true ? { timedOut: true as const } : {}) }
    },
    sendBundle: async b => {
      const data = await readFile(b.file)
      const res = await f(`${base}/bundle`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-job-key': job.jobKey, 'x-commits': String(b.commits), ...(b.unfinished ? { 'x-unfinished': '1' } : {}) }, body: data, signal: AbortSignal.timeout(b.ms ?? 5 * 60_000) })
      if (res.ok) return { ok: true }
      // Not a refusal of the commits: the primary could not take them just now (it is starved, restarting, or did not vouch for this computer this time).
      // Read before the body below: refusalOf reads a copy, which a used body cannot give.
      const retry = res.status >= 500 || res.status === 408 || res.status === 429 || (res.status === 401 && await refusalOf(res) !== 'revoked')
      const j = (await res.json().catch(() => null)) as { error?: unknown } | null
      return { ok: false, error: typeof j?.error === 'string' ? j.error : `the primary answered ${res.status}`, ...(retry ? { retry: true as const } : {}) }
    },
    sendPack: async b => {
      const res = await f(`${base}/pack`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-job-key': job.jobKey, 'x-commits': String(b.commits), 'x-base': b.base, ...(b.from ? { 'x-from': b.from } : {}) }, body: await readFile(b.file), signal: AbortSignal.timeout(5 * 60_000) })
      if (res.ok) return { ok: true }
      const j = (await res.json().catch(() => null)) as { error?: unknown } | null
      return { ok: false, error: typeof j?.error === 'string' ? j.error : `the primary answered ${res.status}`, status: res.status }
    },
    fetchStart: async () => {
      const res = await f(`${base}/start`, { method: 'GET', headers: { 'x-job-key': job.jobKey }, signal: AbortSignal.timeout(5 * 60_000) })
      if (!res.ok || Number(res.headers.get('content-length')) > BUNDLE_MAX_BYTES) return null
      const buf = Buffer.from(await res.arrayBuffer())
      return buf.length > BUNDLE_MAX_BYTES ? null : buf
    },
    sendFile: async file => {
      const res = await f(`${base}/file?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-job-key': job.jobKey }, body: file.data, signal: AbortSignal.timeout(5 * 60_000) })
      if (res.ok) return { ok: true }
      const j = (await res.json().catch(() => null)) as { error?: unknown } | null
      return { ok: false, error: typeof j?.error === 'string' ? j.error : `the primary answered ${res.status}` }
    },
    fetchPackage: async () => {
      const res = await f(`${base}/package`, { method: 'GET', headers: { 'x-job-key': job.jobKey }, signal: AbortSignal.timeout(30_000) })
      if (!res.ok) return null
      const len = Number(res.headers.get('content-length'))
      if (len > PACKAGE_LIMITS.totalBytes + 64 * 1024) return null
      const buf = Buffer.from(await res.arrayBuffer())
      return buf.length > PACKAGE_LIMITS.totalBytes + 64 * 1024 ? null : buf
    },
  }
}
