// The routes of the workers' Stewards on the primary (steward-hub.ts): the owner's side, at the chat API's own addresses, and the
// worker's side under /api/worker/steward/ (steward-wire.ts).
//
//   GET  /api/chat/steward@<worker>/threads               its one conversation
//   GET  /api/chat/steward@<worker>/threads/<id>          the messages (?before=<id>&limit=: an older page, read on the worker)
//   POST /api/chat/steward@<worker>/threads/<id>/send     { text, replyTo? }
//   POST /api/chat/steward@<worker>/threads/<id>/answer   { card, choice }
//
// The owner's side takes the owner's own signed-in session and nothing else (requireOwnerSession): not an agent, a job, a clone, a
// program on this computer, a member, another computer, or anyone while sign-in is off. The request is never asked who it is.

import { ownerSessionRefusal, requireOwnerSession, type RouteCtx } from '../access/index.ts'
import type { ChatMessage } from '../chat/index.ts'
import { PAGE_DEFAULT } from '../chat/view.ts'
import { MAINTAINER_USERNAME } from '../host/view.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { WORKER_API } from './enrolled.ts'
import { body, primaryName, waitOf } from './job-route-kit.ts'
import type { WorkerStewards, WorkerStewardState, WorkerStewardView } from './steward-hub.ts'
import { MAX_LINES, parseAsk } from './steward-wire.ts'

/** The worker a chat address means (`steward@demo-linux`), or null. */
export function workerOfAddress(address: string): string | null {
  const m = /^steward@([a-z0-9][a-z0-9-]{0,62})$/i.exec(address)
  return m ? m[1]!.toLowerCase() : null
}

/** What the page shows of it, newest last: what is kept here. Null when there is no such Steward. */
export async function readWorkerSteward(hub: WorkerStewards, worker: string, limit = MAX_LINES): Promise<{ messages: ChatMessage[]; more: boolean } | null> {
  const v = await hub.look(worker)
  if (!v) return null
  const messages = v.messages.slice(-Math.max(1, limit)) as ChatMessage[]
  return { messages, more: v.more || messages.length < v.messages.length }
}

/**
 * A live chat socket at a worker's address (`steward@<worker>`). What answers there can change while it is open: another
 * computer while the worker is not trusted, its Steward once it is. So a socket keeps what it was opened for, only the owner's
 * own session can open one for the Steward, and both are asked again at every read and every sweep, never remembered. When what
 * answers there changes, the socket ends and the page opens another.
 *
 * `again`: what the gate says now of the request that opened it; null when it is no longer let in.
 */
export async function workerStewardSocket(hub: WorkerStewards, worker: string, opened: RouteCtx, again: () => Promise<RouteCtx | null>): Promise<{ refused: Response } | {
  admitted: () => Promise<boolean>
  /** What to send now; null: ask the computer of that name. Throws when this socket may no longer be given it. */
  read: (limit?: number) => Promise<{ messages: ChatMessage[]; more: boolean } | null>
}> {
  const isSteward = async () => (await hub.look(worker)) !== null
  const forSteward = await isSteward()
  const refused = forSteward ? requireOwnerSession(opened) : null
  if (refused) return { refused }
  const ownersNow = async () => { const c = await again(); return c !== null && ownerSessionRefusal(c) === null }
  return {
    admitted: async () => (forSteward ? (await ownersNow()) && (await isSteward()) : (await again()) !== null && !(await isSteward())),
    read: async limit => {
      const r = await readWorkerSteward(hub, worker, limit)
      if (!forSteward && !r) return null
      // The session is asked after the reading, so nothing read is sent on an older answer.
      if (!forSteward || !r || !(await ownersNow())) throw new Error(`this chat is no longer the one that was opened with steward@${worker}`)
      return r
    },
  }
}

/** A row of the agent list, shaped as an agent on another computer is (computers/fleet.ts RemoteFleetBot). */
export interface WorkerStewardRow {
  bot: string
  running: boolean
  status: string
  remote: { host: string; bot: string; reachable: boolean; source: 'fleet' | 'last-known'; seenAt: string }
  maintainer: true
  workerSteward: WorkerStewardState
  permissionsWaiting?: number
  /** Its newest line, as a local agent's is given: it makes the unread count work too. */
  lastChat?: { direction: 'in' | 'out'; text: string; ts: string; replies: number }
  costToday: number
  costMonth: number
}

function rowOf(v: WorkerStewardView): WorkerStewardRow {
  const last = v.messages.at(-1)
  // As a local agent's (chat/last-chat.ts): what it said after the owner's last message.
  const replies = v.messages.length - 1 - v.messages.findLastIndex(m => m.direction === 'in')
  const up = v.state === 'ready' && v.steward.running
  return {
    bot: `${MAINTAINER_USERNAME}@${v.worker}`, running: up, status: up ? 'RUNNING' : v.state === 'offline' ? 'unreachable' : 'stopped',
    remote: { host: v.worker, bot: MAINTAINER_USERNAME, reachable: v.state !== 'offline', source: v.state === 'offline' ? 'last-known' : 'fleet', seenAt: new Date(v.seenAt ?? 0).toISOString() },
    maintainer: true, workerSteward: v.state,
    ...(v.state === 'ready' && v.steward.asking ? { permissionsWaiting: v.steward.asking } : {}),
    ...(last ? { lastChat: { direction: last.direction, text: last.text.replace(/\s+/g, ' ').slice(0, 160), ts: last.ts, replies } } : {}),
    costToday: 0, costMonth: 0,
  }
}

/** The list with the workers' Stewards in it, for the owner's own session; anyone else gets the list as it was. */
export async function withWorkerStewards<B extends { bot: string }>(bots: B[], ctx: RouteCtx, hub: WorkerStewards | undefined): Promise<B[]> {
  if (!hub || ownerSessionRefusal(ctx) !== null) return bots
  const rows = (await hub.list()).map(rowOf)
  const ours = new Set(rows.map(r => r.bot))
  return rows.length ? [...bots.filter(b => !ours.has(b.bot.toLowerCase())), ...(rows as unknown as B[])] : bots
}

export async function workerStewardChat(req: Request, url: URL, ctx: RouteCtx, hub: WorkerStewards | undefined): Promise<Response | null> {
  const m = hub ? /^\/api\/chat\/([^/]+)(?:\/(.*))?$/.exec(url.pathname) : null
  if (!hub || !m) return null
  let address: string
  try { address = decodeURIComponent(m[1]!) } catch { return null }
  const worker = workerOfAddress(address)
  if (!worker || !(await hub.look(worker))) return null
  const refused = requireOwnerSession(ctx)
  if (refused) return refused
  const rest = m[2] ?? ''
  if (rest === 'threads') {
    // Its one conversation: made on the worker by the first message, so "make this thread" has nothing to do here.
    if (req.method === 'POST') return Response.json({ id: 'main', title: '(empty)', lastTs: null, count: 0 }, nostore)
    const r = await readWorkerSteward(hub, worker)
    return Response.json({ bot: address, threads: [{ id: 'main', title: 'Steward', lastTs: r?.messages.at(-1)?.ts ?? null, count: r?.messages.length ?? 0 }] }, nostore)
  }
  const t = /^threads\/([^/]+)(?:\/([a-z]+))?$/.exec(rest)
  if (!t) return no('this is not available for a Steward on another computer', 404)
  const thread = t[1]!
  if (!t[2]) {
    if (req.method !== 'GET') return no('GET only', 405)
    const limit = Math.max(1, Math.min(MAX_LINES, Number(url.searchParams.get('limit')) || (url.searchParams.has('before') ? PAGE_DEFAULT : MAX_LINES)))
    const before = url.searchParams.get('before')
    const kept = await hub.look(worker)
    const at = before && kept ? kept.messages.findIndex(x => x.id === before) : -1
    if (!before || at > 0) {
      const upTo = before ? kept!.messages.slice(0, at) : kept?.messages ?? []
      const messages = upTo.slice(-limit)
      return Response.json({ bot: address, thread, messages, hasMore: !!kept?.more || messages.length < upTo.length }, nostore)
    }
    const what = parseAsk({ kind: 'page', before, limit })
    if ('error' in what) return no(what.error, 400)
    const r = await hub.ask(worker, what)
    // The worker had seconds to answer: it may have lost its mark meanwhile.
    if (r.ok && !(await hub.look(worker))) return no(`there is no Steward to talk to on '${worker}'`, 404)
    return r.ok ? Response.json({ bot: address, thread, messages: r.messages ?? [], hasMore: r.hasMore === true }, nostore) : no(r.error, r.status)
  }
  if (t[2] !== 'send' && t[2] !== 'answer') return no("files, reactions, edits and search are not available for another computer's Steward yet: write to it, or do it on that computer", 400)
  if (req.method !== 'POST') return no('POST only', 405)
  const what = parseAsk({ ...(await body(req)), kind: t[2] })
  if ('error' in what) return no(what.error, 400)
  const r = await hub.ask(worker, what)
  return r.ok ? Response.json({ ok: true, id: r.id ?? '', thread }, nostore) : no(r.error, r.status)
}

/** /api/worker/steward/*, for the enrolled worker that is calling (job-routes-worker.ts checked its token). */
export async function workerStewardSide(req: Request, url: URL, w: { worker: string; enrollment: string }, hub: WorkerStewards | undefined): Promise<Response | null> {
  const p = `${WORKER_API}steward/`
  if (!hub || !url.pathname.startsWith(p)) return null
  const what = url.pathname.slice(p.length)
  if (what === 'next') {
    if (req.method !== 'GET') return no('GET only', 405)
    return Response.json({ primary: primaryName(), ...(await hub.next(w.worker, w.enrollment, waitOf(url), req.signal)) }, nostore)
  }
  if (req.method !== 'POST') return no('POST only', 405)
  if (what === 'look') {
    const r = await hub.keep(w.worker, w.enrollment, await body(req))
    return r.ok ? Response.json({ ok: true }, nostore) : no(r.error, r.status)
  }
  const m = /^asks\/([^/]+)$/.exec(what)
  if (!m) return null
  return hub.answered(w.worker, w.enrollment, m[1]!, await body(req)) ? Response.json({ ok: true }, nostore) : no('nobody waits for that answer', 404)
}
