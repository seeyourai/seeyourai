// The Settings tab's Name field: a bot's display name (./rename.ts).
//
//   POST /api/bot/<id>/display-name   { name }   '' or null = back to the ID   (full access)

import { botsDirOf } from '../lib/core/declared.ts'
import { RenameError, renameBot } from './rename.ts'
import { botFromPath, errorText, homeOf } from '../commands/route-kit.ts'
import { requireFull, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

const NAME_RE = /^\/api\/bot\/[^/]+\/display-name$/

export async function botNameRoutes(req: Request, url: URL, ctx: RouteCtx, o: { botsDir?: string; seeyouraiHome?: string }): Promise<Response | null> {
  if (!NAME_RE.test(url.pathname)) return null
  if (req.method !== 'POST') return no('POST only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  let id: string | null
  try { id = botFromPath(url.pathname, 'display-name') } catch { id = null }
  if (!id) return no('invalid agent name', 400)
  const body = (await req.json().catch(() => null)) as { name?: unknown } | null
  if (!body || typeof body !== 'object') return no('send { name }', 400)
  try {
    const displayName = await renameBot(o.botsDir ?? botsDirOf(homeOf(o)), id, body.name ?? null)
    return Response.json({ ok: true, bot: id, displayName }, nostore)
  } catch (e) {
    return no(errorText(e), e instanceof RenameError ? e.status : 500)
  }
}
