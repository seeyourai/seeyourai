// Bots on other hosts: the tailnet peers this daemon has found (probed in the
// background and cached), and the fleet list and chat proxy built over them.

import { bhNetworkInfo } from '../lib/system/system-info.ts'
import { discoverPeers } from './discover.ts'
import { findPeer, type RemotePeer } from '../lib/channels/remote-bots.ts'
import { createRemoteChatProxy, type RemoteChatProxy } from '../lib/channels/remote-chat-proxy.ts'
import { createRemoteFleet } from '../lib/channels/remote-fleet.ts'

export interface RemoteServicesOpts {
  /** This daemon's port. */
  port: number
  /** Port other hosts' daemons are probed on; default SEEYOURAI_PEER_PORT, else `port`. */
  peerPort?: number
  /** The discovered peer list; injectable so tests never touch the tailnet. */
  remotePeers?: () => Promise<RemotePeer[]>
  /** fetch() for calls to peers; injectable for tests. */
  remoteFetch?: (input: string, init?: RequestInit) => Promise<Response>
}

// Peer discovery waits out timeouts on offline nodes (~1.6s), so it is served
// stale-while-revalidate: a stale cache is returned at once and refreshed in the
// background. Past PEERS_STALE_MAX we wait for a fresh probe instead.
interface PeersResult { peers: (Awaited<ReturnType<typeof discoverPeers>>[number] & { self: boolean })[] }
let peersCache: { result: PeersResult; at: number } | null = null
let peersInFlight: Promise<{ result: PeersResult; at: number }> | null = null
const PEERS_FRESH_MS = 8_000 // under this age, serve as-is (no refresh)
const PEERS_STALE_MAX = 90_000 // over this, refuse to serve stale — await a probe

async function probePeers(port?: number): Promise<{ result: PeersResult; at: number }> {
  const [peers, net] = await Promise.all([discoverPeers({ port }), bhNetworkInfo()])
  const result: PeersResult = { peers: peers.map(p => ({ ...p, self: p.ip === net.tailscaleIp })) }
  const snap = { result, at: Date.now() }
  peersCache = snap
  return snap
}

function refreshPeersOnce(port?: number): Promise<{ result: PeersResult; at: number }> {
  // Single-flight: coalesce concurrent refreshes (many views poll at once).
  if (!peersInFlight) peersInFlight = probePeers(port).finally(() => { peersInFlight = null })
  return peersInFlight
}

export async function getPeersCached(port?: number): Promise<PeersResult> {
  const now = Date.now()
  if (peersCache) {
    const age = now - peersCache.at
    if (age < PEERS_FRESH_MS) return peersCache.result // fresh
    if (age < PEERS_STALE_MAX) { void refreshPeersOnce(port); return peersCache.result } // stale → serve now, refresh in bg
    // too old to trust "online" — wait for a real probe
  }
  return (await refreshPeersOnce(port)).result
}

/** Remote bots: the fleet half and the chat proxy, built once per server over one peer list. The daemon shares it with its chat socket. */
export interface RemoteServices {
  fleet: ReturnType<typeof createRemoteFleet>
  proxy: RemoteChatProxy
}

/** The port peers' daemons are probed on: theirs is normally ours, but a dev dashboard on a spare port still needs to find the real ones. */
export function peerPortFor(opts: Pick<RemoteServicesOpts, 'port' | 'peerPort'>): number {
  return opts.peerPort ?? (Number(process.env.SEEYOURAI_PEER_PORT) || opts.port)
}

export function createRemoteServices(opts: RemoteServicesOpts): RemoteServices {
  const peerPort = peerPortFor(opts)
  // Under the test sandbox a server given no peer list sees none, so tests never
  // probe the real tailnet.
  const sandboxed = process.env.SEEYOURAI_TEST_SANDBOX === '1'
  const peers = opts.remotePeers ?? (sandboxed
    ? async (): Promise<RemotePeer[]> => []
    : async (): Promise<RemotePeer[]> => (await getPeersCached(peerPort)).peers)
  return {
    fleet: createRemoteFleet({ peers, fetch: opts.remoteFetch }),
    proxy: createRemoteChatProxy({
      resolvePeer: async host => findPeer(host, await peers()),
      fetch: opts.remoteFetch,
    }),
  }
}
