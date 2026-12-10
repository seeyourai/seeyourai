// Work the queue (docs/WORKERS.md): the owner starts it, anyone allowed in this dashboard may look at it or stop it.
//   GET  /api/queue[?bot=NAME]   → {run, words, open, committedUsd, plan, ready?}
//   POST /api/queue/work {bot?, slots?, window?, maxJobs?, maxHours?, maxUsd?, stopAtPlan?}   the owner's hand only
//   POST /api/queue/stop         stop taking cards; running jobs finish
// Starting is the same gate as Run now (an owner session, and the Terminal switch because jobs here are a shell). An API-key
// job is allowed in the run only when the starting session is a full owner session with sign-in required.

import { authDir } from '../lib/access/auth-store.ts'
import { botsDirOf } from '../lib/bot/bot-roster.ts'
import { leadBot } from '../lib/bot/lead-bot.ts'
import { parseQueueOptions } from '../lib/jobs/work-queue.ts'
import { terminalPermission, terminalRefusalResponse } from './terminal-access.ts'
import { homeOf, no, nostore, ownerSessionRefusal, requireFull, requireOwner, type RouteCtx } from './route-kit.ts'
import type { WorkQueue } from './work-queue.ts'

export interface QueueRouteOpts {
  botsDir?: string
  seeyouraiHome?: string
  queue?: WorkQueue
}

export async function queueRoutes(req: Request, url: URL, ctx: RouteCtx, o: QueueRouteOpts): Promise<Response | null> {
  const p = url.pathname
  if (p !== '/api/queue' && !p.startsWith('/api/queue/')) return null
  if (ctx.via === 'worker' || ctx.access === 'worker') return no('a worker may only call /api/worker/*', 403)
  if (!o.queue) return no('working the queue is not available here', 404)
  if (p === '/api/queue') {
    if (req.method !== 'GET') return no('GET only', 405)
    const bot = url.searchParams.get('bot') ?? undefined
    if (bot !== undefined && !/^[A-Za-z0-9._-]{1,64}$/.test(bot)) return no('which agent? ?bot=NAME', 400)
    return Response.json(await o.queue.status(bot), nostore)
  }
  if (p === '/api/queue/stop') {
    if (req.method !== 'POST') return no('POST only', 405)
    const full = requireFull(ctx.access)
    if (full) return full
    const run = await o.queue.stop()
    return Response.json({ ok: true, run }, nostore)
  }
  if (p === '/api/queue/work') {
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwner(ctx)
    if (owner) return owner
    // Jobs on this computer are a shell here, so the Terminal switch of the computer and of the device counts, as for Run now.
    const t = await terminalPermission(req, ctx, authDir(homeOf(o)))
    if (!t.ok) return terminalRefusalResponse(t)
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!b || typeof b !== 'object' || Array.isArray(b)) return no('expected a JSON body', 400)
    const home = homeOf(o)
    const bot = typeof b.bot === 'string' && b.bot ? b.bot : leadBot(home, o.botsDir ?? botsDirOf(home))
    if (!bot || !/^[A-Za-z0-9._-]{1,64}$/.test(bot)) return no('which agent? send {bot}, or choose a main agent first', 400)
    const parsed = parseQueueOptions(b, bot)
    if (!parsed.ok) return no(parsed.error, 400)
    const r = await o.queue.begin(parsed.options, { apiKey: ownerSessionRefusal(ctx) === null })
    return r.ok ? Response.json({ ok: true, run: r.run }, { status: 201, ...nostore }) : no(r.error, r.status)
  }
  return no('not found', 404)
}
