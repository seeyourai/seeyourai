// HOW LOCKED IS THIS COMPUTER? Two profiles (the choice is kept in auth.json, lib/access/auth-store):
//
//   locked  sign-in for every browser, this machine's own too; the trusted-address settings in the
//           environment (SEEYOURAI_TRUSTED_CIDRS, SEEYOURAI_ALLOW_ANY_PEER) are ignored; Terminal is
//           off until the owner turns it on. A program on this machine (a bot, the CLI) still gets
//           the bot-level API, as before. The default for a new install.
//   home    what the sign-in settings say, as before there were profiles. Every install from before
//           keeps it, so nobody is locked out by an update; the dashboard offers to lock it down.
//
// In both, what changes trust (the profile, Terminal on or off, device approvals, the short sign-in
// list, listed computers) needs the owner: a signed-in browser session, or the CLI at a real terminal
// with the PIN or password. Never a program on this machine by itself, which is what a bot is.
//
// What this cannot do: a bot runs as the same user, so it can edit any file here, this one included.
// This takes away the easy, supported way to widen access; it does not make it impossible.

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { accessProfile, authDir, enforceMarkerPath, updateAuth, type AccessProfile, type AuthState } from './auth-store.ts'
import type { PeerAccessOpts } from './peer-access.ts'

export type { AccessProfile }

const hasEntries = (dir: string): boolean => {
  try { return readdirSync(dir).length > 0 } catch { return false }
}

/**
 * Has this home been used before? Anything a run of seeyourai leaves behind says so: the sign-in
 * directory (the daemon starts a short sign-in list there at its first start), the "sign-in is
 * required" marker, the daemon's key, or a bot. A home with none of these is a new install; the
 * installer itself writes only the command (`bin/`), which does not count.
 */
export function homeWasUsed(home: string): boolean {
  const auth = authDir(home)
  return hasEntries(auth) || existsSync(enforceMarkerPath(auth)) || existsSync(join(home, '.watchdog')) || hasEntries(join(home, 'bots'))
}

/**
 * Decide the profile once, and keep it: a home that was used before is 'home' (as it was), a new
 * one gets `fresh`. A profile already chosen is never changed here. Returns the one in force.
 */
export async function settleAccessProfile(home: string, fresh: AccessProfile): Promise<{ profile: AccessProfile; decided: boolean }> {
  let decided = false
  const used = homeWasUsed(home)
  const state = await updateAuth(authDir(home), s => {
    if (s.profile || s.damaged) return null
    decided = true
    return {
      ...s,
      profile: used ? 'home' : fresh,
      ...(!used && fresh === 'locked' && s.httpsOnly === undefined ? { httpsOnly: true } : {}),
    }
  }).catch(() => null)
  return { profile: state ? accessProfile(state) : 'home', decided }
}

/** The network rules this profile honours: locked ignores the environment's widening. */
export function peerAccessFor(state: AuthState, env: PeerAccessOpts): PeerAccessOpts {
  return accessProfile(state) === 'locked' ? { ...env, extraCidrs: undefined, allowAny: false } : env
}

/** The environment widens the network, and the profile ignores it: one line for the log, or null. */
export function ignoredWideningNote(state: AuthState, env: PeerAccessOpts): string | null {
  if (accessProfile(state) !== 'locked') return null
  const what = [env.extraCidrs?.trim() ? 'SEEYOURAI_TRUSTED_CIDRS' : '', env.allowAny ? 'SEEYOURAI_ALLOW_ANY_PEER' : ''].filter(Boolean)
  if (!what.length) return null
  return `daemon: ACCESS: this computer is Locked, so ${what.join(' and ')} in the environment ${what.length > 1 ? 'are' : 'is'} IGNORED: every device signs in. Only the owner changes access, from a signed-in dashboard.`
}

/**
 * A browser, as opposed to a program: it sends headers a plain HTTP client does not (Fetch
 * Metadata, Origin, a page navigation). Only used to take trust AWAY from this machine's own
 * browsers in Locked: a program that leaves them out gains nothing it did not have.
 */
export function looksLikeBrowser(req: Request): boolean {
  const h = req.headers
  if (h.has('origin') || h.has('sec-fetch-mode') || h.has('sec-fetch-site') || h.has('sec-fetch-dest')) return true
  if ((h.get('accept') ?? '').includes('text/html')) return true
  return /\bMozilla\//.test(h.get('user-agent') ?? '')
}
