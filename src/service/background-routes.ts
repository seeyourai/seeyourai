// /api/background: is the every-minute background running alive (service/background-watch.ts)?
//
//   GET  /api/background       the status the Home banner reads
//   POST /api/background/fix   repair it now: the owner's own session AND a fresh sign-in

import { requireFreshProof, requireFull, requireOwnerSession, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import type { BackgroundWatch } from './background-watch.ts'

export async function backgroundRoutes(req: Request, url: URL, ctx: RouteCtx, o: { watch?: BackgroundWatch; now?: () => number }): Promise<Response | null> {
  const p = url.pathname
  if (p !== '/api/background' && p !== '/api/background/fix') return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  if (!o.watch) return no('not available here', 404)
  if (p === '/api/background') {
    if (req.method !== 'GET') return no('GET only', 405)
    return Response.json(o.watch.status(), nostore)
  }
  if (req.method !== 'POST') return no('POST only', 405)
  const denied = requireOwnerSession(ctx) ?? requireFreshProof(ctx, (o.now ?? Date.now)(), 'start background running again')
  if (denied) return denied
  const r = await o.watch.fix()
  return Response.json({ ok: !r.error && r.running, ...r }, { ...nostore, status: r.error ? 500 : 200 })
}
