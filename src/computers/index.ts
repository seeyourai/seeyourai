// The owner's other computers, seen from this one: which seeyourai computers answer, and what to read from them. Every piece
// that looks at another computer uses this file only (tests/layers.test.ts).
//
//   parseRemoteBot('helperbot@demo-host')                  an agent's address on another computer, or null for one here
//   const asked = await askComputer(computers, 'demo-host', '/api/ai-setup', { timeoutMs })     one read of a computer a person named
//   for (const peer of reachablePeers(peers)) await callPeer(peer, '/api/fleet?local=1', { timeoutMs })   the same for each that answers
//   mergeRemoteFleet(fleet, remote)                        the other computers' agents, beside this one's
//
// A call to another computer never chooses where it connects: the host is one name, found only in the list of computers that
// answered, and called at the address found (peers.ts). Hidden computers are neither called nor listened to (services.ts). The
// running part, `createRemoteServices` (the list, the fleet, the chat proxy, what each shows), is in app.ts, for the program
// that puts the pieces together; its shapes are here as types.

export { askComputer, callPeer, type CallOpts, reachablePeers } from './call.ts'
export { mergeRemoteFleet } from './fleet.ts'
export { type Fetch, type RemotePeer } from './peers.ts'
export { parseRemoteBot, RemoteAddressError } from './address.ts'
export type { RemoteChatProxy } from './chat-proxy.ts'
export type { ComputerList, HiddenComputer, PeersResult, RemoteServices, RemoteServicesOpts } from './services.ts'
