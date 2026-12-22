// Who the Steward answers (docs/STEWARD.md, "Only you talk to it"): a program or browser on this computer, and the owner's own
// signed-in devices. Never a person's device, never another computer, whatever the sign-in mode.
//
//   hostClosedTo(ctx)               the one rule: is this caller someone the Steward never answers?
//   hostDoor(req, url, ctx, home)   asked before every route and socket: the refusal when such a caller names the Steward
//   rosterFor(ctx, home)            for a route that lists every agent: leave the Steward out for such a caller
//   hiddenFrom(ctx, home)           the same for a list of anything else that names agents (jobs, copies, groups)
//   maintainerWriteGate(...)        a route that writes to it: also never a Chat-only device (its allow list restarts and updates without asking)

import { fromThisComputer, type RouteCtx } from '../access/index.ts'
import { scopeBelow } from '../access/view.ts'
import { isMaintainerBot, maintainerNames, maintainerOf } from './store.ts'
import { no } from '../lib/core/refusal.ts'

export const MAINTAINER_NEEDS_SCOPE = "a Chat-only device can read the Steward's chat but not talk to it: it can restart and update this computer, which needs a device with No Terminal access or more"
export const MAINTAINER_ONLY_OWNER = "this is a computer's Steward: only its owner talks to it, on that computer's own dashboard"

/**
 * Is this a caller the Steward never answers? Everyone but this computer itself and a signed-in device that is not a
 * person's. With sign-in off or watched the gate admits the whole trusted network as `perimeter`, and another computer
 * looks just like the owner's phone there: so the phone has to be signed in too. (No `via`: no gate looked, a direct use.)
 */
export function hostClosedTo(ctx: RouteCtx): boolean {
  if (ctx.scope === 'member' || ctx.person) return true
  return ctx.via !== undefined && ctx.via !== 'session' && !fromThisComputer(ctx)
}

/** The refusal. To a caller with no session where sign-in is off, `reason` makes the page offer to sign in. */
const onlyItsOwner = (ctx: RouteCtx): Response =>
  no(MAINTAINER_ONLY_OWNER, 403, ctx.via === 'perimeter' ? { reason: 'owner-only', ...(ctx.signInHave ? { signIn: ctx.signInHave } : {}) } : {})

/** What is the Steward's alone, whoever is named: its own routes, and the one that gives it a review to do. */
const ITS_OWN = /^\/api\/(?:maintainer(?:\/|$)|exposure\/review$)/
/** The agent a path names: its chat, its page's routes, its terminal, its screen's questions, and the live sockets of each. */
const NAMES_AGENT = /^\/(?:api\/(?:chat|bot|terminal|setup\/screen)|ws\/(?:chat|terminal|browser))\/([^/]+)/
/** A copy's terminal is named `<session>--i-<id>`; the copy of a Steward is as closed as the Steward. */
const COPY_SESSION = /--i-[a-f0-9]{8}$/

/** Does `name` mean this computer's Steward, by any name a route finds an agent by (or a copy of it)? */
function meansHost(home: string, name: string): boolean {
  const n = name.trim().replace(COPY_SESSION, '')
  return isMaintainerBot(home, n) || maintainerNames(home).some(x => x.toLowerCase() === n.toLowerCase())
}

/** Every name in a value a caller sent. A route that calls String() on `["x"]` gets `x`, so a list is each of its entries. */
function namesIn(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(namesIn)
  return v === undefined || v === null || v === '' || typeof v === 'object' ? [] : [String(v)]
}

/**
 * Asked once, before every route (commands/web-routes) and every socket (commands/daemon): the refusal when a caller the Steward
 * never answers names it, in the path, in `?bot=` or `?agent=`, or as `bot`, `agent`, `bots` or `agents` in a JSON body; else null.
 * `agentOfCopy`: whose copy an instance id is, for its terminal socket.
 */
export async function hostDoor(req: Request, url: URL, ctx: RouteCtx, home: string, agentOfCopy?: (id: string) => Promise<string | undefined>): Promise<Response | null> {
  // A worker's own routes name the agent a job is for; they reach no agent.
  if (ctx.via === 'worker' || !hostClosedTo(ctx)) return null
  const path = url.pathname
  if (ITS_OWN.test(path)) return onlyItsOwner(ctx)
  const named: unknown[] = [...url.searchParams.getAll('bot'), ...url.searchParams.getAll('agent')]
  const inPath = NAMES_AGENT.exec(path)
  if (inPath) {
    let name = inPath[1]!
    try { name = decodeURIComponent(name) } catch { /* the route refuses it */ }
    named.push(name)
    if (/^i-[a-f0-9]{8}$/.test(name)) named.push(await agentOfCopy?.(name).catch(() => undefined))
  } else if (req.method !== 'GET' && req.method !== 'HEAD' && !path.startsWith('/api/voice')) {
    // A copy of the body: the route still reads its own. (Voice takes sound, and names its agent in the query.)
    const body = await req.clone().json().catch(() => null) as Record<string, unknown> | null
    if (body && typeof body === 'object') named.push(body.bot, body.agent, body.bots, body.agents)
  }
  return namesIn(named).some(n => meansHost(home, n)) ? onlyItsOwner(ctx) : null
}

/** What to add to a roster's options (agents/roster.ts) so that a list of every agent leaves the Steward out for a caller it never answers. */
export function rosterFor(ctx: RouteCtx, home: string): { leaveOut?: string } {
  const host = hostClosedTo(ctx) ? maintainerOf(home)?.name : undefined
  return host ? { leaveOut: host } : {}
}

/** Is a name in a list the Steward's, and this a caller it never answers? For a list that is not a roster: leave out what it says yes to. */
export function hiddenFrom(ctx: RouteCtx, home: string): (name: string | undefined) => boolean {
  if (!hostClosedTo(ctx)) return () => false
  const asked = new Map<string, boolean>()
  return name => {
    if (!name) return false
    if (!asked.has(name)) asked.set(name, meansHost(home, name))
    return asked.get(name)!
  }
}

/** A refusal when `ctx` may not write to this agent as the Steward, or null (also null for any other agent). */
export function maintainerWriteGate(home: string, bot: string, ctx: RouteCtx): Response | null {
  if (!isMaintainerBot(home, bot)) return null
  if (hostClosedTo(ctx)) return onlyItsOwner(ctx)
  if (ctx.scope && scopeBelow(ctx.scope, 'no-terminal')) return no(MAINTAINER_NEEDS_SCOPE, 403)
  return null
}
