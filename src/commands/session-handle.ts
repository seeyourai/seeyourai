// Which session a request belongs to, as its public handle (lib/access/device-requests sessionHandle):
// what a push subscription and an open chat socket are tied to, so signing a device out can find them.

import { digest, loadAuth } from '../lib/access/auth-store.ts'
import { sessionHandle } from '../lib/access/device-requests.ts'
import { parseCookies, SESSION_COOKIE } from './auth-routes.ts'

/** The handle of the live session this request carries, or null (no cookie, an unknown or expired one). */
export async function sessionHandleOf(authDirPath: string, req: Request, now = Date.now()): Promise<string | null> {
  const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
  if (!token) return null
  const state = await loadAuth(authDirPath)
  const key = await digest(token)
  const s = Object.hasOwn(state.sessions, key) ? state.sessions[key] : undefined
  return s && s.expiresAt > now ? sessionHandle(key, s) : null
}
