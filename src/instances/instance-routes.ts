// Instances (instances/instances.ts) on the dashboard:
//   GET  /api/instances[?agent=NAME&all=1]   the running instances (what the agent's page lists)
//   GET  /api/instances?agent=NAME&recent=1   up to ten ended instances, newest end first
//   POST /api/instances {agent, task, on?, tier?}  start one: on a worker (`seeyourai instance start --on`), or on this computer when `on` is left out (the dashboard's Start a copy, with an optional tier): the owner's signed-in session only (an agent: its own copy, on a worker)
//   GET  /api/instances/<id>/terminal        a running local clone's pane as text, read only: the owner's signed-in session only
//   POST /api/instances/<id>/interrupt       stop its current turn now (Esc), only while it works: the owner's signed-in session only
//   POST /api/instances/<id>/end             stop one: the owner's signed-in session only
//   POST /api/instances/<id>/continue       an ENDED clone's Continue: a new clone on the same computer seeded with its chat, card, kind and repo (not its session, which is gone): who may start a clone
//   POST /api/instances/<id>/rename {title}  a running clone's new display title (one line, at most 80 characters; id, session and card stay): the owner, or the agent it is a copy of
//   POST /api/instances/<id>/restart         end a clone and start a new one with its task and card, forked from its session: the owner's signed-in session only
// The list is read-only for any admitted caller of the dashboard; ending is a shell-level action
// (it stops a process), so it is the owner's hand and no one else's.

import type { InstanceService } from './instance-types.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { interruptClone } from '../session/control.ts'
import { chatOf, type LastChat } from '../chat/index.ts'
import { fromThisComputer, isOwnerSession, ownerSessionRefusal, requireFreshProof, requireOwnerSession, type RouteCtx } from '../access/index.ts'
import { hiddenFrom } from '../host/index.ts'
import { OWNER_READER, readMarksOf } from '../notifications/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { answerHoldsSecret, INSTANCE_ID_RE, SECRET_NOT_SENT } from '../workers/index.ts'
import { callerIsInstance, callerIsJob } from '../workers/job-caller.ts'
import { cloneTitle } from '../workers/view.ts'
import type { CloneActivity } from './clone-activity.ts'
import { aboutOf, aboutOfJob } from '../harness/which.ts'

export interface InstanceRouteOpts {
  instances?: InstanceService
  log?: (line: string) => void
  /** This computer's seeyourai home, to trace a caller to a job or a copy. */
  home?: string
  /** Is this request made from inside a job or a copy of an agent? Tests pass a fake. */
  fromInside?: (req: Request) => Promise<boolean>
  /** A clone's newest chat line (chat/store.ts lastChat). Tests pass a fake. */
  lastChat?: (home: string, agent: string, thread: string) => LastChat | null
  /** How long one clone's liveness may take (CLONE_ACTIVITY_BUDGET_MS). Tests pass a short one. */
  activityBudgetMs?: number
}

const AGENT = /^[A-Za-z0-9._-]{1,64}$/

/**
 * An agent's own hand: `bot` names the agent (self-declared, like `job answer` and brain changes: it stops the wrong agent
 * acting, it is no boundary against a hostile program on this computer), the call is from this computer, and it is not made
 * from inside a job or a copy (a copy never starts or steers copies). It may act on ITS OWN copies only.
 */
async function ownAgent(req: Request, ctx: RouteCtx, agent: string, b: Record<string, unknown> | null, o: InstanceRouteOpts): Promise<boolean> {
  const named = typeof b?.bot === 'string' ? b.bot.trim() : ''
  if (!named || !AGENT.test(named) || named !== agent || !fromThisComputer(ctx)) return false
  const inside = await (o.fromInside ?? (async r => (await callerIsInstance(r, o.home)) || (await callerIsJob(r, o.home))))(req)
  return !inside
}

/** A running clone's newest chat line (no words: its time, who spoke and how many replies end it), for the owner only: the dashboard's unread marks. */
function cloneLastChat(i: { agent: string; thread: string; state: string; remote?: unknown }, ctx: RouteCtx, o: InstanceRouteOpts): { lastChat?: { direction: 'in' | 'out'; ts: string; replies: number; id?: string }; read?: { id: string; ts: string } } {
  if (!o.home || i.state !== 'running' || i.remote || !isOwnerSession(ctx)) return {}
  // One clone's thread that cannot be read leaves out its unread mark, never the list.
  let last: LastChat | null = null
  try { last = o.lastChat ? o.lastChat(o.home, i.agent, i.thread) : chatOf(o.home, i.agent).last(i.thread) } catch { return {} }
  // How far the owner has read it, on any device (notifications/read-marks.ts).
  const read = readMarksOf(o.home).of(OWNER_READER, i.agent, i.thread)
  return { ...(last ? { lastChat: { direction: last.direction, ts: last.ts, replies: last.replies, ...(last.id ? { id: last.id } : {}) } } : {}), ...(read ? { read: { id: read.id, ts: read.ts } } : {}) }
}

/** How long one clone's liveness may take before the list is sent without it: a slow clone (a stuck tmux, a worker's events) never holds up the others. */
export const CLONE_ACTIVITY_BUDGET_MS = 2_000

/** A clone's liveness, or none when it fails or takes longer than `ms`. */
async function activityWithin(read: () => Promise<CloneActivity>, ms: number): Promise<CloneActivity> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<CloneActivity>(r => { timer = setTimeout(() => r({}), ms) })
  try {
    return await Promise.race([Promise.resolve().then(read).catch(() => ({})), late])
  } finally { clearTimeout(timer) }
}

/** Only the liveness fields leave the server, whatever the service returns. */
function cloneLiveFields(a: CloneActivity): CloneActivity {
  return {
    ...(typeof a.working === 'boolean' ? { working: a.working } : {}),
    ...(typeof a.waiting === 'string' && a.waiting ? { waiting: a.waiting } : {}),
    ...(a.waitingForAnswer === true ? { waitingForAnswer: true } : {}),
    ...(a.undelivered && Number.isFinite(a.undelivered.since) ? { undelivered: { since: a.undelivered.since } } : {}),
    ...(typeof a.lastActivityAt === 'number' && Number.isFinite(a.lastActivityAt) ? { lastActivityAt: a.lastActivityAt } : {}),
    ...(a.planLimit ? { planLimit: typeof a.planLimit.resetsAt === 'number' && Number.isFinite(a.planLimit.resetsAt) ? { resetsAt: a.planLimit.resetsAt } : {} } : {}),
  }
}

export async function instanceRoutes(req: Request, url: URL, ctx: RouteCtx, o: InstanceRouteOpts): Promise<Response | null> {
  const p = url.pathname
  if (p !== '/api/instances' && !p.startsWith('/api/instances/')) return null
  if (!o.instances) return no('instances are not available here', 404)
  if (p === '/api/instances' && req.method === 'POST') {
    // Starting a copy on another computer runs a shell there as the owner's agent: the owner's hand, or the agent's own for ITS OWN copy
    // (never another agent's, and never from inside a job or a copy).
    const b = await req.json().catch(() => null) as Record<string, unknown> | null
    const str = (k: string) => (typeof b?.[k] === 'string' ? (b[k] as string).trim() : '')
    if (ownerSessionRefusal(ctx) !== null && !(await ownAgent(req, ctx, str('agent'), b, o))) {
      return no('an instance on another computer is the owner\'s to start, or the agent\'s own for a copy of itself (name yourself with bot)', 403)
    }
    const isOwner = ownerSessionRefusal(ctx) === null
    // A clone on codex or grok, or on the Agent SDK runner, runs without a sandbox or approvals: that is the bypass case, so
    // the owner's sign-in must be under 5 minutes old even inside the window at the computer. Anything else (a tier, repo, ref, kind, `on`) stays inside it.
    if (isOwner) {
      // The tool that will really run: the one named, the tier's route, or the agent's own. One we cannot tell asks, as does a runner that is not Claude Code.
      const named = str('tool')
      let resolved: string | null = named || null
      if (!named) resolved = o.instances.toolFor ? await o.instances.toolFor({ agent: str('agent'), ...(str('tier') ? { tier: str('tier') } : {}) }).catch(() => null) : (str('tier') ? null : 'claude')
      // A program whose own launch flags set what it may do skips Claude Code's permission checks (harness/adapter.ts ownPermissions).
      const notClaude = !resolved || (aboutOfJob(resolved) ?? aboutOf(resolved))?.ownPermissions !== null
      if (notClaude || (str('runner') && str('runner') !== 'claude-code')) {
        const fresh = requireFreshProof(ctx, Date.now(), 'start a copy that skips permission checks', 'bypass')
        if (fresh) return fresh
      }
    }
    // The owner may leave `on` out to start the copy on this computer (the dashboard's Start a copy), and may name a tier for it.
    // An agent's own start always names a worker: its copy here is started with the CLI.
    const ctxBody = b?.context && typeof b.context === 'object' && !Array.isArray(b.context) ? b.context as Record<string, unknown> : null
    const num = (k: string) => (typeof ctxBody?.[k] === 'number' && Number.isInteger(ctxBody[k]) && (ctxBody[k] as number) > 0 ? ctxBody[k] as number : undefined)
    const context = typeof ctxBody?.from === 'string' ? { from: ctxBody.from, ...(num('messages') ? { messages: num('messages')! } : {}), ...(num('minutes') ? { minutes: num('minutes')! } : {}) } : undefined
    if (!str('agent') || (!str('task') && !context) || (!str('on') && !isOwner)) return no('send {agent, task, on}: an instance on this computer is started with the CLI there', 400)
    if (str('tier') && !isOwner) return no('a tier is the owner\'s to choose', 403)
    // A clone on the Agent SDK is billed to an API key: only the owner starts one (docs/WORKERS.md), never an agent for itself.
    if (str('runner') && str('runner') !== 'claude-code' && !isOwner) return no('a clone billed to an API key (Agent SDK) is the owner\'s to start', 403, { reason: 'owner-only' })
    const r = await o.instances.start({ agent: str('agent'), task: str('task'), ...(context ? { context } : {}), ...(str('title') ? { title: str('title') } : {}), ...(str('on') ? { on: str('on') } : {}), ...(str('state') ? { state: str('state') } : {}), ...(str('repo') ? { repo: str('repo') } : {}), ...(str('ref') ? { ref: str('ref') } : {}), ...(str('tier') ? { tier: str('tier') } : {}), ...(str('tool') ? { tool: str('tool') } : {}), ...(str('runner') ? { runner: str('runner') } : {}), ...(str('kind') ? { kind: str('kind') } : {}), ...(isOwner ? { typed: true } : { outside: 'agent' }) })
    if (!r.ok) return no(r.error, r.error === SECRET_NOT_SENT ? 422 : 409)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: INSTANCE ${r.instance.id} of ${r.instance.agent} started ${str('on') ? `on ${str('on')}` : 'on this computer'} by ${ownerSessionRefusal(ctx) === null ? 'the owner' : `the agent ${r.instance.agent}`} from ${ctx.peerIp ?? 'this computer'}`)
    return Response.json({ ok: true, instance: r.instance }, { status: 201, ...nostore })
  }
  if (p === '/api/instances') {
    if (req.method !== 'GET') return no('GET only', 405)
    const agent = url.searchParams.get('agent') ?? undefined
    const hidden = hiddenFrom(ctx, o.home ?? defaultHarnessHome())
    const list = (await o.instances.list({ ...(agent ? { agent } : {}), all: url.searchParams.get('all') === '1', recent: url.searchParams.get('recent') === '1' })).filter(i => !hidden(i.agent))
    // Liveness (working, waiting, last activity) is the owner's, for running clones only; the service caches it for a few seconds.
    const owner = isOwnerSession(ctx)
    // Each clone is read on its own: one that fails or is slow loses its liveness, and the others are still listed.
    const budget = o.activityBudgetMs ?? CLONE_ACTIVITY_BUDGET_MS
    const live = await Promise.all(list.map(i => (owner && i.state === 'running' ? activityWithin(() => o.instances!.activity(i), budget) : Promise.resolve({} as CloneActivity))))
    let version: string | undefined
    try { version = o.instances.version() } catch { version = undefined }
    return Response.json({ isOwner: owner, now: Date.now(), ...(version ? { version } : {}), instances: list.flatMap((i, n) => { try { return [{ ...cloneLastChat(i, ctx, o), ...cloneLiveFields(live[n]!), id: i.id, agent: i.agent, task: i.task, title: cloneTitle(i), state: i.state, created: i.created, ...(i.startedOn ? { startedOn: i.startedOn } : {}), ...(i.restartedAs ? { restartedAs: i.restartedAs } : {}), ...(i.continuedAs ? { continuedAs: i.continuedAs } : {}), ...(i.continuedFrom ? { continuedFrom: i.continuedFrom } : {}), ...(i.ended !== undefined ? { ended: i.ended } : {}), ...(i.endReason ? { endReason: i.endReason } : {}), address: i.address, thread: i.thread, ...(i.card ? { card: i.card.id } : {}), ...(i.remote ? { on: i.remote.worker } : {}), ...((i.job || i.remote?.job) ? { job: i.job || i.remote!.job } : {}) }] } catch { return [] } }) }, nostore)
  }
  const term = /^\/api\/instances\/([^/]+)\/terminal$/.exec(p)
  if (term) {
    // A pane shows everything the clone does and sees: the owner's only. Reading never sends a key.
    if (req.method !== 'GET') return no('GET only', 405)
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    const id = decodeURIComponent(term[1]!)
    if (!INSTANCE_ID_RE.test(id)) return no('no such instance', 404)
    const r = await o.instances.pane(id)
    if (!r.ok) {
      const inst = r.status === 409 ? await o.instances.get(id) : null
      return no(r.error, r.status, inst?.remote ? { reason: 'remote', computer: inst.remote.worker } : {})
    }
    return Response.json({ id, text: r.text, ...(r.kind ? { kind: r.kind, state: r.state } : {}) }, nostore)
  }
  const stop = /^\/api\/instances\/([^/]+)\/interrupt$/.exec(p)
  if (stop) {
    // Esc in the clone's pane, only while it works: the owner's signed-in session only.
    if (req.method !== 'POST') return no('POST only', 405)
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    const id = decodeURIComponent(stop[1]!)
    if (!INSTANCE_ID_RE.test(id)) return no('no such instance', 404)
    const r = await interruptClone(o.home ?? defaultHarnessHome(), o.instances, id)
    if ('status' in r) return no(r.detail, r.status)
    return Response.json({ ok: r.ok, state: r.state, detail: r.detail }, nostore)
  }
  const m = /^\/api\/instances\/([^/]+)\/(end|say|restart|continue|wake|rename)$/.exec(p)
  if (!m) return no('not found', 404)
  if (req.method !== 'POST') return no('POST only', 405)
  const id = decodeURIComponent(m[1]!)
  if (!INSTANCE_ID_RE.test(id)) return no('no such instance', 404)
  const b = await req.json().catch(() => null) as Record<string, unknown> | null
  const inst = await o.instances.get(id)
  const owner = ownerSessionRefusal(ctx) === null
  // The owner, or the agent this is a copy of: nobody else steers or ends it.
  if (!owner && !(inst && (await ownAgent(req, ctx, inst.agent, b, o)))) {
    if (!inst) return no('no such instance', 404)
    return no(`only ${inst.agent} (the agent it is a copy of) or the owner may steer or end instance ${id}`, 403)
  }
  const log = o.log ?? ((l: string) => console.error(l))
  if (m[2] === 'restart') {
    // A restart ends a process and starts another: the owner's hand only, not the agent's.
    if (!owner) return no('only the owner may restart a clone', 403)
    const r = await o.instances.restart(id, { by: 'the owner' })
    if (!r.ok) return no(r.error, r.status)
    log(`daemon: INSTANCE ${id} restarted as ${r.instance.id} by the owner from ${ctx.peerIp ?? 'this computer'}`)
    return Response.json({ ok: true, id, instance: r.instance.id, forked: r.forked }, nostore)
  }
  if (m[2] === 'continue') {
    // The same hands as starting a clone: the owner, or the agent's own for a clone on a worker (it never starts one on this computer through here).
    if (!owner && !inst!.remote) return no('only the owner may continue a clone that ran on this computer', 403)
    const r = await o.instances.continue(id, { by: owner ? 'the owner' : inst!.agent, ...(owner ? {} : { outside: 'agent' }) })
    if (!r.ok) return no(r.error, r.status)
    log(`daemon: INSTANCE ${id} continued as ${r.instance.id} by ${owner ? 'the owner' : `its agent ${inst!.agent}`} from ${ctx.peerIp ?? 'this computer'}`)
    return Response.json({ ok: true, id, instance: r.instance.id }, { status: 201, ...nostore })
  }
  if (m[2] === 'rename') {
    const r = await o.instances.rename(id, b?.title, { by: owner ? 'the owner' : inst!.agent })
    if (!r.ok) return no(r.error, r.status)
    log(`daemon: INSTANCE ${id} renamed by ${owner ? 'the owner' : `its agent ${inst!.agent}`} from ${ctx.peerIp ?? 'this computer'}`)
    return Response.json({ ok: true, id, title: cloneTitle(r.instance) }, nostore)
  }
  if (m[2] === 'wake') {
    // Same hands as steering: the owner, or the agent this is a copy of. Types only when the pane is free; never into a busy one.
    const r = await o.instances.wake(id)
    if (!r.ok) return no(r.error, r.status)
    return Response.json({ ok: true, id, delivered: r.delivered, ...(r.detail ? { detail: r.detail } : {}) }, nostore)
  }
  if (m[2] === 'say') {
    const text = typeof b?.text === 'string' ? b.text : ''
    if (!text.trim()) return no('send {text}', 400)
    const by = owner ? 'the owner' : inst!.agent
    if (!owner && answerHoldsSecret(text)) return no(SECRET_NOT_SENT, 422)
    const sent = await o.instances.say(id, by, text, undefined, { typed: owner })
    if (!sent) return no(`instance ${id} is not running, or could not take the message now`, 409)
    return Response.json({ ok: true, id, delivered: true }, nostore)
  }
  const cli = b?.via === 'cli'
  const r = await o.instances.end(id, { by: owner ? 'the owner' : inst!.agent, ...(owner ? { owner: true } : {}), reason: owner ? (cli ? 'ended from the command line' : 'ended from the dashboard') : 'ended by its agent' })
  if (!r.ok) return no(r.error, r.status)
  log(`daemon: INSTANCE ${id} ended by ${owner ? 'the owner' : `its agent ${inst!.agent}`} from ${ctx.peerIp ?? 'this computer'}`)
  return Response.json({ ok: true, id }, nostore)
}
