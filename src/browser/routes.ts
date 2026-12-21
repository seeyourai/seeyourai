// Agent browser HTTP routes:
//   GET  /api/bot/<name>/browser            status (running, url, title) — Full or Owner only (requireFullDevice)
//   POST /api/bot/<name>/browser/endpoint   ensure running & return wsEndpoint — LOOPBACK ONLY
//   POST /api/bot/<name>/browser/viewport   pin the page size ({width,height,scale?}) or follow the viewer ({fit:true}) — LOOPBACK ONLY
//   POST /api/bot/<name>/browser/status     what the agent sees of the live view (viewer size, pinned size) — LOOPBACK ONLY
//   POST /api/bot/<name>/browser/stop       stop the agent's browser — OWNER OR LOOPBACK

import { resolveBotRef } from '../agents/index.ts'
import { isDirectLocal, isFullSession, requireFullDevice, type RouteCtx } from '../access/index.ts'
import type { AgentBrowserManager } from './agent-browser.ts'
import { BROWSER_NOT_RUNNING, OWNER_USING_BROWSER } from './controls.ts'
import type { BrowserHub } from './hub.ts'
import { botFromPath, knownBots } from '../commands/route-kit.ts'
import { no, nostore } from '../lib/core/refusal.ts'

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
      ? o.browserHub.status(ref.name)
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
    if (!result.ok) return no(result.error, result.error === BROWSER_NOT_RUNNING ? 409 : 400)
    return Response.json({ bot: ref.name, pinned: result.pinned }, nostore)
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
