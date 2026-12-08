// The lead bot (lib/bot/lead-bot.ts) from the dashboard: the Settings tab's "Make this your lead bot" and
// "Stop". `seeyourai bot lead` (cli/bot-config.ts) uses the same functions. Full access only, like every
// other edit of a bot's setup.
//
//   POST /api/bot/<id>/lead   { lead: true }    make it the lead (replacing any other)
//                             { lead: false }   stop it being the lead (no change when it is not)
//   answers { ok, bot, lead }  lead = the lead bot's ID now, or null

import { botsDirOf } from '../lib/bot/bot-roster.ts'
import { leadBot, LeadError, setLeadBot } from '../lib/bot/lead-bot.ts'
import { botFromPath, errorText, homeOf, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

const LEAD_RE = /^\/api\/bot\/[^/]+\/lead$/

export async function botLeadRoutes(req: Request, url: URL, ctx: RouteCtx, o: { botsDir?: string; seeyouraiHome?: string }): Promise<Response | null> {
  if (!LEAD_RE.test(url.pathname)) return null
  if (req.method !== 'POST') return no('POST only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  let id: string | null
  try { id = botFromPath(url.pathname, 'lead') } catch { id = null }
  if (!id) return no('invalid bot name', 400)
  const body = (await req.json().catch(() => null)) as { lead?: unknown } | null
  if (!body || typeof body !== 'object' || typeof body.lead !== 'boolean') return no('send { lead: true } or { lead: false }', 400)
  const home = homeOf(o)
  const botsDir = o.botsDir ?? botsDirOf(home)
  try {
    if (body.lead) await setLeadBot(home, botsDir, id)
    else if (leadBot(home, botsDir) === id) await setLeadBot(home, botsDir, null)
    return Response.json({ ok: true, bot: id, lead: leadBot(home, botsDir) }, nostore)
  } catch (e) {
    return no(errorText(e), e instanceof LeadError ? e.status : 500)
  }
}
