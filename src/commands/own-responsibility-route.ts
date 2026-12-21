// GET /api/own-responsibility → { enabled, supported, isOwner }   POST { enabled: boolean } (Owner only)
// "Agents answer for themselves in macOS warnings" (lib/bot/own-responsibility.ts): a setting of the
// whole computer. Each agent applies it at its next start; nothing is restarted here.

import { ownResponsibilitySupported, readOwnResponsibility, writeOwnResponsibility } from '../lib/bot/own-responsibility.ts'
import { isOwnerSession, requireFull, requireOwner, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export const OWN_RESPONSIBILITY_PATH = '/api/own-responsibility'

export async function ownResponsibilityRoute(req: Request, url: URL, ctx: RouteCtx, o: { seeyouraiHome: string; platform?: NodeJS.Platform }): Promise<Response | null> {
  if (url.pathname !== OWN_RESPONSIBILITY_PATH) return null
  const refused = requireFull(ctx.access) ?? (req.method === 'POST' ? requireOwner(ctx) : null)
  if (refused) return refused
  if (req.method !== 'GET' && req.method !== 'POST') return no('GET or POST only', 405)
  const supported = ownResponsibilitySupported(o.platform)
  if (req.method === 'POST') {
    if (!supported) return no('this only applies on macOS', 409)
    const body = (await req.json().catch(() => null)) as { enabled?: unknown } | null
    if (typeof body?.enabled !== 'boolean') return no('send { enabled: true or false }', 400)
    writeOwnResponsibility(o.seeyouraiHome, body.enabled)
  }
  return Response.json({ enabled: readOwnResponsibility(o.seeyouraiHome), supported, isOwner: isOwnerSession(ctx) }, nostore)
}
