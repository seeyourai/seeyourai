// Home's Update button for ANOTHER computer: this dashboard asks that computer's seeyourai to
// update itself to the latest release.
//
//   POST /api/peers/update   {name: <a computer on Home>}. Full access, from our own pages
//                            (Origin), like POST /api/harness/update. The name is looked up in
//                            the computers found here (never dialled as given): a reachable,
//                            not hidden, not this one. Then one call to that computer's
//                            POST /api/peer/update-to-latest (update-routes.ts peerUpdate) as a
//                            host call, with an empty body: it decides everything itself (the
//                            release, whether to, and how). Its answer comes back as
//                            {accepted, reason?, text, from?, to?}; a refusal is an answer, not
//                            an error. Only not reaching it at all is an error (502 / 504).
//
// A computer whose seeyourai predates that endpoint answers 404 (or, requiring sign-in, the
// gate's plain "sign-in is required", given only for a path it does not know as a host route):
// reason 'too-old', and the page offers its dashboard instead.

import { HOST_CALL } from '../lib/access/host-credential.ts'
import { declaredHosts, isOwnOrigin } from '../lib/access/request-guard.ts'
import { findPeer, HOST_LABEL_RE, peerBase, type Fetch } from '../lib/channels/remote-bots.ts'
import type { RemoteServices } from './remote-services.ts'
import { no, nostore, requireFull, type RouteCtx } from './route-kit.ts'
import { PEER_UPDATE_PATH, type PeerUpdateRefusal } from './update-routes.ts'

export interface PeerUpdateOpts {
  remote: Pick<RemoteServices, 'computers'>
  fetch?: Fetch
  /** The dashboard's declared names (SEEYOURAI_DASHBOARD_HOSTS), as the request guard uses them. */
  declared?: readonly string[]
  log?: (line: string) => void
  /** How long the other computer has to answer (it looks up the latest release first). */
  timeoutMs?: number
}

/** What the page gets back when the other computer answered. */
export interface PeerUpdateAnswer {
  accepted: boolean
  peer: string
  reason?: PeerUpdateRefusal | 'too-old' | 'refused'
  text: string
  from?: string
  to?: string
}

const REASONS: readonly string[] = ['not-a-peer', 'not-a-daemon', 'source-checkout', 'updating', 'too-soon', 'lookup-failed', 'up-to-date', 'downgrade', 'failed'] satisfies PeerUpdateRefusal[]
/** Another computer's own words, fit for the page: printable, one line, short. */
const tidy = (v: unknown, max = 300) => (typeof v === 'string' ? v.replace(/[^\x20-\x7e]/g, ' ').trim().slice(0, max) : '')
const VERSION_RE = /^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/

export async function peerUpdateRoutes(req: Request, url: URL, ctx: RouteCtx, o: PeerUpdateOpts): Promise<Response | null> {
  if (url.pathname !== '/api/peers/update') return null
  if (req.method !== 'POST') return no('POST only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  if (!isOwnOrigin(req, ctx.peerIp, o.declared ?? declaredHosts())) return no('not from this dashboard', 403)
  const log = o.log ?? ((l: string) => process.stderr.write(l + '\n'))

  const name = String(((await req.json().catch(() => null)) as { name?: unknown } | null)?.name ?? '').trim()
  if (!HOST_LABEL_RE.test(name)) return no('say which computer: {"name": "<its name on Home>"}', 400)
  const { computers } = o.remote
  if (computers.hiddenAs({ name })) return no(`${name} is hidden on this computer, so it is not contacted`, 409)
  const all = (await computers.get()).peers.filter(p => !computers.hiddenAs(p))
  const peer = findPeer(name, all)
  if (!peer) return no(`no reachable seeyourai computer named ${name}`, 404)

  const doFetch: Fetch = o.fetch ?? ((u, i) => fetch(u, i))
  let res: Response
  try {
    // An empty body: the other computer chooses the release, not us.
    res = await doFetch(`${peerBase(peer)}${PEER_UPDATE_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...HOST_CALL },
      body: '{}',
      signal: AbortSignal.timeout(o.timeoutMs ?? 30_000),
      redirect: 'manual',
    })
  } catch (err) {
    const n = (err as { name?: string })?.name
    const timedOut = n === 'TimeoutError' || n === 'AbortError'
    log(`update: asked ${peer.name} (${peer.ip}) to update to the latest release: ${timedOut ? 'no answer in time' : 'unreachable'}`)
    return no(timedOut ? `${peer.name} did not answer in time` : `${peer.name} could not be reached`, timedOut ? 504 : 502)
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  const said = tidy(body?.error)
  const answer = ((): Omit<PeerUpdateAnswer, 'peer'> => {
    if (res.status === 202 && body?.accepted === true) {
      const from = tidy(body.from, 64)
      const to = tidy(body.to, 64)
      return { accepted: true, text: 'updating', ...(VERSION_RE.test(from) ? { from } : {}), ...(VERSION_RE.test(to) ? { to } : {}) }
    }
    // Too old to know the endpoint: not found, or (requiring sign-in) the gate's answer for a
    // path that is not one of its host routes.
    if (res.status === 404 || (res.status === 401 && said === 'sign-in is required')) {
      return { accepted: false, reason: 'too-old', text: 'this computer is too old to be updated from here; open its dashboard' }
    }
    if (res.status >= 300 && res.status < 400) return { accepted: false, reason: 'refused', text: 'it answered with a redirect, which is not followed' }
    const reason = typeof body?.reason === 'string' && REASONS.includes(body.reason) ? (body.reason as PeerUpdateRefusal) : 'refused'
    return { accepted: false, reason, text: said || `HTTP ${res.status}` }
  })()
  log(`update: asked ${peer.name} (${peer.ip}) to update to the latest release: ${answer.accepted ? 'accepted' : `refused (${answer.reason}): ${answer.text}`}`)
  return Response.json({ peer: peer.name, ...answer } satisfies PeerUpdateAnswer, nostore)
}
