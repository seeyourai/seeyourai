// Agent browser HTTP routes:
//   GET  /api/bot/<name>/browser            status (running, url, title) — OWNER ONLY (requireOwner)
//   POST /api/bot/<name>/browser/endpoint   ensure running & return wsEndpoint — LOOPBACK ONLY
//   POST /api/bot/<name>/browser/stop       stop the agent's browser — OWNER OR LOOPBACK

import { resolveBotRef } from '../lib/bot/bot-roster.ts'
import { isDirectLocal } from '../lib/access/caller.ts'
import type { AgentBrowserManager } from '../lib/browser/agent-browser.ts'
import type { BrowserHub } from './browser-ws.ts'
import { botFromPath, isOwnerSession, knownBots, no, nostore, requireOwner, type RouteCtx } from './route-kit.ts'

export interface BrowserRouteOpts {
  botsDir?: string
  seeyouraiHome?: string
  browserManager?: AgentBrowserManager
  browserHub?: BrowserHub
}

const ENDPOINT_RE = /^\/api\/bot\/[A-Za-z0-9._-]+\/browser\/endpoint$/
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
    const notOwner = requireOwner(ctx)
    if (notOwner) return notOwner
    const name = botFromPath(url.pathname, 'browser')
    if (!name) return no('bad bot name', 400)
    const ref = await resolveBotRef(name, knownBots(o))
    if (!ref) return no(`unknown bot '${name}'`, 404)
    const st = o.browserHub ? o.browserHub.status(ref.name) : { running: Boolean(o.browserManager.get(ref.name)), url: '', title: '' }
    return Response.json({ bot: ref.name, ...st }, nostore)
  }

  if (ENDPOINT_RE.test(url.pathname) && req.method === 'POST') {
    if (!isDirectLocal(req, ctx.peerIp)) {
      return no('browser CDP endpoint is only available on this machine (loopback)', 403, { reason: 'loopback-only' })
    }
    const name = botFromPath(url.pathname, 'browser/endpoint')
    if (!name) return no('bad bot name', 400)
    const ref = await resolveBotRef(name, knownBots(o))
    if (!ref) return no(`unknown bot '${name}'`, 404)
    try {
      const started = await o.browserManager.ensure(ref.name)
      return Response.json({ bot: ref.name, ...started }, nostore)
    } catch (err) {
      return no(err instanceof Error ? err.message : String(err), 500)
    }
  }

  if (STOP_RE.test(url.pathname) && req.method === 'POST') {
    if (!isOwnerSession(ctx) && !isDirectLocal(req, ctx.peerIp)) {
      return no('only the owner or this machine may stop the agent browser', 403, { reason: 'owner-only' })
    }
    const name = botFromPath(url.pathname, 'browser/stop')
    if (!name) return no('bad bot name', 400)
    const ref = await resolveBotRef(name, knownBots(o))
    if (!ref) return no(`unknown bot '${name}'`, 404)
    const stopped = await o.browserManager.stop(ref.name)
    return Response.json({ bot: ref.name, stopped }, nostore)
  }

  return null
}
