// Add a worker: the owner's approval for one computer to become a worker, as ONE join link
// (lib/jobs/worker-trust.ts) for the terminal or the worker's setup page. Made from the
// Computers page (any device signed in as the owner) or `seeyourai worker invite <name>`.
//
// Refused while sign-in is not required here: with sign-in off (or only watched), every machine
// on the tailnet already gets the whole API (lib/access/gate.ts, 'perimeter'), so a worker would
// too, and "a worker can only answer its own jobs" would not hold. Warns when the computer is
// also listed for mail (`auth hosts`): then it can send mail here, which a worker should not.

import { isIP } from 'node:net'
import { loadAuth, signInMode } from '../access/auth-store.ts'
import type { Tailnet } from '../access/host-credential.ts'
import { revokeApproval } from './worker-approvals.ts'
import { createInvite, INVITE_TTL_MS } from './worker-tokens.ts'
import { ensureWorkerCert, formatJoinLink, pinFingerprint, workerUrl } from './worker-trust.ts'

export type InviteResult =
  | { ok: true; name: string; expiresAt: number; link: string; command: string; warnings: string[]; code: string; fingerprint: string; address: string }
  | { ok: false; error: string; reason?: 'no-tailscale' }

/** Where a worker reaches this computer, and the pin of the certificate it will find there. */
export type WorkerEndpoint = () => Promise<{ url: string; pin: string } | { error: string; reason?: 'no-tailscale' }>

/**
 * This computer's worker address: `address` if given, else its own tailnet IPv4 (a worker
 * checks with Tailscale that the address is one of the owner's machines), on the worker port.
 */
export function workerEndpoint(o: { authDirPath: string; tailnet: Tailnet; port: number; address?: string }): WorkerEndpoint {
  return async () => {
    let host = o.address?.trim()
    if (!host) {
      const st = await o.tailnet.status().catch(() => null)
      host = st?.self.ips.find(ip => isIP(ip) === 4) ?? st?.self.ips[0]
      if (!host) return { reason: 'no-tailscale', error: 'Tailscale is not running on this computer, so a worker cannot reach it. Install Tailscale (tailscale.com/download) here and on the worker, sign both in to the same account, then try again. Or give an address in a terminal: seeyourai worker invite <name> --address <host>' }
    }
    let url: string
    try { url = workerUrl(host, o.port) } catch { return { error: `not an address: ${host}` } }
    const { pin } = await ensureWorkerCert(o.authDirPath)
    return { url, pin }
  }
}

/**
 * A link is only handed out if the running dashboard really answers at that address with that
 * certificate. `hint` is appended to the refusal (what to do next, where the caller knows).
 */
export function probedEndpoint(base: WorkerEndpoint, probe: (url: string, pin: string, timeoutMs: number) => Promise<{ cert: string } | { error: string }>, hint = ''): WorkerEndpoint {
  return async () => {
    const at = await base()
    if ('error' in at) return at
    const seen = await probe(at.url, at.pin, 5_000)
    if ('error' in seen) return { error: `the dashboard is not serving workers at ${at.url} (${seen.error})${hint ? `. ${hint}; ` : '; '}no invite was made` }
    return at
  }
}

export async function inviteWorker(o: { authDirPath: string; name: string; endpoint: WorkerEndpoint; now?: number }): Promise<InviteResult> {
  const auth = await loadAuth(o.authDirPath)
  if (signInMode(auth) !== 'on' || auth.damaged) {
    return { ok: false, error: 'sign-in is not required on this computer, so every computer on the tailnet already has full access, and a worker would too. Turn it on first: seeyourai auth require on' }
  }
  const at = await o.endpoint()
  if ('error' in at) return { ok: false, error: at.error, ...(at.reason ? { reason: at.reason } : {}) }
  const r = await createInvite(o.authDirPath, o.name, o.now)
  if (!r.ok) return r
  const name = o.name.trim().toLowerCase()
  // An approval is for one enrolment: a new invite for the name needs a fresh one (lib/jobs/worker-approvals.ts).
  await revokeApproval(o.authDirPath, name)
  const warnings: string[] = []
  if (auth.hosts.some(h => h.name === name)) {
    warnings.push(`'${name}' is also listed here as a mail host, so it can send mail to this computer's agents. A worker should not: seeyourai auth hosts remove ${name}`)
  }
  const link = formatJoinLink({ url: at.url, pin: at.pin, token: r.token, name })
  // The short code is for typing at the worker's keyboard: `seeyourai worker join` asks for this address and the code,
  // then shows the certificate's fingerprint to be compared with `fingerprint` here before the code is sent.
  return { ok: true, name, expiresAt: r.expiresAt, link, command: `seeyourai worker join '${link}'`, warnings, code: r.code, fingerprint: pinFingerprint(at.pin), address: new URL(at.url).host }
}

export const INVITE_MINUTES = INVITE_TTL_MS / 60_000

/**
 * Where the worker port binds: SEEYOURAI_WORKER_HOST if set, else this computer's tailnet IPv4,
 * asked again on every retry. Never loopback (no worker could reach it): with no tailnet yet it
 * says why it waits, and says so plainly when Tailscale is not installed at all.
 */
export function workerBindHost(o: { env: Record<string, string | undefined>; tailnet: Tailnet; installed: () => boolean }): string | (() => Promise<string | { waiting: string } | null>) {
  const given = o.env.SEEYOURAI_WORKER_HOST?.trim()
  if (given) return given
  return async () => {
    if (!o.installed()) return { waiting: 'Tailscale is not installed on this computer, so workers cannot reach it; install Tailscale and sign in (the worker port then opens by itself)' }
    const st = await o.tailnet.status().catch(() => null)
    return st?.self.ips.find(ip => isIP(ip) === 4) ?? null
  }
}
