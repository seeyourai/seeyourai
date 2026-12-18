// What every web route shares: the one shape of a route function, what it is told
// about the request, and the answers routes give over and over (never cached, an
// error, a refusal to a device without full access, the bot named in a path).

import type { Admitted } from '../lib/access/gate.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import type { RequestAccess } from '../lib/access/login-only.ts'
import { FRESH_PROOF_MS, type AlwaysAsk } from '../lib/access/scope-policy.ts'
import { parseRemoteBot, RemoteAddressError } from '../lib/channels/remote-bots.ts'

/** What the daemon knows about a request beyond the request itself. */
export interface RouteCtx {
  peerIp?: string
  /** How the daemon's gate admitted this request; absent = not gated (trusted / direct use). */
  access?: RequestAccess
  /** What let it in, the host it is when that was the reason, and whether sign-in is required (lib/access/gate). */
  via?: Admitted['via']
  host?: Admitted['host']
  worker?: Admitted['worker']
  signIn?: boolean
  /** The access profile and whether Terminal is on, as the gate read them (lib/access/access-profile). */
  profile?: Admitted['profile']
  terminal?: Admitted['terminal']
  /** The session's scope (lib/access/scope-policy), when admitted via 'session'. */
  scope?: Admitted['scope']
  /** Set exactly when `scope` is 'member': the person and the agents they may reach (lib/access/gate). From the gate, never the request. */
  person?: Admitted['person']
  /** When the session was made by a sign-in (lib/access/gate): what fresh proof is measured from. */
  proofAt?: Admitted['proofAt']
  /** Which session this is (a digest, lib/access/gate), when admitted via 'session'. */
  sessionKey?: Admitted['sessionKey']
  /** How that session signed in, to say so in the page. */
  sessionMethod?: Admitted['sessionMethod']
  /** Made at http://localhost: Owner needs fresh proof (see isOwnerSession). */
  local?: Admitted['local']
  /** What this computer has to sign in with (lib/access/sign-in-have): refusals carry it so the page can offer it. */
  signInHave?: Admitted['signInHave']
  /** From the computer itself (lib/access/gate): where a first PIN may be set with no sign-in. */
  atComputer?: Admitted['atComputer']
  /** The window at the computer (lib/access/gate): a localhost Owner session used from the computer itself, inside 12 hours of its last proof. It counts as Owner and freshly proven, except for scope-policy FRESH_PROOF_ALWAYS_RULES. */
  localWindow?: Admitted['localWindow']
}

/**
 * A route function: the request, its URL, what the daemon knows about it, and the
 * route's own options. It answers null when the path is not one of its own, so the
 * caller tries the next.
 */
export type Route<O> = (req: Request, url: URL, ctx: RouteCtx, o: O) => Promise<Response | null>

/** The header that keeps an answer out of every cache. */
export const NO_STORE = { 'cache-control': 'no-store' } as const

/** Response options for an answer that is never cached: `Response.json(body, nostore)`. */
export const nostore = { headers: NO_STORE }

/** What an exception says. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** A refusal or a failure, `{ error, ...more }`, never cached. */
export function no(error: string, status: number, more: object = {}): Response {
  return Response.json({ error, ...more }, { status, ...nostore })
}

/**
 * An exception as `{ error }`, with no cache header. The dashboard's older routes
 * answer this way, and their answers are kept as they are; a new route uses no().
 */
export function failed(err: unknown, status = 500): Response {
  return Response.json({ error: errorText(err) }, { status })
}

/**
 * Full access, or a request no gate has looked at.
 *
 * WARNING: a member (a person's device, scope 'member') is stamped access 'full' by the gate, so this and requireFull say
 * YES for them. What keeps a member out of every other route is the gate's allowlist (lib/access/member-policy), asked
 * BEFORE any route runs: a route a member may not call never runs for them. So a route that must refuse a member even if it
 * were ever allowlisted by mistake has to check `ctx.scope`/`ctx.person` too (see requireOwner). A separate 'member' access
 * value was not made because 78 callers compare against 'full'; tests/member-access.test.ts pins this behaviour.
 */
export function hasFullAccess(access: RequestAccess | undefined): boolean {
  return !access || access === 'full'
}

/** The refusal for a device without full access, or null when it has it. */
export function requireFull(access: RequestAccess | undefined): Response | null {
  return hasFullAccess(access) ? null : no('not allowed from this device', 403)
}

/** The part of a refusal that says what this computer can sign in with; nothing when the gate did not look. */
export function signInPart(ctx: RouteCtx): { signIn?: { methods: string[]; setUp: { pin: boolean; password: boolean; passkeys: number }; text: string; canSetPin?: true } } {
  const h = ctx.signInHave
  if (!h) return {}
  // At the computer itself with nothing to sign in with: the page offers "Set a PIN" instead of a terminal command.
  const nothing = !h.setUp.pin && !h.setUp.password && h.setUp.passkeys === 0
  return { signIn: { ...h, ...(ctx.atComputer && nothing ? { canSetPin: true as const } : {}) } }
}

const NEEDS_OWNER_TEXT = 'this needs Owner: this device is signed in, but not as Owner. Sign in with the PIN, password or a passkey to do it.'

/**
 * Is the caller at this computer itself (a program here, the agent), not a session? With sign-in on the gate says so
 * as `loopback`. With sign-in off it admits everyone the network lets in as `perimeter`, and marks `atComputer` only a
 * direct loopback call to a local name where this machine is trusted: never a proxy's caller (Tailscale Serve, a
 * reverse proxy), a LAN or tailnet address, or this machine with SEEYOURAI_TRUST_LOOPBACK=0. Like `loopback` it says
 * where a call came from, not which program made it: routes that must keep jobs or instances out trace the process.
 */
export function fromThisComputer(ctx: RouteCtx): boolean {
  return ctx.via === 'loopback' || (ctx.via === 'perimeter' && ctx.signIn === false && ctx.atComputer === true)
}

/** Why requireOwnerSession refused: `sign-in-off` is the one a page can do something about. */
export type OwnerRefusal = 'sign-in-off' | 'no-session' | 'needs-owner' | 'needs-full'

/**
 * Stricter than requireFull, for what must be the owner's own hand (answering a bot's tool
 * permission prompt): a real signed-in session, on a computer where sign-in is required. NOT
 * the network alone (`perimeter`: sign-in off or only watched), this machine itself
 * (`loopback`: any local process, a bot included), another computer (`host`), the sign-in
 * pages (`login`), or a request no gate looked at. Null = allowed.
 */
/**
 * Is this a signed-in session at Full or Owner? (Terminal, launch command, secrets, answering
 * an agent's permission prompts.) A request no gate looked at counts, as before.
 */
export function isFullSession(ctx: RouteCtx, now: number = Date.now(), o: { held?: boolean } = {}): boolean {
  if (ctx.scope === 'member' || ctx.person) return false
  if (!(ctx.access === 'full' && ctx.via === 'session' && (!ctx.scope || ctx.scope === 'full' || ctx.scope === 'owner'))) return false
  // A session made on localhost: its cookie goes to every localhost port, so the shell and the like want a fresh sign-in too.
  // `held`: a socket already open (fresh when it opened), asked again by the sweep: its age is not counted again.
  // `localWindow`: the owner at the computer itself, inside the window (lib/access/gate, scope-policy LOCAL_WINDOW_MS).
  return !ctx.local || o.held === true || ctx.localWindow === true || (ctx.proofAt !== undefined && now - ctx.proofAt >= 0 && now - ctx.proofAt < FRESH_PROOF_MS)
}

/** Is this a signed-in session at Owner (the owner scope)? Full no longer means owner. */
export function isOwnerSession(ctx: RouteCtx, now: number = Date.now()): boolean {
  if (ctx.scope === 'member' || ctx.person) return false
  if (!(ctx.access === 'full' && ctx.via === 'session' && (!ctx.scope || ctx.scope === 'owner'))) return false
  // A session made on localhost has a cookie every localhost port is sent: it is Owner only while its sign-in is fresh,
  // or the owner at the computer itself, inside the window (the gate says so: `localWindow`).
  return !ctx.local || ctx.localWindow === true || (ctx.proofAt !== undefined && now - ctx.proofAt >= 0 && now - ctx.proofAt < FRESH_PROOF_MS)
}

/** The refusal for a Full-only action, as ownerSessionRefusal is for Owner: sign-in must be required. */
export function fullSessionRefusal(ctx: RouteCtx): OwnerRefusal | null {
  if (isFullSession(ctx) && ctx.signIn === true) return null
  if (ctx.via === 'perimeter' || (ctx.via === 'session' && ctx.signIn === false)) return 'sign-in-off'
  // A signed-in device below Full: a session, but not a Full one.
  return ctx.via === 'session' ? 'needs-full' : 'no-session'
}

/** Any signed-in browser (a session at any level), as the scope table allows; `signInRequired` also wants sign-in to be required here. */
export function requireSignedInSession(ctx: RouteCtx, signInRequired = false, reason?: 'owner-only'): Response | null {
  if (ctx.access === 'full' && ctx.via === 'session' && (!signInRequired || ctx.signIn === true)) return null
  if (reason) return no(`only a signed-in browser can change this: sign in on this dashboard and do it there. ${ctx.signInHave?.text ?? 'Use the PIN, password or a passkey if one is set.'}`, 403, { reason, ...signInPart(ctx) })
  return ctx.via === 'perimeter' || (ctx.via === 'session' && ctx.signIn === false)
    ? no('sign-in is off on this computer: turn it on to do this here', 403, { reason: 'sign-in-off', ...signInPart(ctx) })
    : no(`only a signed-in browser may do this. ${ctx.signInHave?.text ?? ''}`.trim(), 403, { reason: 'no-session', ...signInPart(ctx) })
}

/** Answering an agent's permission prompt: a signed-in Full or Owner session, sign-in required. Null = allowed. */
export function requireFullSession(ctx: RouteCtx): Response | null {
  const why = fullSessionRefusal(ctx)
  if (!why) return null
  if (why === 'needs-full') return no('this needs Full: this device is signed in at a lower level. Sign in with the PIN, password or a passkey to do it.', 403, { reason: 'owner-only', ...signInPart(ctx) })
  return why === 'sign-in-off'
    ? no('sign-in is off on this computer: turn it on to answer this here', 403, { reason: why, ...signInPart(ctx) })
    : no(`only a signed-in session may do this. ${ctx.signInHave?.text ?? ''}`.trim(), 403, { reason: why, ...signInPart(ctx) })
}

export function ownerSessionRefusal(ctx: RouteCtx): OwnerRefusal | null {
  if (isOwnerSession(ctx) && ctx.signIn === true) return null
  if (ctx.via === 'perimeter' || (ctx.via === 'session' && ctx.signIn === false)) return 'sign-in-off'
  // A signed-in Full (or lower) device: a session, but not Owner.
  return ctx.via === 'session' ? 'needs-owner' : 'no-session'
}

/** The refusal for ownerSessionRefusal, or null when it is the owner's session. */
export function requireOwnerSession(ctx: RouteCtx): Response | null {
  const why = ownerSessionRefusal(ctx)
  if (!why) return null
  return why === 'sign-in-off'
    ? no(OWNER_SESSION_TEXT, 403, { reason: why, ...signInPart(ctx) })
    : why === 'needs-owner'
      ? no(NEEDS_OWNER_TEXT, 403, { reason: 'owner-only', ...signInPart(ctx) })
      : no(`${OWNER_SESSION_TEXT} ${ctx.signInHave?.text ?? ''}`.trim(), 403, { reason: why, ...signInPart(ctx) })
}

/** What requireOwnerSession says to a caller that is no signed-in owner, or where sign-in is not required: true for every caller of it. */
const OWNER_SESSION_TEXT = 'Only the owner, signed in with sign-in required, can do this here. Turn on Require sign-in first.'

/**
 * For what changes who gets in, in either profile (the profile, Terminal on or off, device
 * approvals, the short sign-in list): the owner's own hand, which is a browser that signed in
 * with the PIN, password or a passkey (or that the owner approved). NOT this machine itself
 * (`loopback`: any local program, a bot included), however much else it may do; not the
 * network alone (`perimeter`); not another computer; not a request no gate looked at.
 * Unlike requireOwnerSession, sign-in need not be required here: a session is proof enough.
 * The two are one rule at two strengths: every request requireOwnerSession lets through, this
 * lets through too, so the stricter one (turning permission checks off) never admits what this refuses.
 */
export function requireOwner(ctx: RouteCtx): Response | null {
  if (isOwnerSession(ctx)) return null
  if (staleLocal(ctx)) return confirmItIsYou(ctx)
  return no(`${ctx.via === 'session' ? NEEDS_OWNER_TEXT : 'only the owner can change this: sign in on this dashboard and do it there.'} ${ctx.signInHave?.text ?? 'Use the PIN, password or a passkey if one is set.'}`, 403, { reason: 'owner-only', ...signInPart(ctx) })
}

/** A signed-in session at Full or Owner (sign-in need not be required): the shell, launch command and secrets in Locked. */
export function requireFullDevice(ctx: RouteCtx, o: { held?: boolean } = {}): Response | null {
  if (isFullSession(ctx, Date.now(), o)) return null
  if (staleLocal(ctx)) return confirmItIsYou(ctx)
  return no(`only a signed-in Full or Owner device can do this: sign in on this dashboard and do it there. ${ctx.signInHave?.text ?? 'Use the PIN, password or a passkey if one is set.'}`, 403, { reason: 'owner-only', ...signInPart(ctx) })
}

/** Locked asks for a signed-in Full device where Home asks for full access: the power routes (a shell, launch commands, secrets). */
export function requirePower(ctx: RouteCtx): Response | null {
  return requireFull(ctx.access) ?? (ctx.profile === 'locked' ? requireFullDevice(ctx) : null)
}

/**
 * For secrets and the launch command in every profile, Home included: a signed-in session below
 * Full (No Terminal, Chat) asks to be confirmed, which the sign-in sheet answers. No session at all
 * (the computer itself, the network) is left to requirePower, as before. Null = allowed.
 */
export function requireFullScope(ctx: RouteCtx): Response | null {
  return ctx.via === 'session' ? requireFullDevice(ctx) : null
}

/**
 * What a bot's name may be in a dashboard path: the same characters the path patterns
 * (`/api/bot/([A-Za-z0-9._-]+)/…`) match. A new bot's name has its own, stricter rule
 * (lib/bot/bot-name.ts); this one only has to keep a name from leaving its folder.
 */
const BOT_IN_PATH_RE = /^[A-Za-z0-9._-]+$/

/**
 * The bot of `/api/bot/<name>/<action>`, decoded, or null when that is not a bot's
 * name. The caller has checked the path's start and end. A bad %-escape throws, as
 * decodeURIComponent does.
 */
export function botFromPath(pathname: string, action: string): string | null {
  const name = decodeURIComponent(pathname.slice('/api/bot/'.length, -`/${action}`.length))
  return BOT_IN_PATH_RE.test(name) ? name : null
}

/**
 * A bot on another computer named in a request (`<bot>@<host>`; in a path the `@` may come as
 * %40, a query value is `decoded` already), for the routes that read it through this one: its
 * parts; null for a bot on this computer (or none); or the 400 for a name that has an `@` but is
 * not one we would ever route.
 */
export function remoteBotIn(raw: string | null | undefined, o: { decoded?: boolean } = {}): { bot: string; host: string; address: string } | Response | null {
  if (!raw) return null
  let name = raw
  if (!o.decoded) try { name = decodeURIComponent(raw) } catch { return no('bad agent name encoding', 400) }
  try {
    return parseRemoteBot(name)
  } catch (err) {
    return no(err instanceof RemoteAddressError ? err.message : 'bad agent name', 400)
  }
}

/** The harness home a route works in: the one it was given, or the default. */
export function homeOf(o: { seeyouraiHome?: string }): string {
  return o.seeyouraiHome ?? defaultHarnessHome()
}

/**
 * The bots a route knows (lib/bot/bot-roster): those in its folder of brains and, when it
 * was given a home, those declared there.
 */
export function knownBots(o: { botsDir?: string; seeyouraiHome?: string }): { botsDir?: string; seeyouraiHome?: string; includeDeclared: true } {
  return { botsDir: o.botsDir, seeyouraiHome: o.seeyouraiHome, includeDeclared: true }
}

/** A session made at localhost whose sign-in is too old (the gate has already made it chat-level): it asks to be confirmed, and signing in again fixes it. By age only: a fresh one that is merely below Owner is a lesser device, and a new sign-in would not change that. */
const staleLocal = (ctx: RouteCtx, now: number = Date.now()): boolean =>
  ctx.local === true && ctx.via === 'session' && !(ctx.proofAt !== undefined && now - ctx.proofAt >= 0 && now - ctx.proofAt < FRESH_PROOF_MS)
export const confirmItIsYou = (ctx: RouteCtx): Response =>
  no('confirm it is you: this browser signed in on this computer more than 5 minutes ago. Sign in again with the PIN, password or a passkey to do this. It only counts if it is less than 5 minutes old.', 403, { reason: CONFIRM_REASON, ...signInPart(ctx) })

/** The `reason` of the refusal that asks an Owner device to prove it is the owner again: the page answers it with its sign-in sheet, titled "Confirm it's you". */
export const CONFIRM_REASON = 'confirm-it-is-you'

/**
 * For what must not rest on a stolen, still-open Owner browser: granting Owner, turning bypass
 * permissions on, loosening the computer profile. The session must have a fresh proof: a PIN,
 * password, passkey or fingerprint proof less than 5 minutes old (an approved device, and an older
 * sign-in, sign in again in the sheet). Check the Owner session first; this adds the age. Null = fresh.
 *
 * At the computer itself (ctx.localWindow, the gate's 12-hour window) the session counts as fresh,
 * EXCEPT for what is on scope-policy's FRESH_PROOF_ALWAYS_RULES: pass its `always` id, for a check that
 * depends on the request body (bypass). The routes that list names as a whole never get the window from the gate.
 */
export function requireFreshProof(ctx: RouteCtx, now: number, what = 'this', always?: AlwaysAsk): Response | null {
  if (ctx.localWindow === true && always === undefined) return null
  if (ctx.proofAt !== undefined && now - ctx.proofAt >= 0 && now - ctx.proofAt < FRESH_PROOF_MS) return null
  return no(`confirm it is you: sign in again with the PIN, password or a passkey to ${what}. It only counts if it is less than 5 minutes old.`, 403, { reason: CONFIRM_REASON, ...signInPart(ctx) })
}
