// Who sent a request, read from the request itself: its session, its User-Agent, which
// computer relayed it (shape and rules: sender.ts). It only READS the sign-in file.

import { parseCookies, SESSION_COOKIE } from '../../commands/auth-routes.ts'
import { digest, type AuthState, type SessionRecord } from '../access/auth-store.ts'
import { summarizeUserAgent } from '../access/device-requests.ts'
import { deviceOf, ensureDeviceFor, labelName } from '../access/devices.ts'
import { parseAuthMethod, plain, readSenderHeader, THIS_COMPUTER, VIA_MAX, type AuthMethod, type Sender } from './sender.ts'

/** What a request is known by: the pieces of RouteCtx this needs. */
export interface SenderCtx {
  via?: 'loopback' | 'session' | 'host' | 'perimeter' | 'login' | 'worker'
  host?: { name: string }
}

/** What the session record says: the name, and how it got in. An approved device's record names it first. */
function fromSession(s: SessionRecord, state: AuthState): { name?: string; auth?: AuthMethod } {
  if (s.kind === 'device') {
    // The device's current display name; one that is only its browser and system adds nothing to the User-Agent part.
    const rec = deviceOf(state, s)
    const name = rec ? (rec.name !== rec.device ? rec.name : undefined) : s.name || labelName(s.label)
    return { name: plain(name, 40), auth: 'approved device' }
  }
  const auth = parseAuthMethod(s.method) ?? (s.label === 'password' ? 'password' : s.label === 'recovery code' ? 'recovery code' : s.label.startsWith('PIN') ? 'PIN' : undefined)
  // A passkey's own name ("Demo laptop") names the device it lives on.
  return { name: auth === 'passkey' ? plain(s.label, 40) : undefined, auth }
}

/**
 * Who sent this request. `state` is the sign-in file as read just now; the session is found
 * from the cookie by its digest. A listed computer's relayed call carries the original device
 * in a header, and `via` is that computer.
 *
 * `device_id` is set only for a session that belongs to an approved device whose record is
 * still there (lib/access/devices.ts). Password, PIN, recovery code and passkey sign-ins, this
 * computer and the trusted network have no device record, so no id: never a made-up one.
 * Given `dir`, a device session approved before devices had records gets one on first use.
 */
export async function senderOf(req: Request, ctx: SenderCtx, state: AuthState, dir?: string): Promise<Sender> {
  if (ctx.via === 'host') {
    const said = readSenderHeader(req)
    const via = plain(ctx.host?.name, VIA_MAX) ?? 'another computer'
    // Their id, in their id space: qualified with the computer that signed the call, never with anything it said.
    const { device_id, ...rest } = said ?? {}
    return { ...rest, via, ...(device_id ? { device_id: `${device_id}@${via}` } : {}) }
  }
  const ua = summarizeUserAgent(req.headers.get('user-agent'))
  const out: Sender = { device: ua, via: THIS_COMPUTER }
  if (ctx.via === 'session') {
    const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
    const key = token ? await digest(token) : null
    const rec = key && Object.hasOwn(state.sessions, key) ? state.sessions[key] : undefined
    if (rec && key) {
      const { name, auth } = fromSession(rec, state)
      if (name) out.device = `${name} · ${ua}`
      if (auth) out.auth = auth
      const id = rec.kind === 'device' ? (rec.deviceId ? deviceOf(state, rec)?.id : dir ? await ensureDeviceFor(dir, key) : undefined) : undefined
      if (id) out.device_id = id
    }
  } else if (ctx.via === 'loopback') out.auth = 'this computer'
  else if (ctx.via === 'perimeter') out.auth = 'trusted network'
  return out
}
