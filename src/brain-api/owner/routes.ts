// The owner's view of the brain over the dashboard's own API (./index.ts):
//
//   GET  /api/brain-view/overview
//   GET  /api/brain-view/map?agent=&limit=
//   GET  /api/brain-view/search?words=&agent=&type=&since=&until=&limit=&cursor=
//   GET  /api/brain-view/note?agent=&id=
//   GET  /api/brain-view/history?agent=&id=&limit=&cursor=
//   GET  /api/brain-view/proposals?agent=&pick=
//   POST /api/brain-view/answer    { agent, id, yes, version?, reason?, text? }
//   POST /api/brain-view/ask       { agent, id, version, words }   ask the agent for a new version, in its web chat
//   POST /api/brain-view/edit      { agent, id, text, version }
//   POST /api/brain-view/outdated  { agent, id, outdated, version }
//   POST /api/brain-view/forget    { agent, id, version }
//   POST /api/brain-view/undo      { agent, undo }
//
// Who may: the OWNER's signed-in session, sign-in required, and nobody else, for every one of them (as held memory is read,
// brain-care/changes-routes.ts). It shows notes marked private, so never a member, a lower device, another computer, or a
// program on this one: an agent, a job and a clone all arrive as this computer itself, with no session.

import { botRefs } from '../../agents/index.ts'
import { displayNameOf } from '../../agents/view.ts'
import { declaredHosts, isOwnOrigin, requireOwnerSession, type RouteCtx } from '../../access/index.ts'
import { homeOf, knownBots } from '../../commands/route-kit.ts'
import { maintainerWriteGate } from '../../host/index.ts'
import { botsDirOf, readDeclared } from '../../lib/core/declared.ts'
import { readBodyUpTo } from '../../lib/core/read-body.ts'
import { no, nostore } from '../../lib/core/refusal.ts'
import { brainView, type Decide, type Tell, type ViewAgent, ViewCache, type ViewError, type ViewOutcome } from './index.ts'

export interface BrainViewRouteOpts {
  botsDir?: string
  seeyouraiHome?: string
  /** The change queue's route (brain-care brainChangeRoutes), for a yes or a no. */
  changes: (req: Request, url: URL, ctx: RouteCtx) => Promise<Response | null>
  /** The chat's own route (chat/app.ts chatRoutes), for the owner's words to an agent. */
  chat: (req: Request, url: URL, ctx: RouteCtx) => Promise<Response | null>
  now?: () => number
}

const PREFIX = '/api/brain-view/'
const READS = ['overview', 'map', 'search', 'note', 'history', 'proposals']
const WRITES = ['answer', 'ask', 'edit', 'outdated', 'forget', 'undo']
const STATUS: Record<ViewError['code'], number> = { bad_args: 400, no_agent: 404, not_found: 404, conflict: 409, rejected: 422, failed: 500 }
const MAX_BODY = 1024 * 1024

/** This computer's agents as `ctx` may open them: the Steward only for whoever it answers. */
export async function agentsSeenBy(ctx: RouteCtx, o: Pick<BrainViewRouteOpts, 'botsDir' | 'seeyouraiHome'>): Promise<ViewAgent[]> {
  const home = homeOf(o)
  const declared = new Map(((await readDeclared(botsDirOf(home), { sort: true, unreadable: 'skip' })) ?? []).map(d => [d.name, d.env]))
  return (await botRefs(knownBots(o))).filter(r => maintainerWriteGate(home, r.name, ctx) === null).map(r => {
    const env = declared.get(r.name)
    return { name: r.name, label: (env && displayNameOf(env)) || r.name, dir: r.dir, sync: !!env && (env.GIT_SYNC || 'auto') !== 'off' }
  })
}

const answerWith = <T>(o: ViewOutcome<T>): Response => (o.ok ? Response.json(o.result, nostore) : no(o.error.message, STATUS[o.error.code], { code: o.error.code, next: o.error.next }))

/** A change is the owner's tap on this dashboard: a browser says where it comes from, and it is one of our own pages. */
function fromDashboard(req: Request, ctx: RouteCtx): Response | null {
  const site = req.headers.get('sec-fetch-site')
  return req.headers.get('origin') !== null && isOwnOrigin(req, ctx.peerIp, declaredHosts()) && (site === null || site === 'same-origin') ? null : no('not from this dashboard', 403)
}

/** One per server: it keeps what was read. */
export function createBrainViewRoutes(o: BrainViewRouteOpts): (req: Request, url: URL, ctx: RouteCtx) => Promise<Response | null> {
  const cache = new ViewCache()
  return async (req, url, ctx) => {
    if (!url.pathname.startsWith(PREFIX)) return null
    // First of all, so a caller who may not learns nothing, not even which routes there are.
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    const what = url.pathname.slice(PREFIX.length)
    const reads = READS.includes(what)
    if (!reads && !WRITES.includes(what)) return no('not found', 404)
    if (req.method !== (reads ? 'GET' : 'POST')) return no(reads ? 'GET only' : 'POST only', 405)

    const decide: Decide = async (agent, id, verb, body) => {
      const to = new URL(`/api/brain-changes/${id}/${verb}`, url)
      const headers = new Headers(req.headers)
      headers.delete('content-length')
      const res = await o.changes(new Request(to.href, { method: 'POST', headers, body: JSON.stringify({ ...body, bot: agent }) }), to, ctx)
      const said = (await res?.json().catch(() => null)) as { error?: string; say?: string } | null
      return { ok: res?.ok ?? false, status: res?.status ?? 500, ...(said?.say ? { say: said.say } : {}), ...(said?.error ? { error: said.error } : {}) }
    }
    const tell: Tell = async (agent, text) => {
      const to = new URL(`/api/chat/${encodeURIComponent(agent)}/threads/main/send`, url)
      const headers = new Headers(req.headers)
      headers.delete('content-length')
      const res = await o.chat(new Request(to.href, { method: 'POST', headers, body: JSON.stringify({ text }) }), to, ctx).catch(() => null)
      const said = (await res?.json().catch(() => null)) as { error?: string } | null
      return { ok: res?.ok ?? false, ...(said?.error ? { error: said.error } : {}) }
    }
    const view = async () => brainView({ home: homeOf(o), agents: await agentsSeenBy(ctx, o), cache, decide, tell, ...(o.now ? { now: o.now() } : {}) })

    if (reads) {
      const p = (k: string): string | undefined => url.searchParams.get(k) || undefined
      const n = (k: string): number | undefined => { const v = p(k); return v === undefined ? undefined : Number(v) }
      const v = await view()
      const note = { agent: p('agent') ?? '', id: p('id') ?? '' }
      switch (what) {
        case 'overview': return answerWith(await v.overview())
        case 'map': return answerWith(await v.map({ agent: p('agent'), limit: n('limit') }))
        case 'search': return answerWith(await v.search({ words: p('words') ?? '', agent: p('agent'), type: p('type'), since: p('since'), until: p('until'), limit: n('limit'), cursor: p('cursor') }))
        case 'note': return answerWith(await v.note(note))
        case 'history': return answerWith(await v.history({ ...note, limit: n('limit'), cursor: p('cursor') }))
        default: return answerWith(await v.proposals({ agent: p('agent'), pick: p('pick') }))
      }
    }

    const elsewhere = fromDashboard(req, ctx)
    if (elsewhere) return elsewhere
    let b: Record<string, unknown>
    try {
      const v: unknown = JSON.parse(new TextDecoder().decode(await readBodyUpTo(req, MAX_BODY, () => new RangeError('too big'))))
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object')
      b = v as Record<string, unknown>
    } catch (e) { return e instanceof RangeError ? no('that is too long', 413) : no('send a JSON object', 400) }
    const s = (k: string): string => (typeof b[k] === 'string' ? b[k] : '')
    const note = { agent: s('agent'), id: s('id'), version: s('version') }
    const flag = what === 'answer' ? 'yes' : what === 'outdated' ? 'outdated' : null
    if (flag && typeof b[flag] !== 'boolean') return no(`${flag} must be true or false`, 400)
    const v = await view()
    switch (what) {
      case 'answer': return answerWith(await v.answer({ ...note, yes: b.yes === true, reason: s('reason'), ...(typeof b.text === 'string' ? { text: b.text } : {}) }))
      case 'ask': return answerWith(await v.ask({ ...note, words: s('words') }))
      case 'edit': return answerWith(await v.edit({ ...note, text: s('text') }))
      case 'outdated': return answerWith(await v.markOutdated({ ...note, outdated: b.outdated === true }))
      case 'forget': return answerWith(await v.forget(note))
      default: return answerWith(await v.undo({ agent: note.agent, undo: s('undo') }))
    }
  }
}
