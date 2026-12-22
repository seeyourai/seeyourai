// The install's boards (board/manage.ts): GET /api/boards lists them (prefix, card counts, the bots on each);
// POST /api/boards {action:'new', name, prefix?} makes one, {action:'use', bot, space} says which board a bot works on
// (`default` = the shared one), {action:'agents', space, agents:[..]} restricts a board to some agents (an empty list opens it
// to every agent; this route needs a signed-in Full or Owner session, which a loopback caller does not have; the list is a coordination guard, not a lock, since a process with file access can edit config.yml). Nothing is deleted or moved. Full access only: card counts and bot names are the owner's.

import { botRefs } from '../agents/index.ts'
import { BoardError, loadBoard } from './store.ts'
import { boardDir, DEFAULT_SPACE, getBoardsRoot, isBoardFolder, SPACE_RE } from './spaces.ts'
import { join } from 'node:path'
import { listBoards, newSpace, setBoardAgents, useSpace } from './manage.ts'
import { errorText, homeOf, knownBots } from '../commands/route-kit.ts'
import { requireFull, requireFullSession, type RouteCtx } from '../access/index.ts'
import { hiddenFrom } from '../host/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export async function boardsRoutes(req: Request, url: URL, ctx: RouteCtx, o: { botsDir?: string; seeyouraiHome?: string }): Promise<Response | null> {
  const one = /^\/api\/boards\/([^/]+)\/board$/.exec(url.pathname)
  if (url.pathname !== '/api/boards' && !one) return null
  const denied = requireFull(ctx.access)
  if (denied) return denied
  if (req.method !== 'GET' && req.method !== 'POST') return no('GET or POST only', 405)
  try {
    const all = await botRefs(knownBots(o))
    const hidden = hiddenFrom(ctx, homeOf(o))
    const refs = all.filter(r => !hidden(r.name))
    if (one) {
      if (req.method !== 'GET') return no('GET only', 405)
      const space = decodeURIComponent(one[1]!)
      const root = getBoardsRoot()
      if (!root || !SPACE_RE.test(space) || (space !== DEFAULT_SPACE && !isBoardFolder(join(root, space)))) return no('no such board', 404)
      const on = refs.filter(r => boardDir(r.dir) === join(root, space))
      // A board only the Steward works on is as closed as the Steward.
      if (!on.length && all.some(r => boardDir(r.dir) === join(root, space))) return no('no such board', 404)
      // A board no bot works on is read through a path that names it (board/spaces.ts boardDir, step 1).
      const board = await loadBoard(on[0]?.dir ?? join(root, '..', space), on[0]?.name ?? space)
      return Response.json({ space, bots: on.map(r => r.name), agents: (board.agents ?? []).filter(a => !hidden(a)), board }, nostore)
    }
    if (req.method === 'GET') return Response.json(await listBoards(refs), nostore)
    const b = (await req.json().catch(() => null)) as { action?: unknown; name?: unknown; prefix?: unknown; bot?: unknown; space?: unknown; agents?: unknown } | null
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
    if (b?.action === 'new') {
      const made = await newSpace(str(b.name), str(b.prefix) || undefined)
      return Response.json({ ok: true, ...made, ...(await listBoards(refs)) }, nostore)
    }
    if (b?.action === 'use') {
      const done = await useSpace(str(b.bot), str(b.space), refs.map(r => r.name))
      return Response.json({ ok: true, ...done, ...(await listBoards(refs)) }, nostore)
    }
    if (b?.action === 'agents') {
      const denied = requireFullSession(ctx)
      if (denied) return denied
      if (!Array.isArray(b.agents) || b.agents.some(a => typeof a !== 'string')) return no('agents must be a list of agent names (empty = open to every agent)', 400)
      const done = await setBoardAgents(str(b.space), b.agents as string[], refs.map(r => r.name))
      return Response.json({ ok: true, ...done, ...(await listBoards(refs)) }, nostore)
    }
    return no('action must be new, use or agents', 400)
  } catch (err) {
    return no(errorText(err), err instanceof BoardError ? err.status : 500)
  }
}
