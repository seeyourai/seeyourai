// /api/gap-notice: the one quiet line on Home about a long gap with no tick ("This computer was off from ... to ...",
// clock/gap-notice.ts). This computer only, for a device with full access: never a member, a person's
// device or another computer asking through this one.
//
//   GET  /api/gap-notice          { notice: GapRecord | null } the newest gap with a skipped run, under 24 h old, not dismissed
//   POST /api/gap-notice/dismiss  { id }                       hide it (a newer gap shows again)

import { declaredHosts, isOwnOrigin, requireFull, type RouteCtx } from '../access/index.ts'
import { hiddenFrom } from '../host/index.ts'
import { dismissGap, gapNotice, gapWithout } from './gap-notice.ts'
import { errorText } from '../commands/route-kit.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export async function gapNoticeRoutes(req: Request, url: URL, ctx: RouteCtx, o: { seeyouraiHome: string; now?: () => number }): Promise<Response | null> {
  const p = url.pathname
  if (p !== '/api/gap-notice' && p !== '/api/gap-notice/dismiss') return null
  if (ctx.via === 'host') return no('this is answered on this computer only', 403)
  if (ctx.scope === 'member' || ctx.person) return no('not allowed from this device', 403)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  try {
    if (p === '/api/gap-notice') {
      if (req.method !== 'GET') return no('GET only', 405)
      const notice = gapNotice(o.seeyouraiHome, (o.now ?? Date.now)())
      const hidden = hiddenFrom(ctx, o.seeyouraiHome)
      return Response.json({ notice: notice && gapWithout(notice, hidden) }, nostore)
    }
    if (req.method !== 'POST') return no('POST only', 405)
    if (req.headers.get('origin') === null || !isOwnOrigin(req, ctx.peerIp, declaredHosts())) return no('not from this dashboard', 403)
    const body = (await req.json().catch(() => null)) as { id?: unknown } | null
    if (!body || typeof body.id !== 'number' || !Number.isFinite(body.id)) return no('an id is needed', 400)
    dismissGap(o.seeyouraiHome, body.id)
    return Response.json({ ok: true }, nostore)
  } catch (e) {
    return no(errorText(e), 500)
  }
}

export { gapWithout, skippedGaps } from './gap-notice.ts'
export { checkTickLiveness } from './silence.ts'
