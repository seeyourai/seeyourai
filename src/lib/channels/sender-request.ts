// Who sent a request, read from the request itself: its session, its User-Agent, which
// computer relayed it (shape and rules: sender.ts). It only READS the sign-in file.

import { parseCookies, SESSION_COOKIE } from '../../commands/auth-routes.ts'
import { anySession, digest, type AuthState, type SessionRecord } from '../access/auth-store.ts'
import { ownerPerson } from '../access/people.ts'
import { sessionScope } from '../access/scope-policy.ts'
import { summarizeUserAgent } from '../access/device-requests.ts'
import { deviceOf, ensureDeviceFor, labelName } from '../access/devices.ts'
import { parseAuthMethod, parsePersonAgents, PERSON_NAME_MAX, plain, readSenderHeader, RELAYED_UNLISTED, SENDER_HEADER, THIS_COMPUTER, VIA_MAX, type AuthMethod, type Sender } from './sender.ts'

/** What a request is known by: the pieces of RouteCtx this needs. */
export interface SenderCtx {
  via?: 'loopback' | 'session' | 'host' | 'perimeter' | 'login' | 'worker'
  host?: { name: string }
  /** The session's level as the gate derived it (lib/access/gate); read for the owner's person record. */
  scope?: string
  /** The person the gate derived for a member's session (lib/access/gate); never from the request. */
  person?: { id: string; name: string; /** The person's agents that are still the same agents (BOT_ID matches), as the gate worked them out. */ agents?: readonly string[] }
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
  // A relayed call from a computer that is not a listed host: its header is unverified, so none of it is read or stored,
  // and the device is not this computer's browser either.
  if (ctx.via !== 'session' && req.headers.has(SENDER_HEADER)) {
    const out: Sender = { device: RELAYED_UNLISTED }
    if (ctx.via === 'perimeter') out.auth = 'trusted network'
    else if (ctx.via === 'loopback') out.auth = 'this computer'
    return out
  }
  const ua = summarizeUserAgent(req.headers.get('user-agent'))
  const out: Sender = { device: ua, via: THIS_COMPUTER }
  if (ctx.via === 'session') {
    const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
    const key = token ? await digest(token) : null
    const rec = key ? anySession(state, key) : undefined
    if (rec && key) {
      const { name, auth } = fromSession(rec, state)
      if (name) out.device = `${name} · ${ua}`
      if (auth) out.auth = auth
      // A person's device: who the person is, from the sign-in file's person record (and the gate's), never from the request.
      if (rec.person && rec.personId) {
        const p = Object.hasOwn(state.people ?? {}, rec.personId) ? state.people![rec.personId] : undefined
        if (p && (!ctx.person || ctx.person.id === p.id)) {
          out.person_id = p.id
          const name = plain(p.name, PERSON_NAME_MAX)
          if (name) out.person = name
          out.role = p.role
          // Set here from the person record only: the page and the relay header never carry it.
          if (p.role === 'member') {
            out.trust = p.trust === 'full' ? 'full' : 'talk'
            // The gate's list: only agents whose BOT_ID still matches (an agent made again under the same name is not one of theirs).
            const agents = parsePersonAgents(ctx.person?.agents ? [...ctx.person.agents] : [])
            if (agents) out.agents = agents
          }
        }
      }
      // The owner, signed in as Owner (PIN, password, passkey, recovery code, or a device at Owner): named by the owner person
      // record, when the owner made one (`seeyourai people me`). Any other level, and anyone at the network or this computer
      // alone, stays unnamed: no person is guessed.
      else if (!rec.person) {
        const owner = ownerPerson(state)
        const isOwner = ctx.scope !== undefined ? ctx.scope === 'owner' : sessionScope(rec) === 'owner'
        if (owner && isOwner) {
          out.person_id = owner.id
          const name = plain(owner.name, PERSON_NAME_MAX)
          if (name) out.person = name
          out.role = 'owner'
        }
      }
      // The level this session had when it wrote, after the gate lowered it (a member's session is never Owner).
      if (out.role !== 'member' && (ctx.scope !== undefined ? ctx.scope === 'owner' : sessionScope(rec) === 'owner')) out.level = 'owner'
      const id = rec.kind === 'device' ? (rec.deviceId ? deviceOf(state, rec)?.id : dir ? await ensureDeviceFor(dir, key) : undefined) : undefined
      if (id) out.device_id = id
    }
  } else if (ctx.via === 'loopback') out.auth = 'this computer'
  else if (ctx.via === 'perimeter') out.auth = 'trusted network'
  return out
}
