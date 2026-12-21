// Talking to a bot on another seeyourai computer (found by commands/discover.ts): its address
// `<bot>@<host>` (the mail address syntax), and the peer that address names. Built on it:
//
// FLEET (remote-fleet.ts): a reachable peer's bots are listed beside the local ones as
// `<bot>@<host>` and marked `remote`.
// PROXY (remote-chat-proxy.ts): `/api/chat/<bot>@<host>/…` is forwarded to that peer's
// `/api/chat/<bot>/…`. Only text and deliberately attached files cross; speech stays on this computer.
//
// SSRF: the request never chooses where we connect. `<host>` must be one DNS label,
// looked up only in the discovered peer list, and the address dialled is that peer's
// discovered IPv4 + port. Forwarded path segments are charset-checked and encoded,
// routes are a whitelist, bodies are capped, calls time out, and no request header
// is forwarded except the few a route needs (never cookies).


export { HOST_LABEL_RE, parseRemoteBot, RemoteAddressError } from './address.ts'

const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/

/** What the proxy needs to know about a peer — a subset of discover.ts PeerRecord. */
export interface RemotePeer {
  /** The host's short name — the `@host` half of an address. */
  name: string
  ip: string
  port: number
  reachable: boolean
  self?: boolean
  hostname?: string
  version?: string
  bots?: { name: string; status: string }[]
}

/**
 * The discovered peer an address's host names, or null. Only a REACHABLE,
 * NON-SELF peer counts, matched by its short name or reported hostname (case
 * insensitive) — never by IP, and never by anything outside the list.
 */
export function findPeer(host: string, peers: readonly RemotePeer[]): RemotePeer | null {
  const h = host.toLowerCase()
  const usable = (p: RemotePeer) => p.reachable && !p.self && IPV4_RE.test(p.ip) && Number.isInteger(p.port) && p.port > 0 && p.port < 65536
  return (
    peers.find(p => usable(p) && p.name.toLowerCase() === h) ??
    peers.find(p => usable(p) && (p.hostname ?? '').toLowerCase() === h) ??
    null
  )
}

/** Where a peer's dashboard answers. */
export function peerBase(peer: RemotePeer): string {
  // Last place a URL is built, so re-check rather than trust the caller.
  if (!IPV4_RE.test(peer.ip)) throw new Error(`peer ${peer.name} has no usable IPv4 address`)
  return `http://${peer.ip}:${peer.port}`
}

/** fetch, or a test's stand-in. */
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>
