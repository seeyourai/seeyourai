// Agent browser HTTP routes:
//   GET  /api/bot/<name>/browser            status (running, url, title) — Full or Owner only (requireFullDevice)
//   POST /api/bot/<name>/browser/endpoint   ensure running & return wsEndpoint — LOOPBACK ONLY
//   POST /api/bot/<name>/browser/viewport   pin the page size ({width,height,scale?}) or follow the viewer ({fit:true}) — LOOPBACK ONLY
//   POST /api/bot/<name>/browser/status     what the agent sees of the live view (viewer size, pinned size) — LOOPBACK ONLY
//   POST /api/bot/<name>/browser/stop       stop the agent's browser — OWNER OR LOOPBACK
//   GET  /api/bot/<name>/browser/sites      the sites signed in to, with cookie counts (never values) — Full or Owner only
//   POST /api/bot/<name>/browser/sites      the site names only, for the agent — LOOPBACK ONLY, never a locked-down agent
//   POST /api/bot/<name>/browser/signout    sign out of one site ({site}), checked after — Full or Owner only
//   POST /api/bot/<name>/browser/forget     Forget everything: remove the whole profile, checked after — Full or Owner only
// Sign-in mode itself runs over the owner's live view socket (browser-ws.ts), never a route an agent could call.

import { botEnvPath, botsDirOf, resolveBotRef } from '../lib/bot/bot-roster.ts'
import { isDirectLocal } from '../lib/access/caller.ts'
import type { AgentBrowserManager } from '../lib/browser/agent-browser.ts'
import { BROWSER_NOT_RUNNING, OWNER_USING_BROWSER } from '../lib/browser/controls.ts'
import { checkSiteName, LOCKED_DOWN_HAS_SIGN_INS, LOCKED_DOWN_NO_SIGN_IN } from '../lib/browser/signed-in.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { isRestrictedBot } from '../lib/bot/restricted.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { readFile } from 'node:fs/promises'
import type { BrowserHub } from './browser-ws.ts'
import { botFromPath, isFullSession, knownBots, no, nostore, requireFullDevice, type RouteCtx } from './route-kit.ts'

export interface BrowserRouteOpts {
  botsDir?: string
  seeyouraiHome?: string
  browserManager?: AgentBrowserManager
  browserHub?: BrowserHub
}

const ENDPOINT_RE = /^\/api\/bot\/[A-Za-z0-9._-]+\/browser\/endpoint$/
const VIEWPORT_RE = /^\/api\/bot\/[A-Za-z0-9._-]+\/browser\/viewport$/
const STATUS_POST_RE = /^\/api\/bot\/[A-Za-z0-9._-]+\/browser\/status$/
const STOP_RE = /^\/api\/bot\/[A-Za-z0-9._-]+\/browser\/stop$/
const STATUS_RE = /^\/api\/bot\/[A-Za-z0-9._-]+\/browser$/
const SITES_RE = /^\/api\/bot\/[A-Za-z0-9._-]+\/browser\/sites$/
const SIGNOUT_RE = /^\/api\/bot\/[A-Za-z0-9._-]+\/browser\/signout$/
const FORGET_RE = /^\/api\/bot\/[A-Za-z0-9._-]+\/browser\/forget$/

/** Is this agent launched locked down? Then it is never signed in to anything. Unreadable counts as locked down. */
export async function agentLockedDown(o: { seeyouraiHome?: string }, name: string): Promise<boolean> {
  try {
    const env = parseEnvFile(await readFile(botEnvPath(botsDirOf(o.seeyouraiHome ?? defaultHarnessHome()), name), 'utf8'))
    return isRestrictedBot(env, env.BOT_CMD ?? '')
  } catch (err) {
    // An agent with no declaration of its own (a brain folder only) is not locked down by one.
    return (err as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

export async function browserRoutes(
  req: Request,
  url: URL,
  ctx: RouteCtx,
  o: BrowserRouteOpts,
): Promise<Response | null> {
  if (!o.browserManager) return null

  if (STATUS_RE.test(url.pathname) && req.method === 'GET') {
    const notOwner = requireFullDevice(ctx)
    if (notOwner) return notOwner
    const name = botFromPath(url.pathname, 'browser')
    if (!name) return no('bad agent name', 400)
    const ref = await resolveBotRef(name, knownBots(o))
    if (!ref) return no(`unknown agent '${name}' (unknown bot)`, 404)
    const st = o.browserHub
      ? o.browserHub.status(ref.name)
      : { running: Boolean(o.browserManager.get(ref.name)), url: '', title: '', ownerControlled: o.browserManager.isOwnerControlled(ref.name), viewers: 0, viewer: null, pinned: null, viewport: 'own' as const }
    return Response.json({ bot: ref.name, ...st }, nostore)
  }

  if (ENDPOINT_RE.test(url.pathname) && req.method === 'POST') {
    if (!isDirectLocal(req, ctx.peerIp)) {
      return no('browser CDP endpoint is only available on this machine (loopback)', 403, { reason: 'loopback-only' })
    }
    const name = botFromPath(url.pathname, 'browser/endpoint')
    if (!name) return no('bad agent name', 400)
    const ref = await resolveBotRef(name, knownBots(o))
    if (!ref) return no(`unknown agent '${name}' (unknown bot)`, 404)
    if (o.browserManager.isOwnerControlled(ref.name)) {
      return no(OWNER_USING_BROWSER, 409, { reason: 'owner-controlled' })
    }
    // Locked down after the owner signed it in somewhere: those sign-ins are not its to use any more.
    if (o.browserManager.siteNames(ref.name).length && (await agentLockedDown(o, ref.name))) {
      return no(LOCKED_DOWN_HAS_SIGN_INS, 403, { reason: 'locked-down' })
    }
    try {
      const started = await o.browserManager.ensure(ref.name)
      return Response.json({ bot: ref.name, ...started }, nostore)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message === OWNER_USING_BROWSER) return no(message, 409, { reason: 'owner-controlled' })
      return no(message, 500)
    }
  }

  if (STATUS_POST_RE.test(url.pathname) && req.method === 'POST') {
    if (!isDirectLocal(req, ctx.peerIp)) return no('only this machine may read the live view state', 403, { reason: 'loopback-only' })
    const name = botFromPath(url.pathname, 'browser/status')
    if (!name) return no('bad agent name', 400)
    const ref = await resolveBotRef(name, knownBots(o))
    if (!ref) return no(`unknown agent '${name}' (unknown bot)`, 404)
    const running = Boolean(o.browserManager.get(ref.name))
    const st = o.browserHub
      ? o.browserHub.status(ref.name, { forAgent: true })
      : { running, url: '', title: '', ownerControlled: false, viewers: 0, viewer: null, pinned: null, viewport: 'own' as const }
    return Response.json({ bot: ref.name, ...st }, nostore)
  }

  if (VIEWPORT_RE.test(url.pathname) && req.method === 'POST') {
    if (!isDirectLocal(req, ctx.peerIp)) return no('only this machine may set the page size', 403, { reason: 'loopback-only' })
    const name = botFromPath(url.pathname, 'browser/viewport')
    if (!name) return no('bad agent name', 400)
    const ref = await resolveBotRef(name, knownBots(o))
    if (!ref) return no(`unknown agent '${name}' (unknown bot)`, 404)
    if (!o.browserHub) return no('the live view is not available', 503)
    const body = (await req.json().catch(() => null)) as { fit?: unknown; width?: unknown; height?: unknown; scale?: unknown } | null
    if (!body || typeof body !== 'object') return no('send {"fit":true} or {"width":390,"height":844}', 400)
    const result = body.fit === true
      ? await o.browserHub.setViewport(ref.name, null)
      : await o.browserHub.setViewport(ref.name, { width: Number(body.width), height: Number(body.height), ...(body.scale !== undefined ? { scale: Number(body.scale) } : {}) })
    if (!result.ok) return no(result.error, result.error === BROWSER_NOT_RUNNING || result.error === OWNER_USING_BROWSER ? 409 : 400)
    return Response.json({ bot: ref.name, pinned: result.pinned }, nostore)
  }

  if (SITES_RE.test(url.pathname) && req.method === 'GET') {
    const notOwner = requireFullDevice(ctx)
    if (notOwner) return notOwner
    const name = botFromPath(url.pathname, 'browser/sites')
    if (!name) return no('bad agent name', 400)
    const ref = await resolveBotRef(name, knownBots(o))
    if (!ref) return no(`unknown agent '${name}' (unknown bot)`, 404)
    const lockedDown = await agentLockedDown(o, ref.name)
    const st = await o.browserManager.sites(ref.name)
    return Response.json({ bot: ref.name, lockedDown, ...st }, nostore)
  }

  if (SITES_RE.test(url.pathname) && req.method === 'POST') {
    if (!isDirectLocal(req, ctx.peerIp)) return no('only this machine may read where the agent is signed in', 403, { reason: 'loopback-only' })
    const name = botFromPath(url.pathname, 'browser/sites')
    if (!name) return no('bad agent name', 400)
    const ref = await resolveBotRef(name, knownBots(o))
    if (!ref) return no(`unknown agent '${name}' (unknown bot)`, 404)
    if (await agentLockedDown(o, ref.name)) return no(LOCKED_DOWN_NO_SIGN_IN, 403, { reason: 'locked-down' })
    return Response.json({ bot: ref.name, sites: o.browserManager.siteNames(ref.name), signingIn: Boolean(o.browserManager.signingIn(ref.name)) }, nostore)
  }

  if ((SIGNOUT_RE.test(url.pathname) || FORGET_RE.test(url.pathname)) && req.method === 'POST') {
    const notOwner = requireFullDevice(ctx)
    if (notOwner) return notOwner
    const forget = FORGET_RE.test(url.pathname)
    const name = botFromPath(url.pathname, forget ? 'browser/forget' : 'browser/signout')
    if (!name) return no('bad agent name', 400)
    const ref = await resolveBotRef(name, knownBots(o))
    if (!ref) return no(`unknown agent '${name}' (unknown bot)`, 404)
    if (forget) {
      const done = await o.browserManager.forgetEverything(ref.name)
      if (!done.ok) return no(done.error, 409)
      return Response.json({ bot: ref.name, forgotten: true }, nostore)
    }
    const body = (await req.json().catch(() => null)) as { site?: unknown } | null
    const site = checkSiteName(body?.site)
    if (!site) return no('send {"site":"example.com"}', 400)
    try {
      const r = await o.browserManager.signOut(ref.name, site)
      return Response.json({ bot: ref.name, ...r, checked: true }, nostore)
    } catch (err) {
      return no(err instanceof Error ? err.message : String(err), 409)
    }
  }

  if (STOP_RE.test(url.pathname) && req.method === 'POST') {
    if (!isFullSession(ctx) && !isDirectLocal(req, ctx.peerIp)) {
      return no('only the owner or this machine may stop the agent browser', 403, { reason: 'owner-only' })
    }
    const name = botFromPath(url.pathname, 'browser/stop')
    if (!name) return no('bad agent name', 400)
    const ref = await resolveBotRef(name, knownBots(o))
    if (!ref) return no(`unknown agent '${name}' (unknown bot)`, 404)
    // The agent is a loopback caller too: it must not end a takeover (and win back a fresh browser).
    if (!isFullSession(ctx) && o.browserManager.isOwnerControlled(ref.name)) {
      return no(OWNER_USING_BROWSER, 409, { reason: 'owner-controlled' })
    }
    const stopped = await o.browserManager.stop(ref.name)
    return Response.json({ bot: ref.name, stopped }, nostore)
  }

  return null
}
