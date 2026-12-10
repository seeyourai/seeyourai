// May a queue run still take cards? It stands in for the owner who started it, whose own session may be gone a second later
// (the terminal command signs in and out at once). So what the start had is noted, and the run ends only on a CHANGE after
// it: the Terminal turned off for this computer (jobs here are a shell), sign-in turned off after a start made with it on,
// or every Owner signed out at once ("sign out all owners", or everyone). Read from the sign-in file every tick.

import { authDir, loadAuth, signInMode, terminalOn } from '../lib/access/auth-store.ts'
import type { QueueAccess } from '../lib/jobs/work-queue-defaults.ts'

export async function accessSnapshot(seeyouraiHome: string | undefined): Promise<QueueAccess> {
  const s = await loadAuth(authDir(seeyouraiHome))
  return { signIn: signInMode(s) === 'on', terminal: terminalOn(s), revoked: `${s.logoutAllAt ?? 0}:${s.ownerRevokes ?? 0}` }
}

/** The words why a run may no longer take cards, or null. */
export async function queueAccessRefusal(seeyouraiHome: string | undefined, start: QueueAccess): Promise<string | null> {
  const now = await accessSnapshot(seeyouraiHome)
  if (start.terminal && !now.terminal) return 'the Terminal was turned off for this computer'
  if (start.signIn && !now.signIn) return 'sign-in was turned off'
  if (now.revoked !== start.revoked) return 'every Owner device was signed out'
  return null
}
