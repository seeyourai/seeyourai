// GET /api/runtime/old-builds: the old builds in <home>/runtime/ that could go (count, size).
// POST /api/runtime/old-builds {confirm: true}: remove them. Owner's session only; nothing
// is ever removed without that confirmation.

import { planOldBuilds, removeOldBuilds } from './runtime-prune-run.ts'
import { sizeWords } from '../lib/system/runtime-prune.ts'
import { errorText } from './route-kit.ts'
import { requireFull, requireOwnerSession, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export async function runtimeRoute(req: Request, url: URL, ctx: RouteCtx, o: { seeyouraiHome: string; inUse?: ReadonlySet<string> }): Promise<Response | null> {
  if (url.pathname !== '/api/runtime/old-builds') return null
  try {
    if (req.method === 'POST') {
      const owner = requireOwnerSession(ctx)
      if (owner) return owner
      const b = (await req.json().catch(() => null)) as { confirm?: unknown } | null
      if (b?.confirm !== true) return no('send {confirm: true} to remove the old builds', 400)
      const r = await removeOldBuilds(o.seeyouraiHome, { inUse: o.inUse })
      return Response.json({ removed: r.removed.length, bytes: r.bytes, words: `Removed ${r.removed.length} old build${r.removed.length === 1 ? '' : 's'} (${sizeWords(r.bytes)}).` }, nostore)
    }
    if (req.method !== 'GET') return no('GET or POST only', 405)
    const refused = requireFull(ctx.access)
    if (refused) return refused
    const p = await planOldBuilds(o.seeyouraiHome, { inUse: o.inUse })
    return Response.json({ isOwner: !requireOwnerSession(ctx), total: p.builds.length, count: p.remove.length, bytes: p.removeBytes, keeping: p.keep }, nostore)
  } catch (e) {
    return no(errorText(e), 500)
  }
}
