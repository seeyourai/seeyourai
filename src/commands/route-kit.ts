// What every web route shares: the one shape of a route function, an error answer, the bot named in a path and the
// home a route works in. What the gate knew about the caller, and the refusals, are in access (RouteCtx, requireFull...).

import { RemoteAddressError, parseRemoteBot } from '../computers/address.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { no } from '../lib/core/refusal.ts'
import type { RouteCtx } from '../access/index.ts'

/**
 * A route function: the request, its URL, what the daemon knows about it, and the
 * route's own options. It answers null when the path is not one of its own, so the
 * caller tries the next.
 */
export type Route<O> = (req: Request, url: URL, ctx: RouteCtx, o: O) => Promise<Response | null>

/** What an exception says. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * An exception as `{ error }`, with no cache header. The dashboard's older routes
 * answer this way, and their answers are kept as they are; a new route uses no().
 */
export function failed(err: unknown, status = 500): Response {
  return Response.json({ error: errorText(err) }, { status })
}

/**
 * What a bot's name may be in a dashboard path: the same characters the path patterns
 * (`/api/bot/([A-Za-z0-9._-]+)/…`) match. A new bot's name has its own, stricter rule
 * (agents/name.ts); this one only has to keep a name from leaving its folder.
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
 * The bots a route knows (agents/roster.ts): those in its folder of brains and, when it
 * was given a home, those declared there.
 */
export function knownBots(o: { botsDir?: string; seeyouraiHome?: string }): { botsDir?: string; seeyouraiHome?: string; includeDeclared: true } {
  return { botsDir: o.botsDir, seeyouraiHome: o.seeyouraiHome, includeDeclared: true }
}

