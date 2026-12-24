// Bots on other computers: the seeyourai computers this daemon knows of (the ones that answer,
// probed in the background and cached, and the ones seen before that do not), and the
// fleet list and chat proxy built over them.

import { bhNetworkInfo } from '../lib/system/system-info.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { hostRoute, isHostCall, isLoopback, normalizeIp, peerUrlFor, type RouteCtx } from '../access/index.ts'
import { discoverPeers, offlinePeer, type PeerRecord, onlineByNode } from '../commands/discover.ts'
import {
  forgetComputer, hiddenIn, HiddenComputerError, notAnswering, readKnownComputers, rememberSeen, saveKnownComputers, setHidden, setWatch,
  type ComputerRef, type KnownComputer,
} from '../lib/system/known-computers.ts'
import { findPeer, type RemotePeer } from './peers.ts'
import { createRemoteChatProxy, type RemoteChatProxy } from './chat-proxy.ts'
import { createRemoteFleet } from './fleet.ts'
import { createPeerLinks } from './links.ts'
import { createPeerWork } from '../board/app.ts'
import { no } from '../lib/core/refusal.ts'

export interface RemoteServicesOpts {
  /** This daemon's port. */
  port: number
  /** Port other computers' daemons are probed on; default SEEYOURAI_PEER_PORT, else `port`. */
  peerPort?: number
  /** Where the list of computers seen before is kept; default the seeyourai home. */
  seeyouraiHome?: string
  /** The computers that answer right now, this one marked `self`; injectable so tests never touch the tailnet. */
  findComputers?: () => Promise<PeerRecord[]>
  /** The clock, for last-seen times and the cache's age. */
  now?: () => number
  /** The discovered peer list; injectable so tests never touch the tailnet. */
  remotePeers?: () => Promise<RemotePeer[]>
  /** fetch() for calls to peers; injectable for tests. */
  remoteFetch?: (input: string, init?: RequestInit) => Promise<Response>
}

/**
 * GET /api/peers. `peers` is every seeyourai computer known here that is not hidden: the
 * ones that answered (reachable, `lastSeen` now) and, after them, the ones seen before that
 * did not (offlinePeer: reachable and online false, `lastSeen`, last-known bots). `hidden`
 * is the hidden ones, which nothing here contacts, for the Machines page's Hidden list.
 */
export interface PeersResult {
  peers: (PeerRecord & { self: boolean })[]
  hidden: HiddenComputer[]
}

/** A hidden computer, as the Hidden list shows it. */
export interface HiddenComputer { name: string; ip: string; os?: string; lastSeen: string }

/** Every computer known here; forgetting, hiding and un-hiding one. */
export interface ComputerList {
  get(): Promise<PeersResult>
  /**
   * Stop remembering an offline computer, one retired for good. 'online' when it answers
   * right now (it would be remembered again at once), 'unknown' when it is not on the list.
   * Throws when the list cannot be saved: then it is not forgotten.
   */
  forget(name: string): Promise<'forgotten' | 'online' | 'unknown'>
  /**
   * Hide a remembered computer (online or not), or show it again. 'unknown' when it is not
   * on the list. Throws when the list cannot be saved: then nothing changed.
   */
  setHidden(name: string, hidden: boolean): Promise<'done' | 'unknown'>
  /** Did the last probe's `tailscale status` list this node online? Undefined: not known, or too old to say. No new call. */
  onTailnet(nodeId: string): boolean | undefined
  /** The hidden computer `ref` names, or undefined (known-computers.ts hiddenIn over this list). */
  hiddenAs(ref: ComputerRef): KnownComputer | undefined
  /**
   * Watch a remembered computer for going quiet (computers/quiet-watch.ts), or stop. 'unknown' when it is not on the
   * list, 'hidden' when it is hidden (a hidden computer is never watched). Throws when the list cannot be saved.
   */
  setWatch(name: string, watch: boolean): Promise<'done' | 'unknown' | 'hidden'>
  /** Every remembered computer as it stands, hidden and watched ones included. */
  remembered(): readonly KnownComputer[]
  /**
   * The same probe GET /api/peers makes, fresh: the answer of one that ran in the last few seconds (or is running
   * now, single-flight with the dashboard's), else a new one. For the quiet watch, once a minute; never a new kind of call.
   */
  check(): Promise<{ result: PeersResult; at: number }>
}

// Peer discovery waits out timeouts on offline nodes (~1.6s), so it is served
// stale-while-revalidate: a stale cache is returned at once and refreshed in the
// background. Past PEERS_STALE_MAX we wait for a fresh probe instead.
const PEERS_FRESH_MS = 8_000 // under this age, serve as-is (no refresh)
const PEERS_STALE_MAX = 90_000 // over this, refuse to serve stale — await a probe

/** The tailnet's seeyourai computers that answer (hidden ones are not probed), this one marked by its tailnet address. */
async function findOnTailnet(port: number, home: string, onStatus: (raw: unknown) => void): Promise<PeerRecord[]> {
  const [peers, net] = await Promise.all([discoverPeers({ port, seeyouraiHome: home, onStatus }), bhNetworkInfo()])
  return peers.map(p => ({ ...p, self: p.ip === net.tailscaleIp }))
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** A tailnet answer older than this says nothing about now. */
export const ONLINE_FRESH_MS = 3 * 60_000

export function createComputerList(o: { home: string; find: (onStatus: (raw: unknown) => void) => Promise<PeerRecord[]>; now?: () => number }): ComputerList {
  const now = o.now ?? Date.now
  // Kept from the status the probes read anyway: who the tailnet listed online, and when.
  let tailnet: { at: number; online: Map<string, boolean> | null } | null = null
  const onStatus = (raw: unknown) => { tailnet = { at: now(), online: onlineByNode(raw) } }
  let cache: { result: PeersResult; at: number } | null = null
  let inFlight: Promise<{ result: PeersResult; at: number }> | null = null
  // Read from the file once, then kept here: this daemon is its only writer.
  let list: KnownComputer[] | null = null
  const known = () => (list ??= readKnownComputers(o.home))
  const hiddenAs = (ref: ComputerRef) => hiddenIn(known(), ref)

  // Writes run one after another, each writing the list as it stands when its turn comes, so
  // a forget and a probe never undo each other. A probe's change is made to the list at once
  // (what it saw is true whether or not it is saved); the operator's (`change`) only once it
  // is saved, so a failure leaves nothing half done, and is said to them.
  let writing: Promise<unknown> = Promise.resolve()
  let failing = false
  function write(change?: (k: KnownComputer[]) => KnownComputer[]): Promise<void> {
    const run = writing.then(async () => {
      await saveKnownComputers(o.home, change ? change(known()) : known())
      if (change) list = change(known()) // again: a probe may have changed the list meanwhile
      if (failing) console.error('computers: the list of computers seen is saved again')
      failing = false
    })
    writing = run.catch(() => {})
    return run
  }

  async function probe(): Promise<{ result: PeersResult; at: number }> {
    const found = (await o.find(onStatus)).filter(p => !hiddenAs(p))
    const t = now()
    const { known: next, changed } = rememberSeen(known(), found, t)
    if (changed) {
      list = next
      // A tiny file; awaited so the answer never runs ahead of what is remembered. A failure
      // is said once, not on every probe, and never thrown: the computers that answer are still listed.
      await write().catch(e => {
        if (!failing) console.error(`computers: could not save the list of computers seen (${errText(e)}); a computer that goes offline may not be listed after a restart`)
        failing = true
      })
    }
    const seenAt = new Date(t).toISOString()
    // Whatever found them, an address a computer reported is checked again on its way out.
    const answered = found.filter(p => !hiddenAs(p)).map(({ url, ...p }) => {
      const https = peerUrlFor(url, p.dns)
      return { ...p, ...(https ? { url: https } : {}), self: !!p.self, lastSeen: seenAt }
    })
    // known(), not next: a forget or a hide may have landed while the write was awaited.
    const offline = notAnswering(known(), answered.map(p => p.name)).map(c => ({ ...offlinePeer(c), self: false }))
    const snap = { result: { peers: [...answered, ...offline], hidden: hiddenList() }, at: t }
    cache = snap
    return snap
  }

  const hiddenList = (): HiddenComputer[] =>
    known().filter(c => c.hidden).map(c => ({ name: c.name, ip: c.ip, ...(c.os ? { os: c.os } : {}), lastSeen: c.lastSeen }))

  function refreshOnce(): Promise<{ result: PeersResult; at: number }> {
    // Single-flight: coalesce concurrent refreshes (many views poll at once).
    if (!inFlight) inFlight = probe().finally(() => { inFlight = null })
    return inFlight
  }

  const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  const notSaved = (e: unknown, what: string) => new Error(`could not save the list of computers (${errText(e)}), so ${what}`)

  return {
    async get() {
      if (cache) {
        const age = now() - cache.at
        if (age < PEERS_FRESH_MS) return cache.result // fresh
        if (age < PEERS_STALE_MAX) { void refreshOnce(); return cache.result } // stale → serve now, refresh in bg
        // too old to trust "online" — wait for a real probe
      }
      return (await refreshOnce()).result
    },
    async forget(name) {
      if (cache?.result.peers.some(p => p.reachable && sameName(p.name, name))) return 'online'
      if (!forgetComputer(known(), name).removed) return 'unknown'
      await write(k => forgetComputer(k, name).known).catch(e => { throw notSaved(e, `${name} is not forgotten`) })
      if (cache) cache = { ...cache, result: { peers: cache.result.peers.filter(p => p.reachable || !sameName(p.name, name)), hidden: hiddenList() } }
      return 'forgotten'
    },
    async setHidden(name, hidden) {
      if (!setHidden(known(), name, hidden).found) return 'unknown'
      await write(k => setHidden(k, name, hidden).known).catch(e => { throw notSaved(e, `${name} is ${hidden ? 'not hidden' : 'still hidden'}`) })
      // Hidden: out of the answer at once. Shown again: the next answer probes it afresh.
      if (!hidden) cache = null
      else if (cache) cache = { ...cache, result: { peers: cache.result.peers.filter(p => !hiddenAs(p)), hidden: hiddenList() } }
      return 'done'
    },
    hiddenAs,
    onTailnet: nodeId => (tailnet && now() - tailnet.at < ONLINE_FRESH_MS ? tailnet.online?.get(nodeId) : undefined),
    async setWatch(name, watch) {
      const c = known().find(k => sameName(k.name, name))
      if (!c) return 'unknown'
      if (watch && c.hidden) return 'hidden'
      await write(k => setWatch(k, name, watch).known).catch(e => { throw notSaved(e, `${name} is ${watch ? 'not watched' : 'still watched'}`) })
      return 'done'
    },
    remembered: () => known(),
    async check() {
      if (cache && now() - cache.at < PEERS_FRESH_MS) return cache
      return refreshOnce()
    },
  }
}

/** Remote bots: the computers, the fleet half and the chat proxy, built once per server over one peer list. The daemon shares it with its chat socket. */
export interface RemoteServices {
  computers: ComputerList
  fleet: ReturnType<typeof createRemoteFleet>
  /** What the other computers' bots serve (/api/links?fleet=1). */
  links: ReturnType<typeof createPeerLinks>
  /** What the other computers' bots are working on and have queued (/api/board/work). */
  work: ReturnType<typeof createPeerWork>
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
  const home = opts.seeyouraiHome ?? defaultHarnessHome()
  const computers = createComputerList({
    home,
    find: opts.findComputers ?? (sandboxed ? async () => [] : onStatus => findOnTailnet(peerPort, home, onStatus)),
    now: opts.now,
  })
  // Every call to another computer below goes to one of these: never a hidden one.
  const listed = opts.remotePeers ?? (async (): Promise<RemotePeer[]> => (await computers.get()).peers)
  const peers = async (): Promise<RemotePeer[]> => (await listed()).filter(p => !computers.hiddenAs(p))
  return {
    computers,
    fleet: createRemoteFleet({ peers, hidden: host => !!computers.hiddenAs({ name: host }), fetch: opts.remoteFetch }),
    links: createPeerLinks({ peers, fetch: opts.remoteFetch }),
    work: createPeerWork({ peers, fetch: opts.remoteFetch }),
    proxy: createRemoteChatProxy({
      resolvePeer: async host => {
        const hidden = computers.hiddenAs({ name: host })
        if (hidden) throw new HiddenComputerError(hidden.name)
        return findPeer(host, await peers())
      },
      fetch: opts.remoteFetch,
    }),
  }
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

/**
 * The refusal for a call IN from a hidden computer, or null. Hide is both ways for this
 * computer: it neither contacts a hidden one nor takes its calls (mail, discovery's
 * identity question, its fleet list, chat), until it is un-hidden. The hidden computer is
 * not told it is hidden; it only sees the refusal.
 *
 * Today every computer found on the tailnet is let in, so a hidden one is the only kind
 * refused; a future allow-list or deny-list mode would refuse whatever does not match it.
 *
 * Only another daemon's calls (host-credential.ts hostRoute, said by its call header; a mail
 * delivery always is one), so a person browsing from that computer still reaches the
 * dashboard. Matched (hiddenIn, the one check) on the caller's tailnet address and the
 * names the sign-in gate found for it, which it cannot choose, or on the host a mail's
 * `from` claims.
 */
export async function refuseHiddenCaller(
  req: Request, url: URL, ctx: RouteCtx, hiddenAs: (ref: ComputerRef) => KnownComputer | undefined,
): Promise<Response | null> {
  const route = hostRoute(req.method, url)
  if (!route || (route !== 'mail' && !isHostCall(req))) return null
  const refs: ComputerRef[] = []
  const ip = normalizeIp(ctx.peerIp)
  if (ip && !isLoopback(ip)) refs.push({ ip })
  if (ctx.via === 'host' && ctx.host) refs.push({ name: ctx.host.name }, ...ctx.host.aliases.map(a => (IPV4.test(a) ? { ip: a } : { name: a })))
  if (route === 'mail') {
    const from = ((await req.clone().json().catch(() => null)) as { from?: unknown } | null)?.from
    const claimed = typeof from === 'string' && from.includes('@') ? from.slice(from.indexOf('@') + 1) : ''
    if (claimed) refs.push(IPV4.test(claimed) ? { ip: claimed } : { name: claimed })
  }
  const hidden = refs.map(hiddenAs).find(Boolean)
  if (!hidden) return null
  const what = route === 'mail' ? 'its mail' : 'its calls'
  return no(`this computer has hidden ${hidden.name}, so it does not take ${what}; unhide it on this computer's Machines page (Computers → Hidden) to receive ${what} again`, 403)
}
