// The HTTP surface for device approval (access/device-requests).
//
//   LOGIN SURFACE — reachable by anyone the daemon would send to /login:
//     POST /api/devices/request  { name? }        → { id, code, secret, expiresAt, notified }
//     POST /api/devices/status   { id, secret }   → pending | approved (+ session cookie) | denied | expired
//
//   FULL ACCESS ONLY — loopback / tailnet / trusted CIDR, or an admin session:
//     GET  /api/devices                          → pending + recent requests, live sessions, notifier
//     GET  /api/devices/requests/:id             → one request's public fields (never secretHash)
//     POST /api/devices/approve  { id }
//     POST /api/devices/deny     { id }
//     POST /api/devices/revoke   { id }          → a session handle (request id, or s-… for a login)
//                                                  Closes that browser's open chats and terminals at once.
//     POST /api/devices/capability { id, name, on } → one of that session's capabilities
//                                                  (access/capabilities); a signed-in session only, never
//                                                  this machine's loopback, so a bot cannot change it.
//                                                  Terminal off ends that browser's open terminals.
//     POST /api/devices/app-version { version, kind } → an approved device's own app version (access/device-app-version)
//     GET  /api/devices/names                    → { names: { <device id>: <display name> } }, for the chat
//
//   OWNER GRANTS (the owner's session AND a fresh proof: a sign-in under 5 minutes old, route-kit requireFreshProof):
//     POST /api/devices/approve  { id, scope: 'owner' }   approve a request straight to Owner (HTTPS only, 30 days)
//     POST /api/devices/grant-owner  { id }               raise an approved device to Owner
//     POST /api/devices/revoke-owners {}                  sign out every Owner device (this one too)
//   Every grant tells the other Owner devices and the owner's alert channel (access/owner-notice).
//
//   THE OWNER'S OWN SESSION ONLY (route-kit requireOwnerSession: not this machine, not a bot):
//     POST /api/devices/rename   { id, name }    → an approved device's display name; its id stays
//     POST /api/devices/short-signin/add    { ip, label }   the short sign-in list (access/short-signin)
//     POST /api/devices/short-signin/remove { ip }
//     POST /api/devices/short-signin/init   {}              start an empty list where there is none
//
// Every POST demands
// `content-type: application/json` (the cheap CSRF guard: a cross-site form or
// text/plain POST needs no preflight, a JSON one does), and the full-access
// routes also refuse a Host header that only DNS rebinding would produce.

import { loadAuth, signInMode, updateAuth } from './auth-store.ts'
import { digest } from '../lib/core/secrets.ts'
import { localPasskeys, remotePasskeys } from './local-link.ts'
import { cleanDeviceName, defaultDeviceName, deviceNames, ensureDeviceFor, isDeviceId, renameDevice } from './devices.ts'
import { createDeviceRequestStore, DEVICE_SESSION_TTL_MS, grantOwnerByHandle, revokeOwnerSessions, ID_RE, isTrustedHostHeader, listSessions, mintDeviceSession, mintPersonSession, PERSON_DEVICE_TEXT, personDeviceOfHandle, reverseDns, revokeHandle, setCapabilityByHandle, setScopeByHandle, sanitizeHostname, sanitizeReason, sanitizeRequestName, sessionHandle, summarizeUserAgent, type DeviceRequestStore, type SeenTracker } from './device-requests.ts'
import { CAPABILITIES, isCapability } from './capabilities.ts'
import { DEFAULT_DEVICE_SCOPE, isGrantableScope, isSessionScope } from './scope-policy.ts'
import { queueOwnerNotice } from './owner-notice.ts'
import type { DeviceNotifier } from './device-notifier.ts'
import { normalizeIp } from './peer-access.ts'
import { addShortSignIn, initShortSignIn, loadShortSignIn, removeShortSignIn, SHORT_SESSION_TTL_MS, shortSignInFor } from './short-signin.ts'
import { inspectTlsSummary, type TlsSummary } from './tls-cert.ts'
import type { TlsSetupCheck } from './tls-setup-check.ts'
import type { Throttle } from './throttle.ts'
import { parseAppReport, reportAppVersion } from './device-app-version.ts'
import { SIGN_IN_OFF_FOR_PERSON } from './people.ts'
import { sessionCookie } from './cookie.ts'
import { hasFullAccess, requireFreshProof, requireOwner, requireOwnerSession, type RouteCtx } from './require.ts'
import { NO_STORE } from '../lib/core/refusal.ts'
import { sessionTokenOf } from './cookie.ts'

export { createDeviceRequestStore }

export type DeviceRouteDeps = {
  authDirPath: string
  store: DeviceRequestStore
  notifier: DeviceNotifier
  throttle: Throttle
  peerIp: string | null | undefined
  secure: boolean
  seen?: SeenTracker
  /** Status-poll limiter, shared per server. */
  polls: PollLimiter
  /** Reverse DNS; injectable so tests never touch the network. */
  resolveHostname?: (ip: string) => Promise<string | null>
  /** Extra Host names the dashboard is served on (SEEYOURAI_DASHBOARD_HOSTS). */
  extraHosts?: readonly string[]
  log?: (line: string) => void
  /** The open full terminals (commands/terminal-ws): ended when their session loses the switch or is revoked. */
  terminals?: { closeHandle(handle: string, why: string): number }
  /** Directory holding cert.pem/key.pem/source.json, for surfacing HTTPS state on /access. */
  tlsDir?: string
  /** Injectable for tests. */
  tlsInfo?: () => Promise<TlsSummary>
  /** With no certificate: can this computer get one, and if not, why? Shared per server (it remembers). */
  tlsSetup?: TlsSetupCheck
  /** Clock for tests; defaults to Date.now. */
  now?: () => number
  /** Tells the waiting Owner-grant notices (access/owner-notice), now: the daemon's sender. Absent = they wait for its next sweep. */
  ownerNotices?: { drain(): Promise<unknown> }
}

const json = (body: unknown, status = 200, extra?: Headers) => {
  const h = new Headers(extra)
  h.set('cache-control', NO_STORE['cache-control'])
  h.set('content-type', 'application/json')
  return new Response(JSON.stringify(body), { status, headers: h })
}
const isJson = (req: Request) => (req.headers.get('content-type') ?? '').toLowerCase().split(';')[0]!.trim() === 'application/json'
const tooMany = (retryAfterSec: number, error: string) =>
  json({ error, retryAfterSec }, 429, new Headers({ 'retry-after': String(retryAfterSec) }))

/** At most `max` status polls per IP per minute (the page polls every 3 s = 20). */
export function createPollLimiter(max = 40, windowMs = 60_000) {
  const hits = new Map<string, number[]>()
  return {
    check(ip: string | null | undefined, now = Date.now()): { ok: true } | { ok: false; retryAfterSec: number } {
      const key = normalizeIp(ip) || '<unknown>'
      if (hits.size > 2000) hits.clear()
      const list = (hits.get(key) ?? []).filter(t => now - t < windowMs)
      if (list.length >= max) {
        hits.set(key, list)
        return { ok: false, retryAfterSec: Math.max(1, Math.ceil((list[0]! + windowMs - now) / 1000)) }
      }
      list.push(now)
      hits.set(key, list)
      return { ok: true }
    },
  }
}
export type PollLimiter = ReturnType<typeof createPollLimiter>

export async function deviceRoutes(req: Request, url: URL, ctx: RouteCtx, deps: DeviceRouteDeps): Promise<Response | null> {
  const p = url.pathname
  if (p !== '/api/devices' && !p.startsWith('/api/devices/')) return null
  const log = deps.log ?? ((l: string) => process.stderr.write(l + '\n'))
  const now = deps.now ?? Date.now
  const ip = normalizeIp(deps.peerIp) || null

  // ---- login surface ----------------------------------------------------
  if (p === '/api/devices/request') {
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
    if (!isJson(req)) return json({ error: 'send JSON' }, 415)
    const body = (await req.json().catch(() => null)) as { name?: unknown } | null
    const n = sanitizeRequestName(body?.name)
    if (!n.ok) return json({ error: n.error }, 400)
    if (!ip) return json({ error: 'cannot tell where this request came from' }, 400)
    const out = await deps.store.request({
      ip,
      name: n.name,
      device: summarizeUserAgent(req.headers.get('user-agent')),
      shortSignIn: await shortSignInFor(deps.authDirPath, ip),
      https: deps.secure,
      // A browser that already holds a person's sign-in says so (from its cookie, via the gate: never from the body): the owner's card then offers that person first.
      ...(ctx.person ? { heldPerson: ctx.person.id } : {}),
    }, now())
    if (out.kind === 'limited') {
      log(`daemon: DEVICE REQUEST refused from ${ip} — ${out.scope === 'ip' ? 'this address' : 'everyone'} hit the hourly limit`)
      return tooMany(out.retryAfterSec, 'too many access requests — try again later')
    }
    if (out.kind === 'existing') {
      // The id says whose it is to the browser that asked. No code: it may be another browser's, and its code read out here
      // would get that one approved.
      return json({ id: out.request.id, expiresAt: out.request.expiresAt, existing: true })
    }
    let r = out.request
    // Sanitized HERE, whatever the resolver returned: a PTR record is set by
    // whoever controls that reverse zone, and it goes into the mail.
    const host = sanitizeHostname(await (deps.resolveHostname ?? reverseDns)(ip).catch(() => null))
    if (host) { await deps.store.setHostname(r.id, host); r = { ...r, hostname: host } }
    const sent = await deps.notifier.notify(r).catch(() => ({ delivered: false, detail: 'notifier failed' }))
    // The secret never appears in a log line or a mail.
    log(`daemon: DEVICE REQUEST ${r.code} from ${ip} (${r.device}${r.shortSignIn ? `, SHORT SIGN-IN ${r.shortSignIn.label}` : ''}) — ${sent.delivered ? sent.detail : `not notified: ${sent.detail}`}`)
    return json({ id: r.id, code: r.code, secret: out.secret, expiresAt: r.expiresAt, notified: sent.delivered }, 201)
  }

  if (p === '/api/devices/status') {
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
    if (!isJson(req)) return json({ error: 'send JSON' }, 415)
    const poll = deps.polls.check(ip, now())
    if (!poll.ok) return tooMany(poll.retryAfterSec, 'checking too often — slow down')
    const t = deps.throttle.check(ip, now())
    if (t.locked) return tooMany(t.retryAfterSec, 'too many wrong attempts — wait and ask again')
    const body = (await req.json().catch(() => null)) as { id?: unknown; secret?: unknown } | null
    const id = typeof body?.id === 'string' ? body.id : ''
    const secret = typeof body?.secret === 'string' ? body.secret : ''
    const c = await deps.store.claim(id, secret, now(), { https: deps.secure })
    if (c.kind === 'not-found') {
      const f = deps.throttle.fail(ip, 'device')
      return json({ error: 'no such request', ...(f.locked ? { retryAfterSec: f.retryAfterSec } : {}) }, 404)
    }
    if (c.kind === 'pending') return json({ status: 'pending', expiresAt: c.expiresAt })
    if (c.kind === 'denied') return json({ status: 'denied' })
    if (c.kind === 'expired') return json({ status: 'expired' })
    if (c.kind === 'claimed') return json({ status: 'claimed', error: 'this approval was already used' }, 410)
    // Owner is handed out only on the HTTPS address. This try ended the approval (its secret crossed plain http), so ask again from https.
    if (c.kind === 'needs-https') return json({ status: 'needs-https', error: 'this device was approved as Owner, and Owner is only granted on the HTTPS address. That approval is now cancelled: open this dashboard at its https address, ask for access again from there, and have it approved again.' }, 409)
    deps.throttle.succeed(ip, 'device')
    // A listed address gets the same 2-hour rule a password login there gets —
    // whether it asked from there or collects from there. (Not the login-only
    // networks: there the owner looked at this one device and said yes.)
    const shortSignIn = !!c.request.shortSignIn || (await shortSignInFor(deps.authDirPath, ip)) !== null
    const ttlMs = shortSignIn ? SHORT_SESSION_TTL_MS : DEVICE_SESSION_TTL_MS
    // An approval for a person mints a person session (the person may have been removed since); anything else, as before.
    const minted = c.request.personId
      ? await mintPersonSession(deps.authDirPath, c.request, { shortSignIn, ttlMs, now: now(), secure: deps.secure })
      : await mintDeviceSession(deps.authDirPath, c.request, { shortSignIn, ttlMs, now: now(), secure: deps.secure })
    if (!minted) return json({ status: 'denied' })
    if (c.request.scope === 'owner') {
      log(`daemon: OWNER GRANTED to device ${c.request.code} (approved as Owner, signed in from ${ip}) for 30 days`)
      await queueOwnerNotice(deps.authDirPath, { device: defaultDeviceName(c.request.name, c.request.device), handle: c.request.id, now: now() }).catch(() => {})
      await deps.ownerNotices?.drain().catch(() => {})
    }
    const { token, expiresAt } = minted
    log(`daemon: DEVICE ${c.request.code} signed in from ${ip} — ${shortSignIn ? '2 h (short sign-in)' : '90 day'} session`)
    return json(
      {
        status: 'approved', expiresAt, ttlSec: Math.floor(ttlMs / 1000), shortSignIn,
        note: shortSignIn ? 'This device only gets a short sign-in, so the session lasts 2 hours.' : (c.request.scope === 'owner' ? 'Owner for 30 days, then Full until this device signs in again.' : 'Signed in for 90 days.'),
      },
      200,
      new Headers({ 'set-cookie': sessionCookie(token, deps.secure, Math.floor(ttlMs / 1000)) }),
    )
  }

  // ---- full access only -------------------------------------------------
  if (!hasFullAccess(ctx.access)) return json({ error: 'forbidden' }, 403)
  if (!isTrustedHostHeader(req.headers.get('host'), deps.extraHosts)) {
    log(`daemon: DEVICE admin call refused — untrusted Host header (possible DNS rebinding); add it to SEEYOURAI_DASHBOARD_HOSTS if it is yours`)
    return json({ error: 'untrusted Host header — add this name to SEEYOURAI_DASHBOARD_HOSTS' }, 403)
  }

  if (p === '/api/devices/names') {
    if (req.method !== 'GET') return json({ error: 'GET only' }, 405)
    return json({ names: deviceNames(await loadAuth(deps.authDirPath)) })
  }

  // An approved device's page says which app version it runs. Its own record only (found from its session), once per page load.
  if (p === '/api/devices/app-version') {
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
    if (!isJson(req)) return json({ error: 'send JSON' }, 415)
    if (!ctx.sessionKey) return json({ error: 'only an approved device can say this' }, 403)
    if (Number(req.headers.get('content-length') ?? 0) > 1024) return json({ error: 'too large' }, 413)
    const report = parseAppReport(await req.json().catch(() => null))
    if (!report) return json({ error: 'version and kind are not valid' }, 400)
    const out = await reportAppVersion(deps.authDirPath, ctx.sessionKey, report, now())
    if (out.kind === 'refused') return json({ error: 'only an approved device can say this' }, 403)
    return json({ ok: true, changed: out.kind === 'saved' })
  }

  if (p.startsWith('/api/devices/requests/')) {
    if (req.method !== 'GET') return json({ error: 'GET only' }, 405)
    const id = p.slice('/api/devices/requests/'.length)
    if (!ID_RE.test(id)) return json({ error: 'not a request id' }, 400)
    const reqItem = (await deps.store.list(now())).find(r => r.id === id)
    if (!reqItem) return json({ error: 'no such request' }, 404)
    return json({ request: reqItem })
  }

  if (p === '/api/devices') {
    if (req.method !== 'GET') return json({ error: 'GET only' }, 405)
    const t = now()
    const all = await deps.store.list(t)
    const notifier = { kind: deps.notifier.kind, describe: deps.notifier.describe, ...(deps.notifier.bot ? { bot: deps.notifier.bot } : {}) }
    // The chat's card reads only this much, often: no auth-store read or write, no TLS probe.
    if (url.searchParams.get('requests') === '1') {
      return json({ notifier, pending: all.filter(r => r.status === 'pending'), recent: all.filter(r => r.status !== 'pending').slice(-20).reverse() })
    }
    // A device approved before devices had records gets one now, so the page can name and rename it.
    const before = await loadAuth(deps.authDirPath)
    for (const [key, s] of Object.entries(before.sessions)) if (s.kind === 'device' && !s.deviceId && s.expiresAt > t) await ensureDeviceFor(deps.authDirPath, key, t)
    const state = await loadAuth(deps.authDirPath)
    const token = sessionTokenOf(req)
    const sessions = listSessions(state, deps.seen, t)
    // Which session is the caller's own, so the page can say "this browser".
    let mine: string | null = null
    let mineKey: string | null = null
    if (token) {
      const key = await digest(token)
      mineKey = key
      const s = state.sessions[key]
      if (s && s.expiresAt > t) mine = sessionHandle(key, s)
    }
    const tls = deps.tlsInfo
      ? await deps.tlsInfo().catch(() => undefined)
      : deps.tlsDir
        ? await inspectTlsSummary(deps.tlsDir).catch(() => undefined)
        : undefined
    const setup = tls?.kind === 'none' ? await deps.tlsSetup?.().catch(() => null) : null
    return json({
      notifier,
      pending: all.filter(r => r.status === 'pending'),
      recent: all.filter(r => r.status !== 'pending').slice(-20).reverse(),
      sessions,
      mine,
      shortSignIn: await loadShortSignIn(deps.authDirPath),
      signIn: {
        mode: signInMode(state),
        pin: state.pinHash !== null,
        password: state.passwordHash !== null,
        passkeys: remotePasskeys(state).length,
        // The passkeys that sign in this computer's own browser at localhost (access/local-link): listed so the owner can remove one.
        ...(localPasskeys(state).length ? { localPasskeys: localPasskeys(state).map(c => ({ id: c.id, label: c.label, createdAt: c.createdAt, lastUsedAt: c.lastUsedAt })) } : {}),
        hosts: state.hosts.map(h => ({ name: h.name, chat: h.chat === true })),
        ...(state.damaged ? { damaged: true } : {}),
      },
      // The fingerprint keys of live sessions, under their devices (device-key-routes): a key whose session has ended is not listed.
      deviceKeys: (state.deviceKeys ?? []).flatMap(k => {
        const sess = Object.hasOwn(state.sessions, k.sessionKey) ? state.sessions[k.sessionKey] : undefined
        return sess && sess.expiresAt > t ? [{ id: k.id, label: k.label, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt, handle: sessionHandle(k.sessionKey, sess), mine: k.sessionKey === mineKey }] : []
      }),
      ...(tls ? { tls: setup ? { ...tls, setup } : tls } : {}),
    })
  }

  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  // Who gets in is the owner's call, in either profile: a signed-in browser, never this machine
  // by itself (a bot asked to approve a device has no way to here).
  const notOwner = requireOwner(ctx)
  if (notOwner) {
    log(`daemon: DEVICE admin call ${p} refused: ${ctx.via === 'loopback' ? 'a program on this machine' : 'no signed-in owner'} (approve on the Access page, signed in, or with seeyourai auth devices at a terminal)`)
    return notOwner
  }
  if (!isJson(req)) return json({ error: 'send JSON' }, 415)
  const body = (await req.json().catch(() => null)) as { id?: unknown; ip?: unknown; label?: unknown; on?: unknown; name?: unknown; scope?: unknown; reason?: unknown; person?: unknown } | null

  if (p === '/api/devices/rename') {
    const devId = body?.id
    if (!isDeviceId(devId)) return json({ error: 'not a device id' }, 400)
    const name = cleanDeviceName(body?.name)
    if (!name) return json({ error: 'give it a name: letters, digits and spaces' }, 400)
    if (!(await renameDevice(deps.authDirPath, devId, name))) return json({ error: 'no such device' }, 404)
    log(`daemon: DEVICE ${devId} RENAMED by ${ip ?? 'local'}`)
    return json({ ok: true, id: devId, name })
  }

  // The short sign-in list. Only full access gets here, so a shared device
  // cannot take itself off it unless someone is signed in on it.
  const short = /^\/api\/devices\/short-signin\/(add|remove|init)$/.exec(p)
  if (short) {
    const error = short[1] === 'add' ? await addShortSignIn(deps.authDirPath, body?.ip, body?.label)
      : short[1] === 'remove' ? await removeShortSignIn(deps.authDirPath, body?.ip)
      : await initShortSignIn(deps.authDirPath)
    if (error) return json({ error }, 400)
    log(`daemon: SHORT SIGN-IN LIST ${short[1]} by ${ip ?? 'local'}`)
    return json({ ok: true, shortSignIn: await loadShortSignIn(deps.authDirPath) })
  }

  if (p === '/api/devices/remove-local-passkey') {
    const cid = typeof body?.id === 'string' ? body.id : ''
    let gone = false
    await updateAuth(deps.authDirPath, s => {
      gone = s.credentials.some(c => c.id === cid && c.localOnly === true)
      // The sessions made at localhost (by that passkey or by the link) end with it.
      return gone ? { ...s, credentials: s.credentials.filter(c => !(c.id === cid && c.localOnly === true)), sessions: Object.fromEntries(Object.entries(s.sessions).filter(([, v]) => v.local !== true)) } : null
    })
    if (!gone) return json({ error: 'no such passkey for this computer\'s browser' }, 404)
    log(`daemon: LOCALHOST PASSKEY REMOVED by ${ip ?? 'local'}`)
    return json({ ok: true })
  }

  const id = typeof body?.id === 'string' ? body.id : ''

  if (p === '/api/devices/approve' || p === '/api/devices/deny') {
    if (!ID_RE.test(id)) return json({ error: 'not a request id' }, 400)
    const verdict = p.endsWith('/approve') ? 'approved' : 'denied'
    // For a person: no level (a person's device is always a member); the person must be a member with agents; sign-in must be required.
    if (body?.person !== undefined) {
      if (verdict !== 'approved') return json({ error: 'person goes with approve only' }, 400)
      if (body.scope !== undefined) return json({ error: "a person's device has no level of its own: send person or scope, not both" }, 400)
      if (typeof body.person !== 'string') return json({ error: 'person must be a person id' }, 400)
      const state = await loadAuth(deps.authDirPath)
      const person = Object.hasOwn(state.people ?? {}, body.person) ? state.people![body.person] : undefined
      if (!person) return json({ error: 'no such person' }, 400)
      if (person.role !== 'member') return json({ error: `${person.name} is not a member: only a member can have a device approved for them` }, 400)
      if (!person.agents.length) return json({ error: `${person.name} has no agents yet: give them one first` }, 400)
      if (signInMode(state) !== 'on') return json({ error: SIGN_IN_OFF_FOR_PERSON, reason: 'sign-in-off' }, 409)
      const d = await deps.store.decide(id, 'approved-member', now(), undefined, sanitizeReason(body?.reason), { personId: person.id })
      if (d.kind === 'not-found') return json({ error: 'no such request' }, 404)
      if (d.kind === 'expired') return json({ error: 'that request has expired' }, 410)
      if (d.kind === 'already') return json({ error: `already ${d.status}`, status: d.status }, 409)
      if (d.kind !== 'ok') return json({ error: 'not approved' }, 409)
      log(`daemon: DEVICE ${d.request.code} APPROVED-MEMBER by ${ip ?? 'local'} (request from ${d.request.ip}, for person ${person.id})`)
      void Promise.resolve(deps.notifier.notifyOutcome?.(d.request, 'approved')).catch(() => {})
      return json({ ok: true, id, code: d.request.code, status: 'approved', person: person.id })
    }
    if (verdict === 'approved' && body?.scope !== undefined && !isSessionScope(body.scope)) {
      return json({ error: "scope must be 'owner', 'full', 'no-terminal', or 'chat'" }, 400)
    }
    // Owner is the one level that asks again: a sign-in under 5 minutes old, even from an Owner device.
    if (verdict === 'approved' && body?.scope === 'owner') {
      const stale = requireFreshProof(ctx, now(), 'make a device Owner')
      if (stale) return stale
    }
    const scope = verdict === 'approved' ? (isSessionScope(body?.scope) ? body.scope : DEFAULT_DEVICE_SCOPE) : undefined
    const d = await deps.store.decide(id, verdict, now(), scope, sanitizeReason(body?.reason))
    if (d.kind === 'not-found') return json({ error: 'no such request' }, 404)
    if (d.kind === 'expired') return json({ error: 'that request has expired' }, 410)
    if (d.kind === 'already') return json({ error: `already ${d.status}`, status: d.status }, 409)
    if (d.kind === 'not-https') return json({ error: 'That request was made over plain http, so it cannot be approved as Owner. Ask again from the https address (the person opens this dashboard at https and asks there), then approve it as Owner.', reason: 'needs-https' }, 409)
    log(`daemon: DEVICE ${d.request.code} ${verdict.toUpperCase()} by ${ip ?? 'local'} (request from ${d.request.ip}${scope ? `, scope ${scope}` : ''})`)
    // The approver agent hears how it ended (by mail), so it does not ask its human again in text.
    void Promise.resolve(deps.notifier.notifyOutcome?.(d.request, verdict)).catch(() => {})
    return json({ ok: true, id, code: d.request.code, status: verdict, ...(scope ? { scope } : {}) })
  }

  if (p === '/api/devices/grant-owner') {
    if (!/^(?:[0-9a-f]{32}|s-[A-Za-z0-9]{1,16})$/.test(id)) return json({ error: 'not a session id' }, 400)
    const stale = requireFreshProof(ctx, now(), 'make a device Owner')
    if (stale) return stale
    const r = await grantOwnerByHandle(deps.authDirPath, id, now())
    if (r.kind === 'not-found') return json({ error: 'no such device' }, 404)
    if (r.kind === 'not-a-device') return json({ error: 'That is already Owner: a sign-in with the PIN, password or a passkey is Owner by itself. Only an approved device is raised to Owner.' }, 400)
    if (r.kind === 'already-owner') return json({ error: 'That device is already Owner, nothing to change. It signs in again when its 30 days end.' }, 409)
    if (r.kind === 'person-device') return json({ error: PERSON_DEVICE_TEXT(r.person), reason: 'person-device' }, 400)
    if (r.kind === 'not-https') return json({ error: 'Owner is only granted to a device that is on the HTTPS address. Open this dashboard at its https address on that device, ask for access again from there, and approve it as Owner.', reason: 'needs-https' }, 409)
    log(`daemon: OWNER GRANTED to ${r.device} (session ${id}) by ${ip ?? 'local'} for 30 days`)
    await deps.ownerNotices?.drain().catch(() => {})
    return json({ ok: true, id, scope: 'owner', ownerUntil: r.until })
  }

  if (p === '/api/devices/revoke-owners') {
    const stale = requireFreshProof(ctx, now(), 'sign out every Owner device')
    if (stale) return stale
    const gone = await revokeOwnerSessions(deps.authDirPath, now())
    for (const h of gone) deps.terminals?.closeHandle(h, 'signed out')
    log(`daemon: ALL OWNER DEVICES SIGNED OUT by ${ip ?? 'local'} (${gone.length} session(s))`)
    return json({ ok: true, revoked: gone.length })
  }

  if (p === '/api/devices/revoke') {
    if (!/^(?:[0-9a-f]{32}|s-[A-Za-z0-9]{1,16})$/.test(id)) return json({ error: 'not a session id' }, 400)
    const n = await revokeHandle(deps.authDirPath, deps.store, id)
    if (!n) return json({ error: 'no such session' }, 404)
    log(`daemon: SESSION ${id} REVOKED by ${ip ?? 'local'}`)
    deps.terminals?.closeHandle(id, 'signed out')
    return json({ ok: true, id, revoked: n })
  }

  if (p === '/api/devices/capability') {
    // The owner's own hand: not this machine's loopback (any local process, a bot included).
    const notOwner = requireOwnerSession(ctx)
    if (notOwner) return notOwner
    if (!/^(?:[0-9a-f]{32}|s-[A-Za-z0-9]{1,16})$/.test(id)) return json({ error: 'not a session id' }, 400)
    const name = body?.name
    if (!isCapability(name)) return json({ error: `no such capability (there are: ${Object.keys(CAPABILITIES).join(', ')})` }, 400)
    if (typeof body?.on !== 'boolean') return json({ error: 'on must be true or false' }, 400)
    const n = await setCapabilityByHandle(deps.authDirPath, id, name, body.on)
    if (!n) return json({ error: 'no such session' }, 404)
    log(`daemon: DEVICE CAPABILITY ${name} ${body.on ? 'ON' : 'OFF'} for session ${id} by ${ip ?? 'local'}`)
    if (name === 'terminal' && !body.on) deps.terminals?.closeHandle(id, 'Terminal was turned off for this device')
    return json({ ok: true, id, name, on: body.on })
  }

  if (p === '/api/devices/scope') {
    // What a device may do is the owner's own hand: not this machine's loopback (any local process, a bot included).
    const notOwner = requireOwnerSession(ctx)
    if (notOwner) return notOwner
    if (!/^(?:[0-9a-f]{32}|s-[A-Za-z0-9]{1,16})$/.test(id)) return json({ error: 'not a session id' }, 400)
    if (!isGrantableScope(body?.scope)) return json({ error: "scope must be 'full', 'no-terminal', or 'chat' (Owner is granted with Make Owner, which asks you to confirm it is you)" }, 400)
    const person = personDeviceOfHandle(await loadAuth(deps.authDirPath), id, now())
    if (person) return json({ error: PERSON_DEVICE_TEXT(person.name), reason: 'person-device' }, 400)
    const n = await setScopeByHandle(deps.authDirPath, id, body.scope, now())
    if (!n) return json({ error: 'no such session' }, 404)
    log(`daemon: DEVICE SCOPE ${body.scope} for session ${id} by ${ip ?? 'local'}`)
    if (body.scope !== 'full' && body.scope !== 'owner') deps.terminals?.closeHandle(id, 'Terminal is not allowed for this device')
    return json({ ok: true, id, scope: body.scope })
  }

  return json({ error: 'not found' }, 404)
}
