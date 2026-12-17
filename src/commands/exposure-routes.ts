// /api/exposure: what each agent on this computer can reach, and what the owner would lose if it died
// (lib/system/exposure.ts). Read only.
//   GET  /api/exposure[?agent=NAME][&names=1]   the report. Names of people only with names=1.
//   POST /api/exposure/review                    ask the Maintainer to review it (exposure-review.ts)
// Owner settings rules: this computer's own Full scope (never a person's device, another computer, or a
// signed-in device below Full). The report holds no environment value and no token.

import { collectExposure } from '../lib/system/exposure.ts'
import { declaredHosts, isOwnOrigin } from '../lib/access/request-guard.ts'
import { askMaintainerReview } from './exposure-review.ts'
import { errorText, no, nostore, requireFull, requireFullScope, type RouteCtx } from './route-kit.ts'

export interface ExposureRouteOpts { seeyouraiHome: string; userHome?: string; chromeLocalState?: string; git?: boolean; now?: () => Date }

const AGENT_RE = /^[A-Za-z0-9._-]{1,64}$/

export async function exposureRoute(req: Request, url: URL, ctx: RouteCtx, o: ExposureRouteOpts): Promise<Response | null> {
  if (url.pathname !== '/api/exposure' && url.pathname !== '/api/exposure/review') return null
  if (ctx.via === 'host') return no('this is answered on this computer only', 403)
  if (ctx.scope === 'member' || ctx.person) return no('not allowed from this device', 403)
  const refused = requireFull(ctx.access) ?? requireFullScope(ctx)
  if (refused) return refused
  try {
    if (url.pathname === '/api/exposure') {
      if (req.method !== 'GET') return no('GET only', 405)
      const agent = url.searchParams.get('agent') ?? undefined
      if (agent !== undefined && !AGENT_RE.test(agent)) return no('not an agent name', 400)
      const report = await collectExposure({
        home: o.seeyouraiHome, agent, names: url.searchParams.get('names') === '1',
        ...(o.userHome ? { userHome: o.userHome } : {}), ...(o.chromeLocalState ? { chromeLocalState: o.chromeLocalState } : {}),
        ...(o.git === false ? { git: false } : {}), ...(o.now ? { now: o.now } : {}),
      })
      return Response.json(report, nostore)
    }
    if (req.method !== 'POST') return no('POST only', 405)
    if (req.headers.get('origin') === null || !isOwnOrigin(req, ctx.peerIp, declaredHosts())) return no('not from this dashboard', 403)
    const site = req.headers.get('sec-fetch-site')
    if (site !== null && site !== 'same-origin') return no('not from this dashboard', 403)
    const asked = await askMaintainerReview(o.seeyouraiHome, 'owner', (o.now ?? (() => new Date()))().getTime())
    if (!asked) return no('this computer has no Maintainer', 404)
    return Response.json({ ok: true, maintainer: asked.maintainer }, nostore)
  } catch (e) {
    return no(errorText(e), 500)
  }
}
