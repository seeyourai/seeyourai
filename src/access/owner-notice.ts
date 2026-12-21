// "<device> is now Owner on this computer. Not you? Revoke." Every Owner grant, whichever way it
// was made (the dashboard, or the owner at a terminal), leaves a notice in auth.json. The daemon
// tells it to the OTHER Owner devices (web push) and to the owner's alert channel, then clears it.
// A queue rather than a direct send, so a grant made by the command line, in another process, is
// still told by the daemon, and a grant made while no one could be reached is told when they can.

import { loadAuth, updateAuth } from './auth-store.ts'
import { toB64Url } from '../lib/core/secrets.ts'
import { ownerHandles } from './device-requests.ts'

export const ownerNoticeText = (device: string): string => `${device} is now Owner on this computer. Not you? Revoke.`

/**
 * What a sender is given: the words, and the session handles of the other Owner devices to tell (never the new one).
 * It says whether anyone was reached (a push delivered, or the alert channel answered); false keeps the notice queued.
 */
export type OwnerNoticeSend = (n: { device: string; text: string; recipients: string[] }) => Promise<boolean | void>

/** A notice nobody could be told is tried again this many times (on the daemon's sweep), then dropped with a loud line. */
export const NOTICE_MAX_TRIES = 20

/** Leave a notice for a grant just made (a device approved straight to Owner). A raise leaves its own, in the same write. */
export async function queueOwnerNotice(dir: string, n: { device: string; handle: string; now?: number }): Promise<void> {
  const now = n.now ?? Date.now()
  await updateAuth(dir, s => ({ ...s, ownerNotices: [...(s.ownerNotices ?? []), { id: toB64Url(crypto.getRandomValues(new Uint8Array(9))), at: now, device: n.device, handle: n.handle }] }))
}

/**
 * Send and clear every waiting notice. Cleared first, so two callers never tell the same grant twice;
 * a send that fails is logged by the sender and not retried (the grant itself is in the log).
 * Returns how many were handed to `send`.
 */
export async function drainOwnerNotices(dir: string, send: OwnerNoticeSend, now = Date.now(), log: (line: string) => void = l => console.error(l)): Promise<number> {
  // Nearly always nothing: look without taking the lock.
  if (!(await loadAuth(dir)).ownerNotices?.length) return 0
  let taken: NonNullable<Awaited<ReturnType<typeof updateAuth>>['ownerNotices']> = []
  const state = await updateAuth(dir, s => {
    if (!s.ownerNotices?.length) return null
    taken = s.ownerNotices
    const { ownerNotices: _drop, ...rest } = s
    return rest
  })
  const again: typeof taken = []
  for (const n of taken) {
    const recipients = ownerHandles(state, now).filter(h => h !== n.handle)
    const reached = (await send({ device: n.device, text: n.text ?? ownerNoticeText(n.device), recipients }).catch(() => false)) !== false
    if (reached) continue
    const tries = (n.tries ?? 0) + 1
    if (tries >= NOTICE_MAX_TRIES) log(`daemon: OWNER NOTICE GIVEN UP: nobody could be told that ${n.device} became Owner (${tries} tries). Check Access for devices you do not know.`)
    else again.push({ ...n, tries })
  }
  // What could not be told goes back, ahead of any notice queued since.
  if (again.length) await updateAuth(dir, s => ({ ...s, ownerNotices: [...again, ...(s.ownerNotices ?? [])] }))
  return taken.length
}
