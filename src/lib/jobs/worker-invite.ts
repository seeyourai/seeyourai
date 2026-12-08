// `seeyourai worker invite <name>`: the owner's approval for one computer to become a worker.
//
// Refused while sign-in is not required here: with sign-in off (or only watched), every machine
// on the tailnet already gets the whole API (lib/access/gate.ts, 'perimeter'), so a worker would
// too, and "a worker can only answer its own jobs" would not hold. Warns when the computer is
// also listed for mail (`auth hosts`): then it can send mail here, which a worker should not.

import { loadAuth, signInMode } from '../access/auth-store.ts'
import { createInvite, INVITE_TTL_MS } from './worker-tokens.ts'

export type InviteResult =
  | { ok: true; name: string; code: string; expiresAt: number; warnings: string[] }
  | { ok: false; error: string }

export async function inviteWorker(o: { authDirPath: string; name: string; now?: number }): Promise<InviteResult> {
  const auth = await loadAuth(o.authDirPath)
  if (signInMode(auth) !== 'on' || auth.damaged) {
    return { ok: false, error: 'sign-in is not required on this computer, so every computer on the tailnet already has full access, and a worker would too. Turn it on first: seeyourai auth require on' }
  }
  const r = await createInvite(o.authDirPath, o.name, o.now)
  if (!r.ok) return r
  const name = o.name.trim().toLowerCase()
  const warnings: string[] = []
  if (auth.hosts.some(h => h.name === name)) {
    warnings.push(`'${name}' is also listed here as a mail host, so it can send mail to this computer's bots. A worker should not: seeyourai auth hosts remove ${name}`)
  }
  return { ok: true, name, code: r.code, expiresAt: r.expiresAt, warnings }
}

export const INVITE_MINUTES = INVITE_TTL_MS / 60_000
