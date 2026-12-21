// The steps every read of another computer's dashboard shares: which computers may be called, one GET with this computer's mark,
// and the whole lookup for a computer a person named (checked, found, not hidden, called).

import { HOST_CALL } from '../access/index.ts'
import { type Fetch, findPeer, HOST_LABEL_RE, peerBase, type RemotePeer } from './peers.ts'
import type { ComputerList } from './services.ts'

/** The computers worth calling now: not this one, answering, with a usable name and address. */
export function reachablePeers(peers: readonly RemotePeer[]): RemotePeer[] {
  return peers.filter(p => !p.self && p.reachable && HOST_LABEL_RE.test(p.name) && findPeer(p.name, [p]))
}

export interface CallOpts {
  /** fetch, or a test's stand-in. */
  fetch?: Fetch
  /** Gives up after this long. */
  timeoutMs: number
  /** `error` for a call that must not follow a redirect. */
  redirect?: 'error' | 'follow' | 'manual'
}

/** GET `path` (with its query) on that computer's dashboard, as JSON, marked as a call from this computer and carrying nothing of anyone's. */
export function callPeer(peer: RemotePeer, path: string, o: CallOpts): Promise<Response> {
  const doFetch: Fetch = o.fetch ?? ((u, i) => fetch(u, i))
  return doFetch(`${peerBase(peer)}${path}`, {
    headers: { accept: 'application/json', ...HOST_CALL },
    ...(o.redirect ? { redirect: o.redirect } : {}),
    signal: AbortSignal.timeout(o.timeoutMs),
  })
}

/**
 * The same, for a computer a person named: `invalid` when the name cannot be a computer's, `unavailable` when it is not
 * known, not answering, or hidden here. Throws what the call throws.
 */
export async function askComputer(
  computers: Pick<ComputerList, 'get' | 'hiddenAs'>, host: string, path: string, o: CallOpts,
): Promise<{ response: Response } | { refused: 'invalid' | 'unavailable' }> {
  if (!HOST_LABEL_RE.test(host)) return { refused: 'invalid' }
  const peer = findPeer(host, (await computers.get()).peers)
  if (!peer || computers.hiddenAs(peer)) return { refused: 'unavailable' }
  return { response: await callPeer(peer, path, o) }
}
