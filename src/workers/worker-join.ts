// Joining a primary (link or code), waiting for the owner's approval, and leaving it.

import { isIP } from 'node:net'
import { mkdir, rm } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { newWorkerKeys, parseJoinLink, peekCert, pinFingerprint, pinnedTls, probeCert, workerUrl, DEFAULT_WORKER_PORT } from './worker-trust.ts'
import { normalizeShortCode } from './worker-tokens.ts'
import { dropAllLate } from './late-delivery.ts'
import { withMachineLock } from '../lib/core/machine-lock.ts'
import { JoinDeps, PrimaryFile } from './worker-types.ts'
import { appendManageLog, oneLine, setWorkerPaused } from './worker-kit.ts'
import { loadPrimary, pinPrimary, primaryPath } from './worker-primary.ts'

/** How often a join waiting for the owner's approval asks again, and for how long by default. */
export const APPROVAL_POLL_MS = 5_000

export const APPROVAL_WAIT_MS = 15 * 60_000

/**
 * The primary is on another person's Tailscale account: the person at this computer must say yes, knowing what it means.
 * Null when that is a yes; the refusal otherwise.
 */
async function otherAccountConsent(at: { otherAccount?: { login: string; name: string } }, d: JoinDeps): Promise<string | null> {
  if (!at.otherAccount) return null
  if (!d.confirmOtherAccount) return `${at.otherAccount.name} is signed in to another person's Tailscale account${at.otherAccount.login ? ` (${at.otherAccount.login})` : ''}: join it at this computer's own terminal (seeyourai worker join), which asks you first`
  const yes = await d.confirmOtherAccount({ primary: at.otherAccount.name, login: at.otherAccount.login, localUser: d.localUser ?? localUserName() })
  if (yes === null) return `${at.otherAccount.name} is signed in to another person's Tailscale account, and there is no terminal here to ask you: run seeyourai worker join in a terminal on this computer. Nothing was sent`
  return yes ? null : 'you said no: nothing was sent'
}

const localUserName = (): string => { try { return userInfo().username } catch { return 'this user' } }

const urlWith = (u: URL, ip: string) => {
  const v = new URL(u.toString())
  v.hostname = isIP(ip) === 6 ? `[${ip}]` : ip
  return v.toString().replace(/\/$/, '')
}

/** `seeyourai worker join '<link>'`, or the link pasted on this computer's setup page. */
export function joinPrimary(link: string, d: JoinDeps): Promise<{ ok: true; text: string; name: string; url: string } | { ok: false; error: string }> {
  return withMachineLock(join(d.home, 'worker', 'primary.lock'), () => joinPrimaryLocked(link, d))
}

async function joinPrimaryLocked(link: string, d: JoinDeps): Promise<{ ok: true; text: string; name: string; url: string } | { ok: false; error: string }> {
  const now = d.now ?? Date.now
  const refuse = async (error: string) => {
    await appendManageLog(d.home, `join refused: ${oneLine(error, 200)}`, now()).catch(() => {})
    return { ok: false as const, error }
  }
  if (await loadPrimary(d.home)) return { ok: false, error: `this computer has already joined a primary. To join another: seeyourai worker leave` }
  const l = parseJoinLink(link)
  if ('error' in l) return refuse(l.error)
  const u = new URL(l.url)
  const pin = await pinPrimary(u, d, { otherAccount: 'join' })
  if ('error' in pin) return refuse(pin.error)
  const base = urlWith(u, pin.ip)
  // The pin first: nothing (not even the token) goes to a server whose key is not the one in the link.
  const probed = await (d.probe ?? probeCert)(base, l.pin)
  if ('error' in probed) return refuse(probed.error)
  const consent = await otherAccountConsent(pin, d)
  if (consent) return refuse(consent)
  return enrollAt(d, { base, pin: l.pin, cert: probed.cert, nodeId: pin.nodeId, ...(pin.otherAccount ? { otherAccount: { login: pin.otherAccount.login } } : {}), credential: { token: l.token }, refuse })
}

/** Said once, when a computer joins. */
export const STEWARD_JOIN_NOTE = "Once its owner marks this computer trusted there, they can talk to this computer's Steward from that dashboard. To turn that off: Settings, Steward, on this computer. They can then also open a terminal here, as you; to refuse that: seeyourai worker terminal off"

type Refuse = (error: string) => Promise<{ ok: false; error: string }>

/**
 * Send the credential (a join token or a short code) over the pinned connection and keep what the primary gives back.
 * A primary on another person's account answers `pending` until its owner approves this computer there: the join says so
 * and asks again (the invite is not spent meanwhile) until approved, refused, or `approvalWaitMs` passes.
 */
async function enrollAt(d: JoinDeps, o: { base: string; pin: string; cert: string; nodeId: string; otherAccount?: { login: string }; credential: { token: string } | { code: string }; refuse: Refuse }): Promise<{ ok: true; text: string; name: string; url: string } | { ok: false; error: string }> {
  const now = d.now ?? Date.now
  const keys = newWorkerKeys()
  const until = now() + (d.approvalWaitMs ?? APPROVAL_WAIT_MS)
  let said = false
  let res: Response
  let b: { token?: unknown; name?: unknown; error?: unknown; pending?: unknown } | null
  for (;;) {
    try {
      res = await (d.fetch ?? fetch)(`${o.base}/api/worker/enroll`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...o.credential, publicKey: keys.publicKey }),
        redirect: 'error', signal: AbortSignal.timeout(20_000), tls: pinnedTls(o.cert, o.pin),
      } as RequestInit)
    } catch (e) {
      return o.refuse(`could not reach ${o.base}: ${e instanceof Error ? e.message : String(e)}`)
    }
    b = (await res.json().catch(() => null)) as typeof b
    // Only a primary this computer said yes to as another person's can hold a join: from the owner's own, `pending` means nothing.
    if (res.status !== 403 || b?.pending !== true || !o.otherAccount) break
    if (!said) { d.say?.(`${String(b.error ?? 'waiting for the owner to approve this computer on the primary')}\nWaiting (up to ${Math.round((until - now()) / 60_000)} minutes; Ctrl-C stops, nothing is kept)...\n`); said = true }
    if (now() >= until) return o.refuse('the owner did not approve this computer in time: nothing was kept. Run the same join again once they have (the code works until it expires)')
    await (d.pause ?? (ms => new Promise<void>(r => setTimeout(r, ms))))(APPROVAL_POLL_MS)
  }
  if (!res.ok || typeof b?.token !== 'string' || typeof b.name !== 'string') return o.refuse(`the primary said no: ${String(b?.error ?? res.status)}`)
  const file: PrimaryFile = { url: o.base, pin: o.pin, cert: o.cert, token: b.token, privateKey: keys.privateKey, primaryNodeId: o.nodeId, name: b.name, joinedAt: now(), ...(o.otherAccount ? { otherAccount: o.otherAccount } : {}) }
  await mkdir(join(d.home, 'worker'), { recursive: true, mode: 0o700 })
  await writeFileAtomic(primaryPath(d.home), `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
  await setWorkerPaused(d.home, false)
  await dropAllLate(d.home)   // kept for the primary it had before
  await appendManageLog(d.home, `joined ${o.base} as '${b.name}' (certificate ${o.pin})${o.otherAccount ? `, a primary on another person's Tailscale account${o.otherAccount.login ? ` (${o.otherAccount.login})` : ''}, agreed to here` : ''}`, now()).catch(() => {})
  return { ok: true, text: `Joined ${o.base} as worker '${b.name}' (certificate pinned, calls signed).\n${STEWARD_JOIN_NOTE}\n`, name: b.name, url: o.base }
}

/**
 * `seeyourai worker join` with the SHORT code the primary's Add worker shows, typed at this computer's keyboard.
 * A code cannot carry the certificate pin, so the pin is checked by eye instead, BEFORE the code leaves:
 *   1. the address must be one of the owner's own tailnet computers (Tailscale says so), as with a link;
 *   2. the certificate it offers is read, and its fingerprint shown here;
 *   3. `confirm(fingerprint)` must say it is the one the primary's dialog shows (or `--fingerprint` gave it);
 *   4. only then is the code sent, over a connection that accepts that one certificate and nothing else.
 */
export function joinPrimaryWithCode(o: { primary: string; code: string; confirm: (fingerprint: string) => Promise<boolean | null>; port?: number }, d: JoinDeps & { peek?: typeof peekCert }): Promise<{ ok: true; text: string; name: string; url: string } | { ok: false; error: string }> {
  return withMachineLock(join(d.home, 'worker', 'primary.lock'), async () => {
    const now = d.now ?? Date.now
    const refuse: Refuse = async error => {
      await appendManageLog(d.home, `join refused: ${oneLine(error, 200)}`, now()).catch(() => {})
      return { ok: false, error }
    }
    if (await loadPrimary(d.home)) return { ok: false, error: `this computer has already joined a primary. To join another: seeyourai worker leave` }
    if (!normalizeShortCode(o.code)) return { ok: false, error: 'that is not a join code (7 letters and digits, like K7P-4QX)' }
    let u: URL
    try {
      const hp = /^([^:/\s]+):(\d{1,5})$/.exec(o.primary.trim())
      const host = hp ? hp[1]! : o.primary.trim()
      const port = hp ? Number(hp[2]) : (o.port ?? DEFAULT_WORKER_PORT)
      u = new URL(workerUrl(host, port))
    } catch { return { ok: false, error: `'${o.primary}' is not an address: use the name or address the Add worker dialog shows` } }
    const at = await pinPrimary(u, d, { otherAccount: 'join' })
    if ('error' in at) return refuse(at.error)
    const base = urlWith(u, at.ip)
    const seen = await (d.peek ?? peekCert)(base)
    if ('error' in seen) return refuse(seen.error)
    const fingerprint = pinFingerprint(seen.pin)
    const same = await o.confirm(fingerprint)
    // null: there was nobody to ask (the caller already said so); not an accusation.
    if (same === null) return { ok: false, error: 'nothing was sent' }
    if (!same) return refuse(`the fingerprint ${fingerprint} is not the one the primary shows: nothing was sent. If it is not a typo, something is answering for the primary: do not continue`)
    // Asked only after the fingerprint matched: the certificate pin is what makes the other account's machine the one meant.
    const consent = await otherAccountConsent(at, d)
    if (consent) return refuse(consent)
    return enrollAt(d, { base, pin: seen.pin, cert: seen.cert, nodeId: at.nodeId, ...(at.otherAccount ? { otherAccount: { login: at.otherAccount.login } } : {}), credential: { code: o.code }, refuse })
  })
}

/** `seeyourai worker leave`: forget the primary (its side is `worker revoke` there). Removes exactly the one file. */
export async function leavePrimary(home: string): Promise<boolean> {
  return withMachineLock(join(home, 'worker', 'primary.lock'), async () => {
    if (!(await loadPrimary(home))) return false
    await rm(primaryPath(home), { force: true })
    await setWorkerPaused(home, false)
    await dropAllLate(home)
    return true
  })
}
