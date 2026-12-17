// /api/maintainer: this computer's Maintainer (docs/MAINTAINER.md).
//   GET  /api/maintainer           who it is, whether it is off, the proposals still open
//   POST /api/maintainer/propose   { thread, why, kind?: settings | delete | agent-config, set | paths | agent+set+unset+restart } → a Yes/No card in that thread
//   POST /api/maintainer/do        the same body, plus ask?: applied at once when every rule passes (a receipt card with Undo), else the Yes/No card
// The tap that applies a proposal is the chat answer route (chat-routes.ts, maintainer-proposals.ts).

import { loadGlobalConfig } from '../lib/channels/operator.ts'
import { maintainerOff } from '../lib/bot/maintainer-role.ts'
import { maintainerOf, readMaintainerRecord } from '../lib/bot/maintainer-store.ts'
import { doNow, propose, ProposalError, readProposals } from './maintainer-proposals.ts'
import { errorText, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

export interface MaintainerRouteOpts { seeyouraiHome: string; clock?: () => number; restartAgent?: (bot: string) => Promise<{ ok: boolean; error?: string }> }

export async function maintainerRoute(req: Request, url: URL, ctx: RouteCtx, o: MaintainerRouteOpts): Promise<Response | null> {
  if (url.pathname !== '/api/maintainer' && url.pathname !== '/api/maintainer/propose' && url.pathname !== '/api/maintainer/do') return null
  // This computer's own: never a person's device or another computer.
  if (ctx.via === 'host') return no('this is answered on this computer only', 403)
  if (ctx.scope === 'member' || ctx.person) return no('not allowed from this device', 403)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  const home = o.seeyouraiHome
  try {
    if (url.pathname === '/api/maintainer') {
      if (req.method !== 'GET') return no('GET only', 405)
      const now = (o.clock ?? Date.now)()
      const rec = readMaintainerRecord(home)
      return Response.json({
        maintainer: maintainerOf(home)?.name ?? null,
        off: maintainerOff(loadGlobalConfig(home)),
        made: rec?.name ?? null,
        open: readProposals(home).filter(p => p.state === 'open' && now - p.at <= 24 * 60 * 60_000).map(p => ({ id: p.id, thread: p.thread, change: p.question, why: p.why, at: new Date(p.at).toISOString() })),
      }, nostore)
    }
    if (req.method !== 'POST') return no('POST only', 405)
    const bot = maintainerOf(home)?.name
    if (!bot) return no('this computer has no Maintainer', 404)
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return no('send { thread, set, why }', 400)
    const input = { bot, thread: body.thread, why: body.why, kind: body.kind, set: body.set, paths: body.paths, agent: body.agent, unset: body.unset, restart: body.restart, ask: body.ask, env: { restartAgent: o.restartAgent } }
    const now = (o.clock ?? Date.now)()
    if (url.pathname === '/api/maintainer/do') {
      const r = await doNow(home, input, now)
      return Response.json({ ok: true, done: r.done, id: r.proposal.id, card: r.proposal.card, thread: r.proposal.thread, change: r.proposal.question, ...(r.asked ? { asked: r.asked } : {}) }, nostore)
    }
    const { proposal } = await propose(home, input, now)
    return Response.json({ ok: true, id: proposal.id, card: proposal.card, thread: proposal.thread, change: proposal.question }, nostore)
  } catch (e) {
    if (e instanceof ProposalError) return no(e.message, e.status)
    return no(errorText(e), 500)
  }
}
