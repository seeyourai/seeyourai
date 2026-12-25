// The route behind "Keep Tailscale connected" on this computer's page, for the program that puts the pieces together.
//
//   GET  /api/keep-tailscale            { here, setting, connected, last, isOwner }
//   POST /api/keep-tailscale { keep }   Owner only. It counts from the next look, within a minute; Off acts at once.

import { isOwnerSession, requireFull, requireOwner, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { chooseKeep, keepTailscaleStatus, type TailscaleParts, tailscaleHere } from './index.ts'
import { isKeepTailscale } from './view.ts'

export async function keepTailscaleRoute(req: Request, url: URL, ctx: RouteCtx, o: { home: string; tailscale?: TailscaleParts }): Promise<Response | null> {
  if (url.pathname !== '/api/keep-tailscale') return null
  const refused = requireFull(ctx.access) ?? (req.method === 'POST' ? requireOwner(ctx) : null)
  if (refused) return refused
  if (req.method !== 'GET' && req.method !== 'POST') return no('GET or POST only', 405)
  if (req.method === 'POST') {
    if (!tailscaleHere(o.tailscale)) return no('Tailscale is not on this computer', 409)
    const keep = ((await req.json().catch(() => null)) as { keep?: unknown } | null)?.keep
    if (!isKeepTailscale(keep)) return no('send { keep: "always", "after-restart" or "off" }', 400)
    chooseKeep(o.home, keep)
  }
  return Response.json({ ...await keepTailscaleStatus(o.home, o.tailscale), isOwner: isOwnerSession(ctx) }, nostore)
}
