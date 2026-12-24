// HOW LOCKED IS THIS COMPUTER? Two profiles (the choice is kept in auth.json, access/auth-store):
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
import { accessProfile, authDir, enforceMarkerPath, readProfileMarker, updateAuth, type AccessProfile, type AuthState } from './auth-store.ts'
import type { PeerAccessOpts } from './peer-access.ts'

export type { AccessProfile }

const hasEntries = (dir: string): boolean => {
  try { return readdirSync(dir).length > 0 } catch { return false }
}

/** What a first start leaves before the profile is decided, in `.watchdog` and in the sign-in directory: a new install's own files, not an earlier use. */
const STARTING = new Set(['daemon-start.lock', 'daemon.lock', 'daemon.pid', 'daemon.log', 'auth.json.lock'])

/** Does `dir` hold more than a start that is under way? The locks are SQLite files, which leave others beside them. A folder that cannot be read counts as used. */
function usedDir(dir: string): boolean {
  if (!existsSync(dir)) return false
  try { return readdirSync(dir).some(n => !STARTING.has(n.replace(/-(journal|wal|shm)$/, ''))) } catch { return true }
}

/**
 * Has this home been used before? Anything a run of seeyourai leaves behind says so: the sign-in
 * directory (the daemon starts a short sign-in list there at its first start), the "sign-in is
 * required" marker, the daemon's key, or a bot. A home with none of these is a new install; the
 * installer itself writes only the command (`bin/`), which does not count.
 */
export function homeWasUsed(home: string): boolean {
  const auth = authDir(home)
  return usedDir(auth) || existsSync(enforceMarkerPath(auth)) || usedDir(join(home, '.watchdog')) || hasEntries(join(home, 'bots'))
}

/**
 * Decide the profile once, and keep it: a home that was used before is 'home' (as it was), a new
 * one gets `fresh`. A profile already chosen is never changed here. A home whose sign-in was RESET
 * (auth.json moved away) is not new: it gets back the profile it had (`kept`), recorded beside the
 * auth directory. Returns the one in force.
 */
export async function settleAccessProfile(home: string, fresh: AccessProfile): Promise<{ profile: AccessProfile; decided: boolean; kept?: boolean }> {
  let decided = false
  let kept = false
  const remembered = await readProfileMarker(authDir(home))
  const state = await updateAuth(authDir(home), s => {
    if (s.profile || s.damaged) return null
    decided = true
    // Read under the lock: another process may be deciding too.
    const used = homeWasUsed(home)
    if (remembered) {
      kept = true
      return { ...s, profile: remembered, ...(remembered === 'locked' && s.httpsOnly === undefined ? { httpsOnly: true } : {}) }
    }
    return {
      ...s,
      profile: used ? 'home' : fresh,
      ...(!used && fresh === 'locked' && s.httpsOnly === undefined ? { httpsOnly: true } : {}),
    }
  }).catch(() => null)
  return { profile: state ? accessProfile(state) : 'home', decided, ...(kept ? { kept } : {}) }
}

/** What a reset kept and what it cleared, in plain words (printed when settle restored the profile). */
export function resetNote(profile: AccessProfile): string {
  const kept = profile === 'locked'
    ? 'the Locked profile: every device signs in, this computer\'s browsers too, and Terminal is off.'
    : 'the Home profile: no sign-in is required and Terminal is on until you set a PIN and turn sign-in on (seeyourai auth pin, then seeyourai auth require on).'
  return `Sign-in was reset on this computer. KEPT: ${kept} `
    + 'CLEARED: the PIN, password, recovery code, passkeys, approved devices, sign-in sessions, listed computers, '
    + 'the HTTPS-only setting, remote PIN/password sign-in, pending enrolments and the Terminal setting. '
    + (profile === 'locked' ? 'Set a new PIN next: seeyourai auth pin' : 'Set a new PIN when you want sign-in: seeyourai auth pin')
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
