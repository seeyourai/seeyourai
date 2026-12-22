// /api/maintainer: this computer's Steward (docs/STEWARD.md).
//   GET  /api/maintainer           who it is, whether it is off, the proposals still open
//   POST /api/maintainer/propose   { thread, why, kind?: settings | delete | agent-config, set | paths | agent+set+unset+restart } → a Yes/No card in that thread
//   POST /api/maintainer/switch   { on: boolean }: the Steward's on/off switch in Settings; the owner's own signed-in session, a fresh sign-in
//   POST /api/maintainer/hello     the welcome's "Say hello to your Steward": settles the default brain folder when none is chosen, and makes the Steward → { maintainer, why? }
//   GET  /api/maintainer/primary  may this worker's primary talk to the Steward here, and which primary (owner-link.ts)
//   POST /api/maintainer/primary  { on: boolean }: off from any device that may change Settings; on needs the owner's fresh sign-in
//   POST /api/maintainer/do        the same body, plus ask?: applied at once when every rule passes (a receipt card with Undo), else the Yes/No card
// The tap that applies a proposal is the chat answer route (chat-routes.ts, maintainer-proposals.ts).

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { loadGlobalConfig } from '../lib/core/global-config.ts'
import { maintainerOff } from './role.ts'
import { maintainerOf, readMaintainerRecord } from './store.ts'
import { ensureMaintainer, hostSwitchState, setHostSwitch, type EnsureDeps } from './make.ts'
import { doNow, propose, ProposalError, readProposals } from './proposals.ts'
import { fromPrimaryOn, ownerLinkNote, setFromPrimary } from './owner-link.ts'
import { errorText } from '../commands/route-kit.ts'
import { isOwnerSession, requireFreshProof, requireFull, requireOwnerSession, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export interface MaintainerRouteOpts { seeyouraiHome: string; clock?: () => number; /** What making the Steward needs besides the home: where the framework is, how a made one is started. Absent: the switch is read-only here. */ ensure?: () => Omit<EnsureDeps, 'seeyouraiHome'>; restartAgent?: (bot: string) => Promise<{ ok: boolean; error?: string }> }

export async function maintainerRoute(req: Request, url: URL, ctx: RouteCtx, o: MaintainerRouteOpts): Promise<Response | null> {
  if (url.pathname !== '/api/maintainer' && url.pathname !== '/api/maintainer/propose' && url.pathname !== '/api/maintainer/do' && url.pathname !== '/api/maintainer/switch' && url.pathname !== '/api/maintainer/hello' && url.pathname !== '/api/maintainer/primary') return null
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
        // The switch in Settings: on, off, or removed here (turning it on brings it back). Only the owner's session may change it.
        state: hostSwitchState(home),
        isOwner: isOwnerSession(ctx),
        made: rec?.name ?? null,
        open: readProposals(home).filter(p => p.state === 'open' && now - p.at <= 24 * 60 * 60_000).map(p => ({ id: p.id, thread: p.thread, change: p.question, why: p.why, at: new Date(p.at).toISOString() })),
      }, nostore)
    }
    if (url.pathname === '/api/maintainer/primary') {
      const now = () => { const n = ownerLinkNote(home); return { joined: existsSync(join(home, 'worker', 'primary.json')), primary: n?.primary ?? null, trusted: n?.trusted ?? false, on: fromPrimaryOn(home), isOwner: isOwnerSession(ctx) } }
      if (req.method === 'GET') return Response.json(now(), nostore)
      if (req.method !== 'POST') return no('POST only', 405)
      const on = ((await req.json().catch(() => null)) as { on?: unknown } | null)?.on
      if (typeof on !== 'boolean') return no('send { on: true or false }', 400)
      // Closing the door is anyone's who may change Settings; opening it is the owner's own hand, as the Steward's switch is.
      const notOwner = on ? requireOwnerSession(ctx) ?? requireFreshProof(ctx, (o.clock ?? Date.now)(), "let your primary talk to this computer's Steward") : null
      if (notOwner) return notOwner
      await setFromPrimary(home, on)
      return Response.json({ ok: true, ...now() }, nostore)
    }
    if (req.method !== 'POST') return no('POST only', 405)
    if (url.pathname === '/api/maintainer/switch') {
      // The owner's own hand, as turning checks off is: not an agent, a job, a member, another computer or a program here.
      const notOwner = requireOwnerSession(ctx) ?? requireFreshProof(ctx, (o.clock ?? Date.now)(), "turn the Steward on or off")
      if (notOwner) return notOwner
      const on = ((await req.json().catch(() => null)) as { on?: unknown } | null)?.on
      if (typeof on !== 'boolean') return no('send { on: true or false }', 400)
      if (!o.ensure) return no('this dashboard cannot make the Steward', 501)
      // A refusal (busy, in its own session, managed elsewhere) is a 409 with its reason; the setting is put back.
      const r = await setHostSwitch(on, { seeyouraiHome: home, ...o.ensure() }).catch(e => e instanceof Error ? e : new Error(String(e)))
      if (r instanceof Error) return no(r.message, 409)
      // Turning it on and not making one is fine (no agent yet, or one is being made). On but not started is said too.
      return Response.json({ ok: true, state: hostSwitchState(home), lines: r.lines, ...(r.notStarted ? { notStarted: r.notStarted } : {}), maintainer: maintainerOf(home)?.name ?? null }, nostore)
    }
    if (url.pathname === '/api/maintainer/hello') {
      if (!o.ensure) return no('this dashboard cannot make the Steward', 501)
      const making = ensureMaintainer({ seeyouraiHome: home, ...o.ensure(), settleBrain: true })
      // Starting it can take longer than the page's connection lives; the page asks again.
      const r = await Promise.race([making, new Promise<null>(done => setTimeout(() => done(null), 7000))])
      if (!r) making.catch(e => process.stderr.write(`steward: not made: ${errorText(e)}\n`))
      const name = maintainerOf(home)?.name ?? null
      return Response.json({ ok: true, maintainer: name, ...(name ? {} : { why: r && !r.made ? r.why : 'busy' }) }, nostore)
    }
    const bot = maintainerOf(home)?.name
    if (!bot) return no('this computer has no Steward', 404)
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
