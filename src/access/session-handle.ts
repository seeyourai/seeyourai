// Which session a request belongs to, as its public handle (access/device-requests sessionHandle):
// what a push subscription and an open chat socket are tied to, so signing a device out can find them.

import { anySession, loadAuth } from './auth-store.ts'
import { digest } from '../lib/core/secrets.ts'
import { sessionHandle } from './device-requests.ts'
import { sessionTokenOf } from './cookie.ts'

/** The handle of the live session this request carries, or null (no cookie, an unknown or expired one). */
export async function sessionHandleOf(authDirPath: string, req: Request, now = Date.now()): Promise<string | null> {
  const token = sessionTokenOf(req)
  if (!token) return null
  const state = await loadAuth(authDirPath)
  const key = await digest(token)
  const s = anySession(state, key)
  return s && s.expiresAt > now ? sessionHandle(key, s) : null
}
