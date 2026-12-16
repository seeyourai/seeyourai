// /api/access: how locked this computer is (lib/access/access-profile), and the owner's switches.
//
//   GET  /api/access            the profile, sign-in, Terminal, and what the environment would
//                               widen: for the dashboard's banner and the Access page.
//   POST /api/access/profile    {profile: 'locked' | 'home'}   owner only (route-kit requireOwner)
//   POST /api/access/terminal   {on: boolean}                  owner only
//   /api/access/hosts           add / remove another computer (owner + fresh proof), see hostsRoute
//   POST /api/access/pin        {pin, current?}                the first PIN at the computer itself (nothing set up), or an owner's set/change with fresh proof
//
// Owner only means a signed-in browser, in either profile: never this machine by itself, so a
// bot asked in chat to "let that computer in" has no route here that does it.

import { accessProfile, allSessions, authDir, revokeAllSessions, setRecoveryCode, hashPassword, pinProblem, verifyPassword, withoutPinSessions, httpsOnlyOn, isConfigured, lockedTo, loadAuth, keysOfLiveSessions, remoteSignInMethods, requireBlocker, signInMode, terminalOn, updateAuth, type AccessProfile, type AuthState } from '../lib/access/auth-store.ts'
import { remotePasskeys } from '../lib/access/local-link.ts'
import { ignoredWideningNote } from '../lib/access/access-profile.ts'
import { looksLikeBrowser } from '../lib/access/access-profile.ts'
import { addListedHost, removeListedHost, unlistedHosts, type Tailnet } from '../lib/access/host-credential.ts'
import { sessionHandle } from '../lib/access/device-requests.ts'
import { declaredHosts, isOwnOrigin } from '../lib/access/request-guard.ts'
import { createPinGuard, type PinGuard } from '../lib/access/pin-guard.ts'
import { whyNotRelaxSignIn } from '../lib/access/people.ts'
import { memberDeniedResponse } from '../lib/access/member-policy.ts'
import { peerAccessFromEnv, type PeerAccessOpts } from '../lib/access/peer-access.ts'
import { isOwnerSession, no, nostore, requireFreshProof, requireFull, requireOwner, requireOwnerSession, type RouteCtx } from './route-kit.ts'

export interface AccessRouteOpts {
  seeyouraiHome?: string
  /** The network settings the daemon started with; default the environment. */
  peerAccess?: PeerAccessOpts
  /** Whether the daemon's TLS listener is currently serving. */
  tlsServing?: () => boolean
  log?: (line: string) => void
  /** The PIN tries guard, shared with /auth/pin. */
  pinGuard?: PinGuard
  /** The address to hold wrong PINs against. */
  placeIp?: string | null
  /** Clock for tests; defaults to Date.now. */
  now?: () => number
  /** The daemon's open terminals and chats: a signed-out browser's end at once. */
  terminals?: { closeHandle(handle: string, why: string): number }
  /** Tells the other Owner devices (lib/access/owner-notice). */
  ownerNotices?: { drain(): Promise<unknown> }
  /** The tailnet the hosts list is checked against; default the local Tailscale. */
  tailnet?: Tailnet
}

/** What the environment widens: the setting names only, never their values. */
function widening(env: PeerAccessOpts): string[] {
  return [env.extraCidrs?.trim() ? 'SEEYOURAI_TRUSTED_CIDRS' : '', env.allowAny ? 'SEEYOURAI_ALLOW_ANY_PEER' : ''].filter(Boolean)
}

export function accessSummary(state: AuthState, ctx: RouteCtx, env: PeerAccessOpts, opts: { tlsServing?: boolean } = {}) {
  const profile = accessProfile(state)
  const widened = widening(env)
  return {
    profile,
    signIn: signInMode(state),
    terminal: terminalOn(state),
    configured: isConfigured(state),
    pin: state.pinHash !== null,
    password: state.passwordHash !== null,
    recovery: state.recoveryHash !== null,
    passkeys: remotePasskeys(state).length,
    remoteSignIn: remoteSignInMethods(state),
    httpsOnly: httpsOnlyOn(state),
    ...(opts.tlsServing !== undefined ? { tlsServing: opts.tlsServing } : {}),
    atComputer: ctx.atComputer === true,
    scope: ctx.scope ?? 'full',
    /** This browser is signed in as the full-access owner, so it may use the switches. */
    owner: isOwnerSession(ctx),
    /** This browser holds a session (so the page offers Sign out). */
    session: ctx.via === 'session' || ctx.sessionKey !== undefined,
    /** How it signed in (passkey, password, PIN, recovery code, approved device), for the Account line. */
    ...(ctx.sessionMethod ? { signedInWith: ctx.sessionMethod } : {}),
    /** Settings in the environment that widen who gets in: honoured in Home, ignored in Locked. */
    widened: profile === 'home' ? widened : [],
    ignored: profile === 'locked' ? widened : [],
    ...(state.damaged ? { damaged: true } : {}),
  }
}

const isJson = (req: Request) => (req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')

export async function accessRoutes(req: Request, url: URL, ctx: RouteCtx, o: AccessRouteOpts): Promise<Response | null> {
  const p = url.pathname
  if (p !== '/api/access' && !p.startsWith('/api/access/')) return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  // A member has the trimmed summary and nothing else here (the gate refuses the rest before this runs).
  if (ctx.scope === 'member' && p !== '/api/access') return memberDeniedResponse()
  const dir = authDir(o.seeyouraiHome)
  const env = o.peerAccess ?? peerAccessFromEnv()
  const log = o.log ?? ((l: string) => process.stderr.write(l + '\n'))

  const tlsServing = o.tlsServing?.() ?? false

  if (p === '/api/access') {
    if (req.method !== 'GET') return no('GET only', 405)
    // A member learns only who they are signed in as: none of the profile, sign-in methods, widening settings or Terminal state.
    if (ctx.scope === 'member') return Response.json({ scope: 'member', session: true, owner: false, person: ctx.person ? { id: ctx.person.id, name: ctx.person.name } : null }, nostore)
    return Response.json(accessSummary(await loadAuth(dir), ctx, env, { tlsServing }), nostore)
  }

  if (p === '/api/access/hosts' || p.startsWith('/api/access/hosts/')) return hostsRoute(req, p, ctx, o, dir, log)

  const which = p === '/api/access/profile' ? 'profile'
    : p === '/api/access/terminal' ? 'terminal'
    : p === '/api/access/remote-signin' ? 'remote-signin'
    : p === '/api/access/https-only' ? 'https-only'
    : p === '/api/access/require-signin' ? 'require-signin'
    : p === '/api/access/pin' ? 'pin'
    : p === '/api/access/logout-all' ? 'logout-all'
    : p === '/api/access/recovery-code' ? 'recovery-code'
    : null
  if (!which) return no('not found', 404)
  if (req.method !== 'POST') return no('POST only', 405)
  if (which === 'logout-all' || which === 'recovery-code') return secretsRoute(which, req, ctx, o, dir, log)
  if (which === 'pin') return pinRoute(req, ctx, o, dir, env, log, tlsServing)
  const notOwner = which === 'https-only' ? requireOwnerSession(ctx) : requireOwner(ctx)
  if (notOwner) {
    log(`daemon: ACCESS: refused ${which} change from ${ctx.via === 'loopback' ? 'a program on this machine' : `a caller without a sign-in (${ctx.via ?? 'ungated'})`}`)
    return notOwner
  }
  if (!isJson(req)) return no('send JSON', 415)
  const body = (await req.json().catch(() => null)) as { profile?: unknown; on?: unknown; pin?: unknown; password?: unknown } | null

  if (which === 'profile') {
    const want = body?.profile
    if (want !== 'locked' && want !== 'home') return no("profile is 'locked' or 'home'", 400)
    // Loosening the computer (Locked to Home) asks again, even from an Owner browser: a sign-in under 5 minutes old.
    if (want === 'home' && accessProfile(await loadAuth(dir)) === 'locked') {
      const stale = requireFreshProof(ctx, (o.now ?? Date.now)(), 'loosen the computer profile')
      if (stale) return stale
    }
    let why = ''
    const state = await updateAuth(dir, s => {
      if (s.damaged) { why = 'the sign-in file is damaged: see seeyourai auth status on this computer'; return null }
      // Never lock the owner out: Locked needs a way to sign in.
      if (want === 'locked' && !isConfigured(s)) { why = 'no-credential'; return null }
      return accessProfile(s) === want ? null : lockedTo(s, want as AccessProfile)
    }).catch(err => { why = err instanceof Error ? err.message : String(err); return null })
    if (why === 'no-credential') return no('set a PIN first: use Set a PIN on this page', 409, { reason: 'no-credential' })
    if (why || !state) return no(why || 'not changed', 409)
    log(`daemon: ACCESS: this computer is now ${want === 'locked' ? 'LOCKED' : 'HOME'} (changed by a signed-in browser)`)
    const note = ignoredWideningNote(state, env)
    if (note) log(note)
    return Response.json({ ok: true, ...accessSummary(state, ctx, env, { tlsServing }) }, nostore)
  }

  if (which === 'remote-signin') {
    if (body?.pin !== undefined && typeof body.pin !== 'boolean') return no('pin must be true or false', 400)
    if (body?.password !== undefined && typeof body.password !== 'boolean') return no('password must be true or false', 400)
    const wantPin = typeof body?.pin === 'boolean' ? body.pin : undefined
    const wantPw = typeof body?.password === 'boolean' ? body.password : undefined
    if (wantPin === undefined && wantPw === undefined) return no('send pin and/or password booleans', 400)
    const state = await updateAuth(dir, s => {
      if (s.damaged) return null
      const cur = remoteSignInMethods(s)
      return {
        ...s,
        remoteSignIn: {
          pin: wantPin !== undefined ? wantPin : cur.pin,
          password: wantPw !== undefined ? wantPw : cur.password,
        },
      }
    })
    if (state.damaged) return no('the sign-in file is damaged: see seeyourai auth status on this computer', 409)
    const next = remoteSignInMethods(state)
    log(`daemon: ACCESS: remote sign-in set to pin=${next.pin ? 'on' : 'off'}, password=${next.password ? 'on' : 'off'} (by a signed-in browser)`)
    return Response.json({ ok: true, ...accessSummary(state, ctx, env, { tlsServing }) }, nostore)
  }

  if (which === 'require-signin') {
    // Only ever ON, and only with a way to sign in: never lock the owner out, and no new way in is made here.
    // Like turning the profile Locked, it asks for a sign-in under 5 minutes old, even from an Owner browser.
    if (body?.on === false) {
      const why = whyNotRelaxSignIn(await loadAuth(dir), (o.now ?? Date.now)())
      if (why) return no(why, 409, { reason: 'member-devices' })
    }
    if (body?.on !== true) return no('on must be true: sign-in is turned off at this computer (seeyourai auth require off)', 400)
    const cur = await loadAuth(dir)
    if (cur.damaged) return no('the sign-in file is damaged: see seeyourai auth status on this computer', 409)
    // Already on: nothing to change, so nothing to prove and nothing is written.
    if (signInMode(cur) === 'on') return Response.json({ ok: true, ...accessSummary(cur, ctx, env, { tlsServing }) }, nostore)
    const stale = requireFreshProof(ctx, (o.now ?? Date.now)(), 'require sign-in')
    if (stale) return stale
    let blocked: ReturnType<typeof requireBlocker> = null
    const state = await updateAuth(dir, s => {
      blocked = requireBlocker(s)
      return s.damaged || blocked ? null : { ...s, enforce: true, watch: false }
    })
    if (blocked === 'no-credential') return no('set a PIN first: use Set a PIN on this page', 409, { reason: 'no-credential' })
    if (blocked === 'passkey-only') return no('your only way in is a passkey on one device: add a PIN first: use Set a PIN on this page', 409, { reason: 'passkey-only' })
    log(`daemon: ACCESS: sign-in is now REQUIRED (turned on by a signed-in browser)`)
    return Response.json({ ok: true, ...accessSummary(state, ctx, env, { tlsServing }) }, nostore)
  }

  if (which === 'https-only') {
    if (typeof body?.on !== 'boolean') return no('on is true or false', 400)
    const on = body.on
    if (on && !tlsServing) {
      return no('cannot turn HTTPS-only on: no TLS listener is serving. Set up HTTPS first (seeyourai tls setup, or seeyourai tls setup --self-signed) and restart the daemon.', 409, { reason: 'no-tls' })
    }
    const state = await updateAuth(dir, s => (s.damaged ? null : { ...s, httpsOnly: on }))
    if (state.damaged) return no('the sign-in file is damaged: see seeyourai auth status on this computer', 409)
    log(`daemon: ACCESS: HTTPS-only for other devices turned ${on ? 'ON' : 'OFF'} (by a signed-in browser)`)
    return Response.json({ ok: true, ...accessSummary(state, ctx, env, { tlsServing }) }, nostore)
  }

  if (typeof body?.on !== 'boolean') return no('on is true or false', 400)
  const on = body.on
  // Turning Terminal ON asks again, even from an Owner browser: a sign-in under 5 minutes old. Turning it off never does.
  if (on) {
    const stale = requireFreshProof(ctx, (o.now ?? Date.now)(), 'turn Terminal on')
    if (stale) return stale
  }
  const state = await updateAuth(dir, s => (s.damaged ? null : { ...s, terminal: on }))
  if (state.damaged) return no('the sign-in file is damaged: see seeyourai auth status on this computer', 409)
  log(`daemon: ACCESS: Terminal turned ${on ? 'ON' : 'OFF'} (by a signed-in browser)`)
  return Response.json({ ok: true, ...accessSummary(state, ctx, env, { tlsServing }) }, nostore)
}

/**
 * The other computers let in (the dashboard's twin of `seeyourai auth hosts`), by the owner's own hand only:
 * a real Owner session (never a host, this machine itself, mail, a bot or a tool) AND a sign-in under 5 minutes old.
 *   GET    /api/access/hosts/candidates   the owner's tailnet computers not listed yet (for the name box)
 *   POST   /api/access/hosts              {name, chat?}
 *   DELETE /api/access/hosts/<name>
 */
async function hostsRoute(req: Request, p: string, ctx: RouteCtx, o: AccessRouteOpts, dir: string, log: (l: string) => void): Promise<Response> {
  const notOwner = requireOwnerSession(ctx)
  if (notOwner) {
    log(`daemon: ACCESS: refused a hosts change from ${ctx.via === 'loopback' ? 'a program on this machine' : ctx.via === 'host' ? 'another computer' : `a caller without an Owner sign-in (${ctx.via ?? 'ungated'})`}`)
    return notOwner
  }
  const rest = p.slice('/api/access/hosts'.length)
  if (rest === '/candidates') {
    if (req.method !== 'GET') return no('GET only', 405)
    return Response.json({ hosts: await unlistedHosts((await loadAuth(dir)).hosts, o.tailnet) }, nostore)
  }
  const stale = req.method === 'POST' || req.method === 'DELETE' ? requireFreshProof(ctx, (o.now ?? Date.now)(), 'change the computers let in') : null
  if (rest === '') {
    if (req.method !== 'POST') return no('POST only', 405)
    if (stale) return stale
    if (!isJson(req)) return no('send JSON', 415)
    const body = (await req.json().catch(() => null)) as { name?: unknown; chat?: unknown } | null
    if (typeof body?.name !== 'string' || !body.name.trim()) return no('send the computer name as name', 400)
    if (body.chat !== undefined && typeof body.chat !== 'boolean') return no('chat must be true or false', 400)
    if ((await loadAuth(dir)).damaged) return no('the sign-in file is damaged: see seeyourai auth status on this computer', 409)
    const r = await addListedHost(dir, body.name, { chat: body.chat === true, tailnet: o.tailnet, now: (o.now ?? Date.now)() })
    if ('error' in r) return no(`Not added: ${r.error}`, 400, { reason: 'bad-host' })
    log(`daemon: ACCESS: computer ${r.host.name} let in (${r.host.chat ? 'mail and chat' : 'mail'}) by a signed-in browser`)
    return Response.json({ ok: true, host: { name: r.host.name, chat: r.host.chat === true } }, nostore)
  }
  if (!rest.startsWith('/') || rest.indexOf('/', 1) !== -1) return no('not found', 404)
  if (req.method !== 'DELETE') return no('DELETE only', 405)
  if (stale) return stale
  let name: string
  try { name = decodeURIComponent(rest.slice(1)) } catch { return no('bad computer name encoding', 400) }
  if ((await loadAuth(dir)).damaged) return no('the sign-in file is damaged: see seeyourai auth status on this computer', 409)
  if (!(await removeListedHost(dir, name))) return no(`No computer '${name}' on the list.`, 404)
  log(`daemon: ACCESS: computer ${name.toLowerCase()} taken off the list by a signed-in browser`)
  return Response.json({ ok: true }, nostore)
}

/**
 * Two owner actions the command line has always had (`auth logout-all`, `auth recovery`), by the owner's own hand:
 * a real Owner session (sign-in required; never this machine alone, a bot, another computer or a chat-only
 * device), a sign-in under 5 minutes old, and a request from one of our own pages. POST with JSON only.
 *   POST /api/access/logout-all      {}   every other session ends; THIS browser stays signed in
 *   POST /api/access/recovery-code   {}   a new recovery code, in the answer ONCE; the old one stops working
 * The code is never logged; only its hash is stored (setRecoveryCode), as the CLI does.
 */
async function secretsRoute(which: 'logout-all' | 'recovery-code', req: Request, ctx: RouteCtx, o: AccessRouteOpts, dir: string, log: (l: string) => void): Promise<Response> {
  const notOwner = requireOwnerSession(ctx)
  if (notOwner) {
    log(`daemon: ACCESS: refused ${which} from ${ctx.via === 'loopback' ? 'a program on this machine' : `a caller without an Owner sign-in (${ctx.via ?? 'ungated'})`}`)
    return notOwner
  }
  if (!isOwnOrigin(req, ctx.peerIp, declaredHosts())) return no('not from this dashboard', 403)
  if (!isJson(req)) return no('send JSON', 415)
  const stale = requireFreshProof(ctx, (o.now ?? Date.now)(), which === 'logout-all' ? 'sign everyone out' : 'make new recovery codes')
  if (stale) return stale
  if ((await loadAuth(dir)).damaged) return no('the sign-in file is damaged: see seeyourai auth status on this computer', 409)
  if (which === 'logout-all') {
    const gone = allSessions(await loadAuth(dir)).filter(([k]) => k !== ctx.sessionKey).map(([k, v]) => sessionHandle(k, v))
    const n = await revokeAllSessions(dir, (o.now ?? Date.now)(), ctx.sessionKey)
    // Their open terminals and chats end now, not at the next check.
    for (const h of gone) o.terminals?.closeHandle(h, 'signed out')
    log(`daemon: ACCESS: everyone signed out by a signed-in browser (${n} other session(s) ended)`)
    return Response.json({ ok: true, revoked: n, keptThisBrowser: ctx.sessionKey !== undefined }, nostore)
  }
  const mine = ctx.sessionKey !== undefined ? (await loadAuth(dir)).sessions[ctx.sessionKey] : undefined
  const code = await setRecoveryCode(dir, mine && ctx.sessionKey ? { device: 'A signed-in browser (new recovery code)', handle: sessionHandle(ctx.sessionKey, mine), now: (o.now ?? Date.now)() } : undefined)
  await o.ownerNotices?.drain().catch(() => {})
  log('daemon: ACCESS: a new recovery code was made by a signed-in browser (the old one no longer works)')
  return Response.json({ ok: true, codes: [code] }, nostore)
}

/**
 * Set the PIN: the first one at the computer itself while nothing is set up (the dashboard's own "Set a PIN"),
 * or from an Owner browser with fresh proof (a sign-in under 5 minutes old, or the current PIN). Never the
 * network alone: a visitor with no session, or another device, is refused. Stored as the CLI stores it.
 */
async function pinRoute(req: Request, ctx: RouteCtx, o: AccessRouteOpts, dir: string, env: PeerAccessOpts, log: (l: string) => void, tlsServing: boolean): Promise<Response> {
  if (req.method !== 'POST') return no('POST only', 405)
  const before = await loadAuth(dir)
  if (before.damaged) return no('the sign-in file is damaged: see seeyourai auth status on this computer', 409)
  const firstAtComputer = before.pinHash === null && ctx.atComputer === true && nothingSetUp(before) && fromBrowserHere(req)
  if (!firstAtComputer) {
    const notOwner = requireOwner(ctx)
    if (notOwner) {
      log(`daemon: ACCESS: refused PIN change from ${ctx.via === 'loopback' ? 'a program on this machine' : `a caller without a sign-in (${ctx.via ?? 'ungated'})`}`)
      return notOwner
    }
  }
  if (!isJson(req)) return no('send JSON', 415)
  const body = (await req.json().catch(() => null)) as { pin?: unknown; current?: unknown } | null
  if (typeof body?.pin !== 'string') return no('send the new PIN as pin', 400)
  const problem = pinProblem(body.pin)
  if (problem) return no(`Not set: ${problem}`, 400, { reason: 'bad-pin' })
  if (!firstAtComputer) {
    // Setting or changing a way in: the current PIN, or a sign-in under 5 minutes old.
    let knows = false
    const said = typeof body.current === 'string' ? body.current.trim() : ''
    if (said && before.pinHash !== null) {
      // The same tries as /auth/pin: per address and for everyone, so this is no way to guess the PIN.
      const r = await (o.pinGuard ?? defaultPinGuard).attempt(o.placeIp ?? ctx.peerIp, () => verifyPassword(said, before.pinHash))
      if (r.ok) knows = true
      else if (r.kind === 'busy') return no('too many people are trying at once, try again in a moment', 429, { 'retry-after': '5' })
      else if (r.kind === 'locked') return Response.json({ error: 'too many wrong PINs were tried: try again later', reason: 'locked' }, { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': String(r.retryAfterSec) } })
    }
    if (!knows) {
      if (said) return no('That is not the current PIN.', 403, { reason: 'wrong-current' })
      const stale = requireFreshProof(ctx, (o.now ?? Date.now)(), before.pinHash === null ? 'set a PIN' : 'change the PIN')
      if (stale) return stale
    }
  }
  const pinHash = await hashPassword(body.pin)
  let raced = false
  const state = await updateAuth(dir, s => {
    if (s.damaged) return null
    if (firstAtComputer && (s.pinHash !== null || !nothingSetUp(s))) { raced = true; return null }
    // A PIN change ends the other PIN sign-ins (this browser's stays).
    const next: AuthState = { ...s, pinHash, ownerRevokes: (s.ownerRevokes ?? 0) + 1, ...(s.pinHash !== null ? { sessions: withoutPinSessions(s.sessions, ctx.sessionKey) } : {}) }
    return s.deviceKeys ? { ...next, deviceKeys: keysOfLiveSessions(next) } : next
  })
  if (state.damaged) return no('the sign-in file is damaged: see seeyourai auth status on this computer', 409)
  if (raced) return no('a way to sign in was just set up: sign in with it, then change the PIN', 409, { reason: 'raced' })
  log(`daemon: ACCESS: PIN ${before.pinHash === null ? 'set' : 'changed'} (${firstAtComputer ? 'at this computer itself' : 'by a signed-in browser'})`)
  return Response.json({ ok: true, ...accessSummary(state, ctx, env, { tlsServing }) }, nostore)
}

const defaultPinGuard = createPinGuard()

/** Nothing at all to sign in with: no PIN, password, recovery code, or passkey (this computer's Touch ID one included). */
const nothingSetUp = (s: AuthState): boolean => s.pinHash === null && s.passwordHash === null && s.recoveryHash === null && s.credentials.length === 0

/**
 * The first PIN at the computer itself must come from the dashboard page in a browser: it sends an Origin that is this
 * very address, which a plain program does not do. HONEST LIMIT: a header can be forged, so a determined program on
 * this machine (another user's included) could still send it. The ask is only as strong as "someone at this computer";
 * it keeps casual tools and other sites' pages out, not a determined local attacker.
 */
function fromBrowserHere(req: Request): boolean {
  if (!looksLikeBrowser(req)) return false
  const origin = req.headers.get('origin')
  const host = req.headers.get('host')
  if (!origin || !host) return false
  try { return new URL(origin).host === host } catch { return false }
}
