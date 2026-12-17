// Links from the other seeyourai computers: what THEIR bots serve (each daemon's /api/links),
// gathered beside this computer's own so one page shows every link.
//
// Same plumbing as the remote fleet (lib/channels/remote-fleet.ts): the peer list comes from
// discovery, a call carries the host-call header and goes to the peer's discovered IPv4 and
// port, never to an address a request chose, and a peer that does not answer is skipped.
//
// Pointing a link at the right host: a bot's port shorthand (`:5173`) is expanded by ITS
// daemon against its own name, and the dashboard normally swaps in the viewer's hostname
// (ui/api.ts viewerUrl). For a link from another computer that swap would point at the
// wrong machine, so here the host part of every host-relative link is replaced by the
// address this daemon reached that peer on, and the link is marked absolute
// (`hostRelative: false`) so the page leaves it alone. Links with a full URL of their own
// are left as declared. Everything a peer sends is untrusted: it is re-validated field by
// field (http(s) only, capped text), and a path or asset URL on the peer's disk is dropped.

import { BOT_NAME_RE } from './bot-name.ts'
import { HOST_CALL } from '../access/host-credential.ts'
import { type Fetch, findPeer, HOST_LABEL_RE, peerBase, type RemotePeer } from '../channels/remote-bots.ts'
import type { BotLink, BotLinks } from './bot-links.ts'

const MAX_BOTS_PER_HOST = 100
const MAX_LINKS_PER_BOT = 50
const MAX_TEXT = 300

/** One bot's links on another computer: `bot` is the plain name, `host` the computer. */
export interface PeerBotLinks extends BotLinks {
  host: string
}

export interface PeerHostStatus {
  host: string
  reachable: boolean
  /** Why it did not answer, for a quiet line on the page. */
  error?: string
}

export interface PeerLinks {
  bots: PeerBotLinks[]
  hosts: PeerHostStatus[]
}

export interface PeerLinksOpts {
  /** The peer list (discovery, cached by the caller; hidden computers already left out). */
  peers: () => Promise<readonly RemotePeer[]>
  fetch?: Fetch
  timeoutMs?: number
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, MAX_TEXT) : null)

/** An http(s) URL, or null. */
function httpUrl(v: unknown): URL | null {
  if (typeof v !== 'string') return null
  try {
    const u = new URL(v.trim())
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null
  } catch {
    return null
  }
}

/** `u` with its host replaced by `ip` (port, path and scheme kept). */
function atAddress(u: URL, ip: string): string {
  const next = new URL(u.toString())
  next.hostname = ip
  return next.toString()
}

/** One link as a peer sent it, pointed at `ip`; null when it is not a usable link. Exported for tests. */
export function pointLinkAtHost(raw: unknown, ip: string): BotLink | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const url = httpUrl(r.url)
  if (!url) return null
  const relative = r.hostRelative === true
  const embedUrl = httpUrl(r.embed)
  // An embed on the same host as the link moves with it.
  const embed = !embedUrl ? null : relative && embedUrl.hostname === url.hostname ? atAddress(embedUrl, ip) : embedUrl.toString()
  const image = httpUrl(r.image)?.toString() ?? null // a path in the peer's own folder is not ours to serve
  const height = typeof r.height === 'number' && Number.isFinite(r.height) ? Math.min(900, Math.max(120, Math.round(r.height))) : null
  const shown = relative ? atAddress(url, ip) : url.toString()
  return {
    label: text(r.label) ?? shown,
    url: shown,
    note: text(r.note),
    group: text(r.group),
    image,
    embed,
    embedBlocked: text(r.embedBlocked),
    height: embed ? (height ?? 320) : null,
    hostRelative: false,
    probeUrl: shown,
    ok: typeof r.ok === 'boolean' ? r.ok : null,
    status: typeof r.status === 'number' ? r.status : null,
    detail: text(r.detail),
  }
}

/** The bots a peer's /api/links answered with, each link pointed at the peer; null when the body is not that. */
export function parsePeerLinks(body: unknown, host: string, ip: string): PeerBotLinks[] | null {
  const bots = (body as { bots?: unknown } | null)?.bots
  if (!Array.isArray(bots)) return null
  const out: PeerBotLinks[] = []
  for (const b of bots.slice(0, MAX_BOTS_PER_HOST)) {
    const name = (b as { bot?: unknown } | null)?.bot
    if (typeof name !== 'string' || !BOT_NAME_RE.test(name)) continue // also drops an `x@y` a peer relayed
    const rawLinks = Array.isArray((b as { links?: unknown }).links) ? (b as { links: unknown[] }).links : []
    const links = rawLinks.slice(0, MAX_LINKS_PER_BOT).map(l => pointLinkAtHost(l, ip)).filter((l): l is BotLink => !!l)
    if (links.length === 0) continue // nothing to show; its problems are the peer's own to fix
    out.push({ bot: name, host, path: '', present: true, links, problems: [] })
  }
  return out
}

export function createPeerLinks(opts: PeerLinksOpts): { get: (o?: { probe?: boolean }) => Promise<PeerLinks> } {
  const doFetch: Fetch = opts.fetch ?? ((u, i) => fetch(u, i))
  const timeoutMs = opts.timeoutMs ?? 2500

  async function ask(peer: RemotePeer, probe: boolean): Promise<{ bots: PeerBotLinks[]; status: PeerHostStatus }> {
    const host = peer.name.toLowerCase()
    try {
      // ?local=1: the peer lists its own bots only, never ours back.
      const res = await doFetch(`${peerBase(peer)}/api/links?local=1${probe ? '&probe=1' : ''}`, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { accept: 'application/json', ...HOST_CALL },
      })
      if (!res.ok) throw new Error(res.status === 401 || res.status === 404 ? 'does not share its links (older version?)' : `HTTP ${res.status}`)
      const bots = parsePeerLinks(await res.json().catch(() => null), host, peer.ip)
      if (!bots) throw new Error('does not share its links (older version?)')
      return { bots, status: { host, reachable: true } }
    } catch (err) {
      const why = err instanceof Error ? (err.name === 'TimeoutError' ? 'did not answer in time' : err.message) : String(err)
      return { bots: [], status: { host, reachable: false, error: why.slice(0, 200) } }
    }
  }

  return {
    /** Every reachable peer's links. Never throws: a host that fails is named in `hosts`, its links left out. */
    async get(o = {}) {
      let peers: readonly RemotePeer[] = []
      try {
        peers = await opts.peers()
      } catch {
        return { bots: [], hosts: [] }
      }
      const live = peers.filter(p => !p.self && p.reachable && HOST_LABEL_RE.test(p.name) && findPeer(p.name, [p]))
      const answers = await Promise.all(live.map(p => ask(p, o.probe === true)))
      return { bots: answers.flatMap(a => a.bots), hosts: answers.map(a => a.status) }
    },
  }
}
