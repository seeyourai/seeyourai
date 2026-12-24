// Who may use the owner's terminal on a worker, asked on the PRIMARY (docs/WORKERS.md#a-terminal-on-a-worker): when it is
// opened, when a page or a worker connects for it, and again every few seconds while it is open.
//
//   POST /api/workers/<name>/terminal {cols, rows, open?: 'steward'}   → {session, key}: the order went out and the worker answered it.
//        With `open`, the live session of that computer's Steward (docs/STEWARD.md#its-terminal), asked with every check a shell has
//   POST /api/workers/<name>/terminal/end                    end the one open there
//   WS   /ws/worker-terminal/<name>?session=<id>             the page; its first frame is that key (terminal-relay.ts)
//   WS   /api/worker/terminal/<id>  (worker port only)       the worker's one connection
//
// Opening takes the owner's own signed-in session with sign-in required, a sign-in under 5 minutes old (also at the computer
// itself), and the Terminal switches of this computer and of the device. That leaves out agents, clones, jobs, members, other
// computers, lesser devices and any program on this computer that only calls the API: none of them is a signed-in owner session.
// It does not keep out a program that runs as the owner here outside the sandbox and forges one (docs/WORKERS.md says so).
// Ending is for every device that may see the page: it can only stop something.

import { accessAt, authDir, isOwnerSession, ownerSessionRefusal, requireFreshProof, requireOwnerSession, type RouteCtx, terminalRefusalResponse } from '../access/index.ts'
import { STEWARD_REFUSALS } from '../host/view.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { WORKER_API } from './enrolled.ts'
import { body, type JobRouteOpts } from './job-route-kit.ts'
import { type RelayPeer, type TerminalRelay } from './terminal-relay.ts'
import { kindOf, TERMINAL_LIMITS, TERMINAL_SECRET_HEADER, type TerminalKind, type TerminalOpen, TERMINAL_SESSION_RE } from './terminal-rules.ts'
import { computerTrustedFor } from './trusted-computers.ts'
import { commandErrorWords } from './worker-command-words.ts'
import { isCommandFinal, type WorkerInfo } from './worker-commands.ts'
import { loadWorkers, WORKER_NAME_RE } from './worker-tokens.ts'

/** The route: open or end. Null = not one of its paths. */
export async function terminalDoor(req: Request, url: URL, ctx: RouteCtx, o: JobRouteOpts, home: string): Promise<Response | null> {
  const m = /^\/api\/workers\/([^/]+)\/terminal(\/end)?$/.exec(url.pathname)
  if (!m) return null
  if (req.method !== 'POST') return no('POST only', 405)
  const log = o.log ?? ((l: string) => console.error(l))
  const now = (o.now ?? Date.now)()
  if (!m[2]) {
    const refused = requireOwnerSession(ctx) ?? requireFreshProof(ctx, now, 'open a terminal on another computer', 'worker-terminal')
    if (refused) return refused
  }
  let name: string
  try { name = decodeURIComponent(m[1]!).trim().toLowerCase() } catch { return no('bad worker name', 400) }
  if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
  if (!o.terminals || !o.workerCommands) return no('worker management is not available', 404)
  if (m[2]) return o.terminals.endOn(name, 'owner') ? Response.json({ ok: true }, nostore) : no(`no terminal is open on ${name}`, 404)

  const v = await accessAt(home).terminalPermission(req, ctx, now)
  if (!v.ok) return terminalRefusalResponse(v)
  if (!ctx.sessionKey) return no('only a signed-in browser may do this', 403, { reason: 'no-session' })
  const enrolled = (await loadWorkers(authDir(home))).workers.find(w => w.name === name)
  if (!enrolled) return no(`no worker called '${name}'`, 404)
  if (o.hidden?.({ name })) return no(`${name} is hidden here`, 409)
  const { info, connected } = await o.workerCommands.cachedInfo(name, enrolled.tokenHash)
  const trusted = await computerTrustedFor(home, name, enrolled.tokenHash)
  const b = await body(req)
  if (b?.open !== undefined && b.open !== 'steward') return no("open must be 'steward', or left out for a shell", 400)
  const what: TerminalOpen = b?.open === 'steward' ? { open: 'steward' } : {}
  const kind = kindOf(what)
  // What the worker last said, to answer at once in words. It decides for itself all the same.
  const state = terminalState(info, connected, trusted, kind)
  if (state === 'away') return no(`${name} is not connected now`, 409, { reason: 'terminal-away' })
  if (state === 'off' || state === 'untrusted') return no(commandErrorWords(state === 'off' ? 'terminal_off' : kind === 'steward' ? 'steward_untrusted' : 'terminal_untrusted', name), 409, { reason: `terminal-${state}` })

  const made = o.terminals.order({ ...what, worker: name, enrollment: enrolled.tokenHash, owner: ctx.sessionKey, handle: v.handle, by: v.who, trusted, cols: b?.cols, rows: b?.rows })
  if (!made.ok) return no(made.error, 409, { reason: 'terminal-busy' })
  const { session } = made.order
  const enq = await o.workerCommands.enqueue({ worker: name, kind: 'terminal', ...made.order })
  if (!enq.ok) {
    await o.terminals.failed(session, 'not sent')
    return no(enq.error, enq.status, enq.status === 409 ? { reason: 'terminal-old' } : undefined)
  }
  const done = await o.workerCommands.get(enq.command.id, TERMINAL_LIMITS.orderMs - 5000)
  if (done?.status === 'done') {
    log(`daemon: TERMINAL OPENED (${kind}) on the worker '${name}' for ${v.who} from ${ctx.peerIp ?? 'this computer'}`)
    return Response.json({ session, key: made.pageKey }, nostore)
  }
  await o.workerCommands.cancel(enq.command.id)
  const why = done && isCommandFinal(done.status) ? commandErrorWords(done.error, name) : `${name} did not answer in time`
  await o.terminals.failed(session, done?.error ?? 'no answer')
  return no(why, 502, { reason: refusalReason(done?.error) })
}

/** The worker's own refusal, as the page knows it: `steward_stopped` is `steward-stopped`. */
const refusalReason = (error: string | undefined): string =>
  error === 'terminal_off' || error === 'terminal_untrusted' || STEWARD_REFUSALS.some(r => r === error) ? error!.replaceAll('_', '-') : 'terminal-failed'

/** Why a terminal cannot be opened on a worker now, from what it last reported; `ok` when it can. */
export type TerminalState = 'ok' | 'away' | 'old' | 'off' | 'untrusted'
export function terminalState(info: Pick<WorkerInfo, 'commands' | 'terminal'> | null, connected: boolean, trusted: boolean, kind: TerminalKind = 'shell'): TerminalState {
  if (info && !info.commands?.includes(kind === 'steward' ? 'terminal-steward' : 'terminal')) return 'old'
  if (!connected || !info) return 'away'
  const s = info.terminal?.setting ?? 'default'
  // A shell may be allowed there without the mark here; the Steward is for a trusted computer, as its chat is.
  return s === 'off' ? 'off' : trusted || (s === 'on' && kind === 'shell') ? 'ok' : 'untrusted'
}

/** What a socket of the relay needs of the program that owns the sockets. */
export interface RelaySocket {
  kind: 'relay'
  join(peer: RelayPeer): void
  message(peer: RelayPeer, msg: string | Uint8Array): void
  left(peer: RelayPeer, code: number): void
  admitted: () => Promise<boolean>
}

/** /ws/worker-terminal/<name> → the worker, or null. */
export function matchWorkerTerminalWs(pathname: string): string | null {
  const m = /^\/ws\/worker-terminal\/([^/]+)$/.exec(pathname)
  if (!m) return null
  try { return decodeURIComponent(m[1]!).toLowerCase() } catch { return '' }
}

/**
 * The page's socket. The caller has checked that it comes from a page of this dashboard. `again`: what the gate says now of the
 * request that opened it; null when it is no longer let in.
 */
export async function pageSocket(relay: TerminalRelay, home: string, worker: string, session: string, req: Request, opened: RouteCtx, again: () => Promise<RouteCtx | null>): Promise<RelaySocket | { refused: Response }> {
  const access = accessAt(home)
  // How old the sign-in is was asked when the terminal was opened; only that same session can come back to it, and only the page
  // that has the key: that is asked of its first frame (terminal-relay.ts).
  const still = async (ctx: RouteCtx | null): Promise<true | 'signed-out' | 'turned-off'> => {
    if (!ctx || ctx.signIn !== true || !isOwnerSession(ctx, Date.now(), { held: true }) || ctx.sessionKey !== opened.sessionKey) return 'signed-out'
    return (await access.terminalPermission(req, ctx, Date.now(), { held: true })).ok ? true : 'turned-off'
  }
  const owner = ownerSessionRefusal(opened, { held: true }) ? requireOwnerSession(opened) : null
  if (owner) return { refused: owner }
  const v = await access.terminalPermission(req, opened, Date.now(), { held: true })
  if (!v.ok) return { refused: terminalRefusalResponse(v) }
  if (!opened.sessionKey || !relay.pageMay(session, worker, opened.sessionKey)) return { refused: no('this terminal has ended', 404) }
  return {
    kind: 'relay',
    join: peer => relay.pageJoin(session, peer, async () => still(await again())),
    message: (peer, msg) => relay.pageMessage(session, peer, msg),
    left: (peer, code) => relay.pageLeft(session, peer, code),
    admitted: () => relay.recheck(session),
  }
}

/** The worker's own connection: its token, signature and machine were checked by the gate; here its session and one-time secret are. */
export async function workerSocket(relay: TerminalRelay, req: Request, url: URL, ctx: RouteCtx): Promise<RelaySocket | { refused: Response } | null> {
  if (!url.pathname.startsWith(`${WORKER_API}terminal/`)) return null
  const session = url.pathname.slice(`${WORKER_API}terminal/`.length)
  const w = ctx.via === 'worker' ? ctx.worker : undefined
  const secret = req.headers.get(TERMINAL_SECRET_HEADER) ?? ''
  if (!w || req.headers.get('upgrade')?.toLowerCase() !== 'websocket' || !TERMINAL_SESSION_RE.test(session) || secret.length > 100 ||
      !await relay.workerMay(session, w.name, w.tokenHash, secret)) return { refused: no('no such terminal', 403) }
  return {
    kind: 'relay',
    join: peer => relay.workerJoin(session, peer),
    message: (peer, msg) => relay.workerMessage(session, peer, msg),
    left: peer => relay.workerLeft(session, peer),
    admitted: () => relay.recheck(session),
  }
}
