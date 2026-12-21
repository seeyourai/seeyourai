// Web Push for the dashboard (notifications/push.ts):
//
//   GET  /api/push/key                       → { publicKey }   what a browser subscribes with
//   POST /api/push/subscribe   { subscription }               this device wants replies pushed
//   POST /api/push/unsubscribe { endpoint }                   this device no longer does
//
// The key: for a device with full access, like the chat routes it belongs with. Subscribe and
// unsubscribe: a signed-in browser (route-kit requireSignedInSession), in either profile. A
// subscription is an outside address this computer will send the bots' messages to, so a program
// on this machine (a bot) or the network alone must not be able to add one. A POST must be JSON
// (the cheap guard against a cross-site form).

import { memberDeniedResponse, requireFull, requireSignedInSession, type RouteCtx } from '../access/index.ts'
import type { PushService } from './push.ts'
import { parseSubscription } from './push.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export async function pushRoutes(req: Request, url: URL, ctx: RouteCtx, o: { push: PushService; /** The session handle of the caller, for notices that go to some devices only. */ handleOf?: (req: Request) => Promise<string | null> }): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/push/')) return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  if (url.pathname === '/api/push/key') {
    if (req.method !== 'GET') return no('GET only', 405)
    return Response.json({ publicKey: o.push.publicKey() }, nostore)
  }
  // A member with no person from the gate (used with none) has nothing to bind a subscription to: refused.
  if (ctx.scope === 'member' && !ctx.person) return memberDeniedResponse()
  const isSub = url.pathname === '/api/push/subscribe'
  if (isSub || url.pathname === '/api/push/unsubscribe') {
    if (req.method !== 'POST') return no('POST only', 405)
    const notOwner = requireSignedInSession(ctx, false, 'owner-only')
    if (notOwner) return notOwner
    if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return no('expected application/json', 415)
    const body = (await req.json().catch(() => null)) as { subscription?: unknown; endpoint?: unknown } | null
    if (isSub) {
      const sub = parseSubscription(body?.subscription)
      if (!sub) return no('expected a push subscription with an https endpoint', 400)
      if (!o.push.subscribe(sub, (await o.handleOf?.(req)) ?? null, ctx.sessionKey, ctx.scope === 'member' ? ctx.person?.id : undefined)) return no('too many devices are subscribed', 409)
      return Response.json({ ok: true }, nostore)
    }
    if (typeof body?.endpoint !== 'string' || !body.endpoint) return no('endpoint required', 400)
    return Response.json({ ok: true, removed: o.push.unsubscribe(body.endpoint, ctx.scope === 'member' ? (ctx.person?.id ?? 'none') : undefined) }, nostore)
  }
  return null
}
