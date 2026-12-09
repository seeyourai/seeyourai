// What every web route shares: the one shape of a route function, what it is told
// about the request, and the answers routes give over and over (never cached, an
// error, a refusal to a device without full access, the bot named in a path).

import type { Admitted } from '../lib/access/gate.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import type { RequestAccess } from '../lib/access/login-only.ts'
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
  /** What this computer has to sign in with (lib/access/sign-in-have): refusals carry it so the page can offer it. */
  signInHave?: Admitted['signInHave']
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

/** Full access, or a request no gate has looked at. */
export function hasFullAccess(access: RequestAccess | undefined): boolean {
  return !access || access === 'full'
}

/** The refusal for a device without full access, or null when it has it. */
export function requireFull(access: RequestAccess | undefined): Response | null {
  return hasFullAccess(access) ? null : no('not allowed from this device', 403)
}

/** The part of a refusal that says what this computer can sign in with; nothing when the gate did not look. */
function signInPart(ctx: RouteCtx): { signIn?: { methods: string[]; setUp: { pin: boolean; password: boolean; passkeys: number }; text: string } } {
  return ctx.signInHave ? { signIn: ctx.signInHave } : {}
}

/** Why requireOwnerSession refused: `sign-in-off` is the one a page can do something about. */
export type OwnerRefusal = 'sign-in-off' | 'no-session'

/**
 * Stricter than requireFull, for what must be the owner's own hand (answering a bot's tool
 * permission prompt): a real signed-in session, on a computer where sign-in is required. NOT
 * the network alone (`perimeter`: sign-in off or only watched), this machine itself
 * (`loopback`: any local process, a bot included), another computer (`host`), the sign-in
 * pages (`login`), or a request no gate looked at. Null = allowed.
 */
/** Is this a full-access signed-in owner session (never a limited-scope device)? */
export function isOwnerSession(ctx: RouteCtx): boolean {
  return ctx.access === 'full' && ctx.via === 'session' && (!ctx.scope || ctx.scope === 'full')
}

export function ownerSessionRefusal(ctx: RouteCtx): OwnerRefusal | null {
  if (isOwnerSession(ctx) && ctx.signIn === true) return null
  return ctx.via === 'perimeter' || (ctx.via === 'session' && ctx.signIn === false) ? 'sign-in-off' : 'no-session'
}

/** The refusal for ownerSessionRefusal, or null when it is the owner's session. */
export function requireOwnerSession(ctx: RouteCtx): Response | null {
  const why = ownerSessionRefusal(ctx)
  if (!why) return null
  return why === 'sign-in-off'
    ? no('sign-in is off on this computer: turn it on to answer this here', 403, { reason: why, ...signInPart(ctx) })
    : no(`only a signed-in session may do this. ${ctx.signInHave?.text ?? ''}`.trim(), 403, { reason: why, ...signInPart(ctx) })
}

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
  return no(`only the owner can change this: sign in on this dashboard and do it there. ${ctx.signInHave?.text ?? 'Use the PIN, password or a passkey if one is set.'}`, 403, { reason: 'owner-only', ...signInPart(ctx) })
}

/** Locked asks for the owner where Home asks for full access: the power routes (a shell, launch commands, secrets). */
export function requirePower(ctx: RouteCtx): Response | null {
  return requireFull(ctx.access) ?? (ctx.profile === 'locked' ? requireOwner(ctx) : null)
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
  if (!o.decoded) try { name = decodeURIComponent(raw) } catch { return no('bad bot name encoding', 400) }
  try {
    return parseRemoteBot(name)
  } catch (err) {
    return no(err instanceof RemoteAddressError ? err.message : 'bad bot name', 400)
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
