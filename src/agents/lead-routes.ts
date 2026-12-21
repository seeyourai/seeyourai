// The lead bot (agents/lead.ts) from the dashboard: the Settings tab's "Make this your lead bot" and
// "Stop". `seeyourai bot lead` (cli/bot-config.ts) uses the same functions. Full access only, like every
// other edit of a bot's setup.
//
//   POST /api/bot/<id>/lead   { lead: true }    make it the lead (replacing any other; full scope does not move with it)
//                             { lead: false }   stop it being the lead (no change when it is not)
//                             { fullScope: true | false }   give the lead (this bot) full scope, or take it away
//   answers { ok, bot, lead, fullScope }  lead = the lead bot's ID now, or null; fullScope = whether it has it
//
// Full scope (agents/lead.ts, agents/fleet-change.ts) is given only by the owner's own hand: a signed-in
// session where sign-in is required (requireOwnerSession), never this machine alone, which every bot is too.
// Taking it away is any full-access device.

import { botsDirOf } from '../lib/core/declared.ts'
import { leadBot, LeadError, leadHasFullScope, setLeadBot, setLeadFullScope } from './lead.ts'
import { botFromPath, errorText, homeOf } from '../commands/route-kit.ts'
import { requireFull, requireOwnerSession, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

const LEAD_RE = /^\/api\/bot\/[^/]+\/lead$/

export async function botLeadRoutes(req: Request, url: URL, ctx: RouteCtx, o: { botsDir?: string; seeyouraiHome?: string }): Promise<Response | null> {
  if (!LEAD_RE.test(url.pathname)) return null
  if (req.method !== 'POST') return no('POST only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  let id: string | null
  try { id = botFromPath(url.pathname, 'lead') } catch { id = null }
  if (!id) return no('invalid agent name', 400)
  const body = (await req.json().catch(() => null)) as { lead?: unknown; fullScope?: unknown } | null
  const scope = body && typeof body === 'object' && typeof body.fullScope === 'boolean' && !('lead' in body)
  if (!body || typeof body !== 'object' || (!scope && typeof body.lead !== 'boolean')) return no('send { lead: true }, { lead: false } or { fullScope: true | false }', 400)
  const home = homeOf(o)
  const botsDir = o.botsDir ?? botsDirOf(home)
  try {
    if (scope) {
      if (body.fullScope) {
        const notOwner = requireOwnerSession(ctx)
        if (notOwner) return notOwner
      }
      if (leadBot(home, botsDir) !== id) return no(`${id} is not the lead agent`, 409)
      await setLeadFullScope(home, botsDir, body.fullScope === true)
    } else {
      // Who the lead is, is the owner's choice: their own signed-in hand, never an agent's (an agent could make itself the lead).
      const notOwner = requireOwnerSession(ctx)
      if (notOwner) return notOwner
      if (body.lead) await setLeadBot(home, botsDir, id)
      else if (leadBot(home, botsDir) === id) await setLeadBot(home, botsDir, null)
    }
    return Response.json({ ok: true, bot: id, lead: leadBot(home, botsDir), fullScope: leadHasFullScope(home, botsDir) }, nostore)
  } catch (e) {
    return no(errorText(e), e instanceof LeadError ? e.status : 500)
  }
}
