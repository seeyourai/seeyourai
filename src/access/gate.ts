// MAY THIS CALLER COME IN? One decision, for both listeners, made before chat
// sockets, /mcp and every page and route.
//
// Two questions, in order:
//   1. the network (access/peer-access, access/login-only): who may come near at all;
//   2. sign-in (`seeyourai auth require`): off, everyone who passed 1 is in.
//      On, only a session is, with two exceptions:
//        - someone at this machine (access/caller);
//        - another listed host, on the machine routes (access/host-credential);
//          for mail, an enrolled worker's own machine as well (access/mail-trust).
//      Watch: decided as if on, said in the log, and nobody is refused.
//
// Worker routes (/api/worker/*, workers/worker-auth) are decided between the two: past the
// network, a worker token from its own machine and nothing else, whatever sign-in says. The
// enrolment call carries no token yet; its route checks the one-time code and the machine.
//
// The profile (access/access-profile) comes first: Locked means sign-in is on, the
// environment's trusted addresses are ignored, and a BROWSER at this machine signs in too (a
// program here still counts as this machine). With sign-in off, a request that reaches us
// through a proxy here is judged by the address the proxy saw, never as this machine.

import { accessProfile, loadAuth, sessionRecord, signInMode, terminalOn, type AccessProfile, type AuthState } from './auth-store.ts'
import { digest, timingSafeEqual } from '../lib/core/secrets.ts'
import { classifyRoute, FRESH_PROOF_MS, isFreshAlwaysRoute, lastProofAt, LOCAL_WINDOW_MS, scopeAllows, scopeDeniedResponse, sessionScope, type SessionScope } from './scope-policy.ts'
import { ignoredWideningNote, looksLikeBrowser, peerAccessFor } from './access-profile.ts'
import { clientAddress, isDirectLocal } from './caller.ts'
import { isLoopback } from './request-guard.ts'
import { windowKeyOf } from './window-key.ts'
import { hostRoute, isHostCall, type HostVerdict, type HostVerifier } from './host-credential.ts'
import { signInHave, type SignInHave } from './sign-in-have.ts'
import { isLoginOnlyPeer, type LoginOnlyOpts, type RequestAccess } from './login-only.ts'
import { isTailnet, judgePeer, normalizeIp, refusalResponse, type PeerAccessOpts } from './peer-access.ts'
import { isEnrollCall, isWorkerPath } from '../workers/enrolled.ts'
import type { WorkerVerifier } from '../workers/index.ts'
import { asWorker } from './mail-trust.ts'
import { memberAllows, memberDeniedResponse } from './member-policy.ts'
import { personAgentsNow } from './people.ts'
import { readBotNames } from '../agents/names.ts'
import { statSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type Admitted = {
  access: RequestAccess
  /** What let it in. 'perimeter' = the network alone (sign-in is not required). */
  via: 'loopback' | 'session' | 'host' | 'perimeter' | 'login' | 'worker'
  /** Set with via 'host': the name it is listed under, and what else it may call itself. */
  host?: { name: string; aliases: string[]; /** It may read this machine's chats (`auth hosts add --chat`). */ chat?: boolean }
  /** Set with via 'worker' (except on the enrolment call): the enrolled worker calling. */
  worker?: { name: string; tokenHash: string }
  /** Sign-in is required here, so `via` is proof and not only an address. */
  signIn: boolean
  /** The profile in force (access/access-profile). */
  profile?: AccessProfile
  /** Whether the Terminal tab is on. */
  terminal?: boolean
  /** The session's scope (access/scope-policy), when admitted via 'session'. 'member' for a person's device (below). */
  scope?: SessionScope
  /** Set exactly when `scope` is 'member': the person (access/people) and the agents they may reach right now, by name. Read from the person on every request. */
  person?: { id: string; name: string; agents: string[] }
  /** When this session was made by a PIN, password, passkey or recovery-code sign-in (not an approved device): the proof that it is the owner, and how old it is. */
  proofAt?: number
  /** Which session it is (the digest of its token: never the token), so something kept for it (a push subscription) can be checked against it later. */
  sessionKey?: string
  /** How the session signed in (passkey, password, PIN, recovery code, approved device), only to say so in the page. Decides nothing. */
  sessionMethod?: string
  /** The session was made at http://localhost: its cookie reaches every localhost port, so Owner actions from it want fresh proof (commands/route-kit). */
  local?: true
  /** What this computer has to sign in with, for a refusal to tell (access/sign-in-have). Describes, never grants. */
  signInHave?: SignInHave
  /** The request is from the computer itself: direct loopback, this machine trusted (not a proxy's caller). The only place a first PIN is set with no sign-in. */
  atComputer?: true
  /**
   * The window at the computer: a localhost Owner session used from the computer itself, past the 5-minute proof but
   * inside LOCAL_WINDOW_MS of its last proof (no limit in Home). It counts as freshly proven for this request, whatever
   * the route (route-kit isOwnerSession, requireFreshProof), except the routes in scope-policy FRESH_PROOF_ALWAYS_RULES,
   * which never get it.
   */
  localWindow?: true
}
export type GateResult = { response: Response } | Admitted

export type GateDeps = {
  authDirPath: string
  peerAccess: PeerAccessOpts
  loginOnly: Pick<LoginOnlyOpts, 'cidrs'>
  verifyHost: HostVerifier
  /** Which enrolled worker a /api/worker/* call is from (token + machine); absent = none can be. */
  verifyWorker?: WorkerVerifier
  /** The seeyourai home whose `bots/` folder says which agents still exist (a person's agents are checked against it). Default: the folder above authDirPath. */
  botsHome?: string
  /** The session token a request carries, if any. */
  tokenOf: (req: Request) => string | undefined
  /** A session was used (Access page: last seen). */
  touched?: (token: string) => Promise<void> | void
  /** Refused by the network, not by sign-in. */
  logRefusal: (peer: string | null | undefined, path: string) => void
  log?: (line: string) => void
  now?: () => number
  /**
   * With sign-in off: what could let someone else arrive as 127.0.0.1 (access/loopback-risks). Any answer = no
   * caller is `atComputer` (the agent-at-this-computer routes refuse) until it is gone. Absent = none asked (tests).
   */
  loopbackRisks?: () => Promise<string[]>
}

/** How long one answer from loopbackRisks is used (it asks Tailscale twice, so not on every request). */
const RISK_TTL_MS = 60_000

/** What an unauthenticated caller from OUTSIDE the network may reach, when there is a PIN or password to give. */
const LOGIN_SURFACE = new Set(['/login', '/auth/state', '/auth/password', '/icon.svg', '/icon-small.svg', '/api/devices/request', '/api/devices/status'])
/** More, for a caller the network trusts: passkeys, and the (empty) app manifest. */
const INSIDE_SURFACE = new Set([
  ...LOGIN_SURFACE, '/auth/logout', '/auth/login/begin', '/auth/login/finish', '/auth/register/begin', '/auth/register/finish', '/manifest.webmanifest',
])
const onSurface = (set: ReadonlySet<string>, path: string, auth: AuthState) => set.has(path) || (path === '/auth/pin' && auth.pinHash !== null)

const DAY = 24 * 60 * 60 * 1000
/** Callers of the world times paths of their choosing: enough for a household, not for a scanner. */
const MAX_LINES_A_DAY = 2000

/** Once per key per day. */
function dailyLog(log: (line: string) => void, now: () => number): (key: string, line: string) => void {
  let day = 0
  const said = new Set<string>()
  return (key, line) => {
    const d = Math.floor(now() / DAY)
    if (d !== day) { day = d; said.clear() }
    if (said.has(key) || said.size > MAX_LINES_A_DAY) return
    said.add(key)
    log(said.size > MAX_LINES_A_DAY ? 'daemon: SIGN-IN: too many different callers and paths today, not logging more' : line)
  }
}

/** The caller's own text, made fit for one log line. */
const tidy = (s: string) => s.replace(/[^\x21-\x7e]/g, '?').slice(0, 120)

const isNavigation = (req: Request) =>
  req.method === 'GET' &&
  (req.headers.get('sec-fetch-mode') === 'navigate' || (req.headers.get('accept') ?? '').includes('text/html'))

/** `confirm`: the browser has a session, too old or too low for this page: the sign-in page asks again instead of passing it on. */
const toLogin = (url: URL, o: { confirm?: boolean } = {}) =>
  new Response(null, {
    status: 302,
    headers: { location: `/login?next=${encodeURIComponent(url.pathname + url.search)}${o.confirm ? '&confirm=1' : ''}`, 'cache-control': 'no-store' },
  })

/** What a session that is too old at localhost keeps at the computer itself: everything but Terminal-level and Owner. */
export const STALE_LOCAL_SCOPE: SessionScope = 'no-terminal'
const RANK: Record<SessionScope, number> = { member: -1, chat: 0, 'no-terminal': 1, full: 2, owner: 3 }
const lowerOf = (a: SessionScope, b: SessionScope): SessionScope => (RANK[a] <= RANK[b] ? a : b)

/** Signing in and confirming it is you: never refused for the session a browser already holds. The one-time link and its passkey steps only at this computer itself. */
export function isSignInRoute(path: string, directLocal: boolean, auth: AuthState): boolean {
  // Adding a passkey is not signing in: it adds a way in, which is the owner's (scope-policy, route-kit).
  if (path.startsWith('/auth/register/')) return false
  return path === '/login' || onSurface(INSIDE_SURFACE, path, auth) || (directLocal && path.startsWith('/auth/local/'))
}

/** `held`: asked again for a socket already open, which was fresh when it opened: a localhost session's age is not held against it (revocation, sign-out and expiry still are). */
export type GateOptions = { held?: boolean }

/** How long a person's current agents are kept before the bots folder is read again (it is also re-read when the folder or the person changes). */
const MEMBER_AGENTS_TTL_MS = 5_000

export function createGate(d: GateDeps): (req: Request, url: URL, peer: string | null | undefined, o?: GateOptions) => Promise<GateResult> {
  const now = d.now ?? Date.now
  const log = d.log ?? ((l: string) => process.stderr.write(l + '\n'))
  const sayDaily = dailyLog(log, now)
  let risk: { at: number; list: Promise<string[]> } | null = null
  const risksNow = (): Promise<string[]> => {
    if (!d.loopbackRisks) return Promise.resolve([])
    if (!risk || now() - risk.at >= RISK_TTL_MS || now() < risk.at) risk = { at: now(), list: d.loopbackRisks().catch(() => [] as string[]) }
    return risk.list
  }

  // The agents of a person that are still the same agents (people.personAgentsNow), kept briefly per person.
  const botsHome = d.botsHome ?? dirname(d.authDirPath)
  const memberCache = new Map<string, { at: number; names: string[] }>()
  const memberAgentsNow = (person: { id: string; updatedAt: number; agents: { id: string; name: string }[] }): string[] => {
    let mtime = 0
    try { mtime = statSync(join(botsHome, 'bots')).mtimeMs } catch { /* no bots folder: no agents */ }
    const key = `${person.id}|${person.updatedAt}|${mtime}`
    const hit = memberCache.get(key)
    if (hit && now() - hit.at >= 0 && now() - hit.at < MEMBER_AGENTS_TTL_MS) return hit.names
    const names = personAgentsNow(person, readBotNames(botsHome))
    if (memberCache.size > 200) memberCache.clear()
    memberCache.set(key, { at: now(), names })
    return names
  }

  /** Sign-in is on: what this caller proved, or the refusal. */
  const signedIn = async (req: Request, url: URL, peer: string | null | undefined, auth: AuthState, session: string | null): Promise<GateResult & { why?: string }> => {
    if (session) return { access: 'full', via: 'session', signIn: true }
    // This machine: a program is let in; in Locked, a browser here signs in like any other.
    if (isDirectLocal(req, peer) && d.peerAccess.trustLoopback !== false && !(accessProfile(auth) === 'locked' && looksLikeBrowser(req))) {
      return { access: 'full', via: 'loopback', signIn: true }
    }

    let verdict: HostVerdict = { kind: 'unknown' }
    const route = hostRoute(req.method, url)
    let grant = false
    if (route) {
      verdict = await d.verifyHost(peer, auth.hosts)
      // Mail: an enrolled worker is trusted as its own computer too (access/mail-trust).
      if (route === 'mail' && verdict.kind === 'unlisted') verdict = await asWorker(d.authDirPath, verdict)
      const called = isHostCall(req)
      grant = verdict.kind === 'listed' && (route !== 'chat' || verdict.chat)
      if (called && grant && verdict.kind === 'listed') return { access: 'host', via: 'host', host: { name: verdict.name, aliases: verdict.aliases, chat: verdict.chat }, signIn: true }
      // Discovery asks this machine about itself by its tailnet address.
      if (called && verdict.kind === 'self' && route === 'describe') return { access: 'host', via: 'host', host: { name: verdict.name, aliases: [] }, signIn: true }
    }
    // This Mac's one-time link page and its passkey steps (the route itself refuses anything but this Mac's own browser).
    if (onSurface(INSIDE_SURFACE, url.pathname, auth) || (url.pathname.startsWith('/auth/local/') && isDirectLocal(req, peer))) return { access: 'login', via: 'login', signIn: true }
    // A page loaded in the address bar always lands on the sign-in page (which says what to set up when nothing is), never on JSON.
    if (isNavigation(req)) return { response: toLogin(url), why: 'no sign-in' }
    const error = auth.damaged ? 'sign-in is required, and the sign-in file on this computer is damaged: see `seeyourai auth status` there'
      : verdict.kind === 'unlisted' ? `sign-in is required here, and this computer does not know '${verdict.name}' yet. On this computer run: seeyourai auth hosts add ${verdict.name}`
      : verdict.kind === 'listed' && !grant ? `computer '${verdict.name}' is listed here for mail, not for chat. On this computer run: seeyourai auth hosts add ${verdict.name} --chat`
      : verdict.kind === 'listed' ? 'sign-in is required here. This computer is listed, but the call does not say it comes from seeyourai: update seeyourai there'
      : route ? 'sign-in is required here. If you are another seeyourai computer, it has to be listed on this one: seeyourai auth hosts add <name>'
      : 'sign-in is required'
    return {
      response: Response.json({ error, login: '/login' }, { status: 401, headers: { 'cache-control': 'no-store' } }),
      why: verdict.kind === 'listed' ? (grant ? `computer '${verdict.name}' is listed, but this call is not from a seeyourai computer that says so (update it there)` : `computer '${verdict.name}' is listed for mail, not chat (seeyourai auth hosts add ${verdict.name} --chat)`)
        : verdict.kind === 'unlisted' ? `computer '${verdict.name}' is not listed (seeyourai auth hosts add ${verdict.name})` : route ? 'not a computer we know, and no sign-in' : 'no sign-in',
    }
  }

  return async (req, url, peer, o) => {
    const auth = await loadAuth(d.authDirPath)
    const mode = signInMode(auth)
    const profile = accessProfile(auth)
    if (auth.damaged) sayDaily('damaged', 'daemon: SIGN-IN: auth.json is damaged, so sign-in counts as required and nobody is signed in. This machine itself is let in. See: seeyourai auth status')
    const ignored = ignoredWideningNote(auth, d.peerAccess)
    if (ignored) sayDaily('ignored-widening', ignored)
    const peerAccess = peerAccessFor(auth, d.peerAccess)
    const token = d.tokenOf(req)
    const foundRec = token ? await sessionRecord(auth, token, now()) : null
    // A person's device: the level is derived from the person, on every request. A person who is gone, or no longer a member,
    // leaves no session at all (the cookie counts as an expired one).
    const person = foundRec?.person ? (Object.hasOwn(auth.people ?? {}, foundRec.personId ?? '') ? auth.people![foundRec.personId!] : undefined) : undefined
    const personOk = person?.role === 'member' ? person : undefined
    const sessionRec = foundRec?.person && !personOk ? null : foundRec
    // A person's cookie that no longer holds a member (the person is gone) is never read as "no cookie": with sign-in off or
    // watching, that would let it through as the network (perimeter) with full access. It is unauthenticated, refused.
    if (foundRec?.person && !personOk && mode !== 'on') return { response: isNavigation(req) ? toLogin(url) : refusalResponse() }
    const session = sessionRec ? token! : null
    const member = sessionRec?.person && personOk ? { id: personOk.id, name: personOk.name, agents: memberAgentsNow(personOk) } : undefined
    // A session made at localhost has a cookie every localhost port is sent: once its sign-in is over 5 minutes old it
    // may not do the Terminal-level and Owner things until the person signs in again (route-kit asks them to confirm).
    // At the computer itself it keeps everything else (No Terminal, never more than it had): the person at the machine is
    // never left with less than a program here gets. Only where this machine is trusted: with SEEYOURAI_TRUST_LOOPBACK=0 a
    // program here gets nothing, and the cookie (sent to every localhost port, so any local server can replay it) must not
    // give it more. Used from anywhere else, or forwarded by a proxy here, the same cookie is chat-level only.
    const directLocal = isDirectLocal(req, peer)
    let atComputer = directLocal && d.peerAccess.trustLoopback !== false
    // With sign-in off, `atComputer` is what lets a program here act as the agent (route-kit fromThisComputer). If
    // something here can make another device arrive as 127.0.0.1 (a raw TCP forward, userspace Tailscale), nobody is.
    if (atComputer && mode !== 'on') {
      const risks = await risksNow()
      if (risks.length) {
        atComputer = false
        sayDaily(`risk ${risks.join('|')}`, `daemon: SIGN-IN OFF: nobody counts as this computer, so the agent's own brain-change and instance-mail calls are refused: ${risks.join(' ')} Remove that, or set sign-in up (seeyourai auth pin, then seeyourai auth require on).`)
      }
    }
    // Fresh proof: the sign-in itself, or a later fingerprint (lastProofAt).
    const proofTime = sessionRec ? lastProofAt(sessionRec) : undefined
    const pastProof = !o?.held && !!sessionRec?.local && !(proofTime !== undefined && now() - proofTime >= 0 && now() - proofTime < FRESH_PROOF_MS)
    // A member's level is never lowered to nothing, raised, or relaxed by being at this computer: none of the rules below apply.
    const ownScope = member ? ('member' as const) : sessionRec ? sessionScope(sessionRec, now()) : undefined
    // The window at the computer: an Owner sign-in made in this computer's own browser counts as freshly proven for
    // LOCAL_WINDOW_MS after its last proof in Locked, and as long as it lasts in Home (where a browser here is this machine
    // anyway). It covers every route, except the few that change who gets in or skip permission checks
    // (FRESH_PROOF_ALWAYS_RULES), which keep the 5 minutes. From another computer, a phone or Tailscale there is no window.
    // It also needs the window key (access/window-key): the cookie alone goes to every localhost port, the key only to this page.
    const sinceProof = proofTime === undefined ? -1 : now() - proofTime
    const sentKey = pastProof && sessionRec?.windowDigest ? windowKeyOf(req.headers) : null
    const hasKey = sentKey !== null && timingSafeEqual(await digest(sentKey), sessionRec!.windowDigest!)
    const localWindow = pastProof && hasKey && !member && atComputer && ownScope === 'owner' && sessionRec?.kind !== 'device'
      && (profile === 'home' || (sinceProof >= 0 && sinceProof < LOCAL_WINDOW_MS)) && !isFreshAlwaysRoute(req.method, url.pathname)
    const staleLocal = pastProof && !localWindow
    const scope: SessionScope | undefined = !ownScope ? undefined : member ? 'member' : !staleLocal ? ownScope : atComputer ? lowerOf(ownScope, STALE_LOCAL_SCOPE) : 'chat'
    const sessionKey = sessionRec ? await digest(token!) : undefined
    const stamp = (r: GateResult): GateResult => ('response' in r ? r : { ...r, profile, terminal: terminalOn(auth), signInHave: signInHave(auth, isDirectLocal(req, peer)), ...(scope ? { scope } : {}), ...(member ? { person: member } : {}), ...(sessionKey ? { sessionKey } : {}), ...(sessionRec?.method ? { sessionMethod: sessionRec.method } : {}), ...(sessionRec && lastProofAt(sessionRec) !== undefined ? { proofAt: lastProofAt(sessionRec) } : {}), ...(sessionRec?.local ? { local: true as const } : {}), ...(atComputer ? { atComputer: true as const } : {}), ...(localWindow ? { localWindow: true as const } : {}) })
    const admitSession = (signIn: boolean): GateResult => {
      // Signing in, confirming it is you and the one-time link from \`seeyourai auth browser\` work whatever session the
      // browser already has: they are how a session that is too old, or too low, is replaced.
      // (A member is not let by this widening: their own list names the sign-in surface, with its methods, and nothing else of it.)
      if (!member && isSignInRoute(url.pathname, directLocal, auth)) return stamp({ access: 'full', via: 'session', signIn })
      if (member) {
        // NOTE: a member is stamped access 'full' (and scope 'member', with `person`): requireFull/hasFullAccess alone do NOT refuse
        // them. The allowlist on this line is the guard; see the warning on hasFullAccess in commands/route-kit.ts.
        if (memberAllows({ personId: member.id, agents: member.agents }, req.method, url)) return stamp({ access: 'full', via: 'session', signIn })
        // A page loaded in the address bar goes to the messenger, never to JSON or the sign-in page.
        if (isNavigation(req)) return { response: new Response(null, { status: 302, headers: { location: '/', 'cache-control': 'no-store' } }) }
        return { response: memberDeniedResponse() }
      }
      if (scope && scope !== 'owner' && !scopeAllows(scope, req.method, url.pathname)) {
        // A page loaded in the address bar is never answered with raw JSON: it goes to the sign-in page, which asks to confirm.
        if (isNavigation(req)) return { response: toLogin(url, { confirm: true }) }
        // Home: a browser at this computer is this machine, cookie or not. A sign-in too old never leaves it with less
        // than having no cookie would (Terminal, the agent browser): what is not the owner's, it gets as this machine.
        const needs = classifyRoute(req.method, url.pathname)
        if (staleLocal && atComputer && profile === 'home' && signIn && needs !== null && needs !== 'owner') {
          return { ...stamp({ access: 'full', via: 'loopback', signIn: true }), scope: undefined }
        }
        // A stale localhost session is no dead end: the page opens its sign-in sheet (Touch ID, PIN or password) and tries again.
        if (staleLocal) return { response: Response.json({ error: 'confirm it is you: this browser signed in on this computer more than 5 minutes ago. Sign in again with the PIN, password or a passkey to do this. It only counts if it is less than 5 minutes old.', reason: 'confirm-it-is-you', scope, signIn: signInHave(auth, isDirectLocal(req, peer)) }, { status: 403, headers: { 'cache-control': 'no-store' } }) }
        return { response: scopeDeniedResponse(scope, req.method, url.pathname, signInHave(auth, isDirectLocal(req, peer))) }
      }
      return stamp({ access: 'full', via: 'session', signIn })
    }

    // With sign-in off, a proxy here (Tailscale Serve or Funnel, a reverse proxy) must not make
    // its callers this machine: they are judged by the address it saw, or refused without one.
    const proxied = mode === 'off' && isLoopback(peer) && !isDirectLocal(req, peer)
    const judged = proxied ? clientAddress(req, peer) : peer

    // 1. The network. Login-only FIRST: it wins over everything judgePeer would
    // admit (loopback, tailnet, trusted CIDRs, ALLOW_ANY_PEER).
    if (isLoginOnlyPeer(judged, d.loginOnly) || !judgePeer(judged, peerAccess).trusted) {
      if (session) { await d.touched?.(session); return admitSession(mode === 'on') }
      if (auth.passwordHash !== null || auth.pinHash !== null) {
        if (onSurface(LOGIN_SURFACE, url.pathname, auth)) return stamp({ access: 'login', via: 'login', signIn: mode === 'on' })
        // A human loading a page gets sent somewhere they can act; everything
        // else (API calls, scanners, peer daemons) gets the plain refusal.
        if (isNavigation(req)) return { response: toLogin(url) }
      }
      d.logRefusal(judged, url.pathname)
      return { response: refusalResponse() }
    }

    // Worker routes: only a worker, from its own machine, and a worker token is good for nothing else.
    if (isWorkerPath(url.pathname)) {
      if (isEnrollCall(req.method, url.pathname)) return stamp({ access: 'worker', via: 'worker', signIn: mode === 'on' })
      const verdict = (await d.verifyWorker?.(req, peer)) ?? null
      const worker = verdict && !('refused' in verdict) ? verdict : null
      if (!worker) {
        sayDaily(`worker ${clientAddress(req, peer)}`, `daemon: WORKER REFUSED ${clientAddress(req, peer) ?? '<unknown>'} -> ${req.method} ${tidy(url.pathname)}: not an enrolled worker's token from its own machine`)
        // `revoked` tells the worker whether to stop for good (an unknown token) or try again later.
        // Only a call from a tailnet address can be a passing refusal; anyone else is simply not a worker.
        const passing = verdict !== null && 'refused' in verdict && isTailnet(normalizeIp(judged))
        return { response: Response.json(passing
          ? { error: 'this call could not be verified (Tailscale could not vouch for the calling machine just now, or its signature was stale): try again', revoked: false }
          : { error: 'not an enrolled worker (or it was revoked): seeyourai worker join on that computer', revoked: true }, { status: 401, headers: { 'cache-control': 'no-store' } }) }
      }
      return stamp({ access: 'worker', via: 'worker', worker: { name: worker.name, tokenHash: worker.tokenHash }, signIn: mode === 'on' })
    }

    // 2. Sign-in. Off: the network decides, but a browser that signed in anyway is a session
    // (what only the owner may do asks for one, route-kit requireOwner).
    if (mode === 'off') {
      if (session) {
        await d.touched?.(session)
        // At the computer itself a session that is too old, or below Full, never leaves the person with less than no
        // cookie at all would: they are let in as the network lets everyone here in.
        if (member || !(atComputer && (staleLocal || lowerOf(scope!, 'full') !== 'full'))) return admitSession(false)
        if (isSignInRoute(url.pathname, directLocal, auth)) return admitSession(false)
        // Still a session the browser holds (its key stays, so /api/access offers Sign out); its scope does not lower this.
        return { ...stamp({ access: 'full', via: 'perimeter', signIn: false }), scope: undefined }
      }
      return stamp({ access: 'full', via: 'perimeter', signIn: false })
    }
    const r = await signedIn(req, url, peer, auth, session)
    if (session) await d.touched?.(session)
    if (r.why) {
      const at = clientAddress(req, peer)
      const who = at === (peer ?? null) ? `${at ?? '<unknown>'}` : `${at ?? '<unknown>'} through a proxy here`
      const line = `${who} -> ${req.method} ${tidy(url.pathname)}: ${r.why}`
      sayDaily(`${mode} ${at} ${req.method} ${tidy(url.pathname)}`, mode === 'watch' ? `daemon: SIGN-IN WATCH: would refuse ${line}` : `daemon: SIGN-IN REFUSED ${line}`)
    }
    if (mode === 'watch') return session ? admitSession(false) : stamp({ access: 'full', via: 'perimeter', signIn: false })
    if ('response' in r) return { response: r.response }
    if (session) return admitSession(true)
    const { why: _, ...admitted } = r
    return stamp(admitted)
  }
}
