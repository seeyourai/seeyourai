// Instances (commands/instances.ts) on the dashboard:
//   GET  /api/instances[?agent=NAME&all=1]   the running instances (what the agent's page lists)
//   POST /api/instances {agent, task, on}    start one on a worker computer (`seeyourai instance start --on`): the owner's signed-in session only
//   POST /api/instances/<id>/end             stop one: the owner's signed-in session only
// The list is read-only for any admitted caller of the dashboard; ending is a shell-level action
// (it stops a process), so it is the owner's hand and no one else's.

import { INSTANCE_ID_RE } from '../lib/jobs/instance.ts'
import type { InstanceService } from './instances.ts'
import { isOwnerSession, no, nostore, requireOwnerSession, type RouteCtx } from './route-kit.ts'

export interface InstanceRouteOpts {
  instances?: InstanceService
  log?: (line: string) => void
}

export async function instanceRoutes(req: Request, url: URL, ctx: RouteCtx, o: InstanceRouteOpts): Promise<Response | null> {
  const p = url.pathname
  if (p !== '/api/instances' && !p.startsWith('/api/instances/')) return null
  if (!o.instances) return no('instances are not available here', 404)
  if (p === '/api/instances' && req.method === 'POST') {
    // Starting a copy on another computer runs a shell there as the owner's agent: the owner's hand, never a bot's.
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const b = await req.json().catch(() => null) as Record<string, unknown> | null
    const str = (k: string) => (typeof b?.[k] === 'string' ? (b[k] as string).trim() : '')
    if (!str('agent') || !str('task') || !str('on')) return no('send {agent, task, on}: an instance on this computer is started with the CLI there', 400)
    const r = await o.instances.start({ agent: str('agent'), task: str('task'), on: str('on'), ...(str('tool') ? { tool: str('tool') } : {}) })
    if (!r.ok) return no(r.error, 409)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: INSTANCE ${r.instance.id} of ${r.instance.agent} started on ${str('on')} by the owner from ${ctx.peerIp ?? 'this computer'}`)
    return Response.json({ ok: true, instance: r.instance }, { status: 201, ...nostore })
  }
  if (p === '/api/instances') {
    if (req.method !== 'GET') return no('GET only', 405)
    const agent = url.searchParams.get('agent') ?? undefined
    const list = await o.instances.list({ ...(agent ? { agent } : {}), all: url.searchParams.get('all') === '1' })
    return Response.json({ isOwner: isOwnerSession(ctx), now: Date.now(), instances: list.map(i => ({ id: i.id, agent: i.agent, task: i.task, state: i.state, created: i.created, ...(i.ended ? { ended: i.ended } : {}), address: i.address, thread: i.thread, ...(i.card ? { card: i.card.id } : {}), ...(i.remote ? { on: i.remote.worker } : {}) })) }, nostore)
  }
  const m = /^\/api\/instances\/([^/]+)\/end$/.exec(p)
  if (!m) return no('not found', 404)
  if (req.method !== 'POST') return no('POST only', 405)
  const owner = requireOwnerSession(ctx)
  if (owner) return owner
  const id = decodeURIComponent(m[1]!)
  if (!INSTANCE_ID_RE.test(id)) return no('no such instance', 404)
  const r = await o.instances.end(id, { by: 'the owner', reason: 'ended from the dashboard' })
  if (!r.ok) return no(r.error, r.status)
  ;(o.log ?? ((l: string) => console.error(l)))(`daemon: INSTANCE ${id} ended by the owner from ${ctx.peerIp ?? 'this computer'}`)
  return Response.json({ ok: true, id }, nostore)
}
