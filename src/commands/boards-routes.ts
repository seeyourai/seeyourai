// The install's boards (lib/bot/board-manage.ts): GET /api/boards lists them (prefix, card counts, the bots on each);
// POST /api/boards {action:'new', name, prefix?} makes one, {action:'use', bot, space} says which board a bot works on
// (`default` = the shared one). Nothing is deleted or moved. Full access only: card counts and bot names are the owner's.

import { botRefs } from '../lib/bot/bot-roster.ts'
import { BoardError } from '../lib/bot/board.ts'
import { listBoards, newSpace, useSpace } from '../lib/bot/board-manage.ts'
import { errorText, knownBots, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

export async function boardsRoutes(req: Request, url: URL, ctx: RouteCtx, o: { botsDir?: string; seeyouraiHome?: string }): Promise<Response | null> {
  if (url.pathname !== '/api/boards') return null
  const denied = requireFull(ctx.access)
  if (denied) return denied
  if (req.method !== 'GET' && req.method !== 'POST') return no('GET or POST only', 405)
  try {
    const refs = await botRefs(knownBots(o))
    if (req.method === 'GET') return Response.json(await listBoards(refs), nostore)
    const b = (await req.json().catch(() => null)) as { action?: unknown; name?: unknown; prefix?: unknown; bot?: unknown; space?: unknown } | null
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
    if (b?.action === 'new') {
      const made = await newSpace(str(b.name), str(b.prefix) || undefined)
      return Response.json({ ok: true, ...made, ...(await listBoards(refs)) }, nostore)
    }
    if (b?.action === 'use') {
      const done = await useSpace(str(b.bot), str(b.space), refs.map(r => r.name))
      return Response.json({ ok: true, ...done, ...(await listBoards(refs)) }, nostore)
    }
    return no('action must be new or use', 400)
  } catch (err) {
    return no(errorText(err), err instanceof BoardError ? err.status : 500)
  }
}
