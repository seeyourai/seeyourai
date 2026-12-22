// Bot groups (agents/groups.ts) for the dashboard's bot list.
//
//   GET /api/bot-groups              answers { groups: [{ id, name, collapsed, bots }] } (none = [])
//   PUT /api/bot-groups  { groups }  replaces them; answers the cleaned list that was saved
//
// Reading is open to whoever can see the bot list; changing them is full access only, like every other
// change of how the dashboard is set up.

import { type BotGroup, normalizeBotGroups, readBotGroups, writeBotGroups } from './groups.ts'
import { errorText, homeOf } from '../commands/route-kit.ts'
import { requireFull, type RouteCtx } from '../access/index.ts'
import { hiddenFrom } from '../host/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export async function botGroupsRoutes(req: Request, url: URL, ctx: RouteCtx, o: { seeyouraiHome?: string }): Promise<Response | null> {
  if (url.pathname !== '/api/bot-groups') return null
  const home = homeOf(o)
  // The Steward is not shown to a caller it never answers, and what that caller saves keeps it in the group the owner put it in.
  const hidden = hiddenFrom(ctx, home)
  const shown = (gs: BotGroup[]) => gs.map(g => ({ ...g, bots: g.bots.filter(b => !hidden(b)) }))
  if (req.method === 'GET') return Response.json({ groups: shown(readBotGroups(home)) }, nostore)
  if (req.method !== 'PUT') return no('GET or PUT only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  const body = (await req.json().catch(() => null)) as { groups?: unknown } | null
  if (!body || typeof body !== 'object' || !Array.isArray(body.groups)) return no('send { groups: [...] }', 400)
  try {
    const kept = readBotGroups(home).map(g => ({ id: g.id, bots: g.bots.filter(hidden) })).filter(g => g.bots.length)
    const next = kept.length ? normalizeBotGroups({ groups: body.groups }).map(g => ({ ...g, bots: [...g.bots, ...(kept.find(k => k.id === g.id)?.bots ?? [])] })) : body.groups
    return Response.json({ groups: shown(await writeBotGroups(home, next)) }, nostore)
  } catch (e) {
    return no(`could not save the groups: ${errorText(e)}`, 500)
  }
}
