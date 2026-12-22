// The owner's side of fleet changes (agents/fleet-change.ts): the requests waiting for their OK, and
// their answer. Reading the list is any full-access device; answering is the owner's own hand only, a
// signed-in session on a computer where sign-in is required (route-kit requireOwnerSession): never this
// machine alone, since every bot is a local process too, so a bot can never approve its own request.
//
//   GET  /api/fleet/requests          { requests: [pending, newest first], refusal: null | 'sign-in-off' | 'no-session' }
//                                     refusal: why THIS device may not answer (the page then says to use the terminal)
//   POST /api/fleet/requests/<id>     { approve: true | false }   → { ok, request }

import { botsDirOf } from '../lib/core/declared.ts'
import { answerRequest, FleetError, listRequests, type Restarter } from './fleet-change.ts'
import { errorText, homeOf } from '../commands/route-kit.ts'
import { ownerSessionRefusal, requireFull, requireOwnerSession, type RouteCtx } from '../access/index.ts'
import { hiddenFrom } from '../host/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

const ONE_RE = /^\/api\/fleet\/requests\/(fr-[0-9a-z-]+)$/

export async function fleetRequestRoutes(
  req: Request, url: URL, ctx: RouteCtx,
  o: { botsDir?: string; seeyouraiHome?: string; restart: Restarter; now?: () => Date },
): Promise<Response | null> {
  const home = homeOf(o)
  if (url.pathname === '/api/fleet/requests') {
    if (req.method !== 'GET') return no('GET only', 405)
    const refused = requireFull(ctx.access)
    if (refused) return refused
    const hidden = hiddenFrom(ctx, home)
    const requests = listRequests(home, 'pending').map(r => ({ ...r, bots: r.bots.filter(b => !hidden(b)) })).filter(r => r.bots.length && !hidden(r.askedBy))
    return Response.json({ requests, refusal: ownerSessionRefusal(ctx) }, nostore)
  }
  const m = ONE_RE.exec(url.pathname)
  if (!m) return null
  if (req.method !== 'POST') return no('POST only', 405)
  const notOwner = requireOwnerSession(ctx)
  if (notOwner) return notOwner
  const body = (await req.json().catch(() => null)) as { approve?: unknown } | null
  if (!body || typeof body.approve !== 'boolean') return no('send { approve: true } or { approve: false }', 400)
  try {
    const request = await answerRequest(m[1]!, body.approve, { seeyouraiHome: home, botsDir: o.botsDir ?? botsDirOf(home), restart: o.restart, now: o.now })
    return Response.json({ ok: true, request }, nostore)
  } catch (e) {
    return no(errorText(e), e instanceof FleetError ? e.status : 500)
  }
}
