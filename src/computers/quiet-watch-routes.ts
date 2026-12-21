// "Tell me if it goes quiet" (computers/quiet-watch.ts), on a computer's page under Computers.
//   GET  /api/peers/watch               which computers this one watches, and whether it can reach the owner at all
//   POST /api/peers/watch {name, on}    turn it on or off for one remembered computer
// The switch belongs to THIS computer (the one that watches), so only an owner at this computer's own dashboard reads
// or changes it: not a member, not a device below full access, and not another computer calling through.

import { isHostCall, isOwnerSession, requireFull, type RouteCtx } from '../access/index.ts'
import { QUIET_AFTER_MS, type QuietWatch } from './quiet-watch.ts'
import type { ComputerList, RemoteServices } from './index.ts'
import type { PushService } from '../notifications/index.ts'
import { ownerReach } from '../owner/index.ts'
import { failed, homeOf, type Route } from '../commands/route-kit.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export interface QuietWatchRouteOpts {
  seeyouraiHome?: string
  botsDir?: string
  remote: Pick<RemoteServices, 'computers'>
  push?: Pick<PushService, 'countHandles'>
}

/** The refusal for anyone but the owner at this computer's own dashboard, or null. */
export function quietWatchRefusal(req: Request, ctx: RouteCtx): Response | null {
  if (ctx.via === 'host' || isHostCall(req)) return no('only this computer\'s own dashboard can see or change what it watches', 403)
  if (ctx.scope === 'member' || ctx.person) return no('only the owner can see or change this', 403)
  const full = requireFull(ctx.access)
  if (full) return full
  // A signed-in device must be an Owner one; with sign-in off the install lets everyone it admits act as the owner.
  if (ctx.via === 'session' && !isOwnerSession(ctx)) return no('only an Owner device can see or change this: sign in as Owner on this dashboard', 403, { reason: 'owner-only' })
  return null
}

export const quietWatchRoutes: Route<QuietWatchRouteOpts> = async (req, url, ctx, o) => {
  if (url.pathname !== '/api/peers/watch') return null
  const refused = quietWatchRefusal(req, ctx)
  if (refused) return refused
  const computers = o.remote.computers
  try {
    if (req.method === 'GET') {
      const known = computers.remembered()
      const self = (await computers.get().catch(() => null))?.peers.find(p => p.self)?.name ?? null
      return Response.json({
        watching: known.filter(c => c.watch && !c.hidden).map(c => c.name),
        afterMin: QUIET_AFTER_MS / 60_000,
        self,
        reach: await ownerReach({ seeyouraiHome: homeOf(o), botsDir: o.botsDir, push: o.push }),
      }, nostore)
    }
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const body = (await req.json().catch(() => null)) as { name?: unknown; on?: unknown } | null
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (!name) return no('name required', 400)
    if (typeof body?.on !== 'boolean') return no('on must be true or false', 400)
    const r = await computers.setWatch(name, body.on)
    if (r === 'unknown') return no(`no computer called ${name} is remembered`, 404)
    if (r === 'hidden') return no(`${name} is hidden here, so it is not watched; unhide it first`, 409)
    console.error(`daemon: QUIET WATCH ${body.on ? 'on' : 'off'} for ${name.replace(/[^\x20-\x7e]/g, '').slice(0, 64)}, set by the owner`)
    return Response.json({ ok: true, name, on: body.on }, nostore)
  } catch (err) {
    return failed(err)
  }
}

/**
 * The daemon's once-a-minute step: when any computer is watched, the probe /api/peers makes (fresh, shared with the
 * dashboard's), then the watch judges it. When none is, no probe at all, and what was kept about them is dropped.
 */
export async function quietWatchTick(computers: Pick<ComputerList, 'remembered' | 'check'>, watch: QuietWatch): Promise<string[]> {
  if (!computers.remembered().some(c => c.watch && !c.hidden)) {
    await watch.prune(computers.remembered())
    return []
  }
  const { result, at } = await computers.check()
  const self = result.peers.find(p => p.self)
  return watch.check({
    known: computers.remembered(),
    answered: result.peers.filter(p => p.reachable).map(p => p.name),
    selfSeen: !!self?.reachable,
    self: self?.name ?? 'this computer',
  }, at)
}
