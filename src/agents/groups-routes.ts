// Bot groups (agents/groups.ts) for the dashboard's bot list.
//
//   GET /api/bot-groups              answers { groups: [{ id, name, collapsed, bots }] } (none = [])
//   PUT /api/bot-groups  { groups }  replaces them; answers the cleaned list that was saved
//
// Reading is open to whoever can see the bot list; changing them is full access only, like every other
// change of how the dashboard is set up.

import { readBotGroups, writeBotGroups } from './groups.ts'
import { errorText, homeOf } from '../commands/route-kit.ts'
import { requireFull, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export async function botGroupsRoutes(req: Request, url: URL, ctx: RouteCtx, o: { seeyouraiHome?: string }): Promise<Response | null> {
  if (url.pathname !== '/api/bot-groups') return null
  const home = homeOf(o)
  if (req.method === 'GET') return Response.json({ groups: readBotGroups(home) }, nostore)
  if (req.method !== 'PUT') return no('GET or PUT only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  const body = (await req.json().catch(() => null)) as { groups?: unknown } | null
  if (!body || typeof body !== 'object' || !Array.isArray(body.groups)) return no('send { groups: [...] }', 400)
  try {
    return Response.json({ groups: await writeBotGroups(home, body.groups) }, nostore)
  } catch (e) {
    return no(`could not save the groups: ${errorText(e)}`, 500)
  }
}
