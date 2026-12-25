// WHICH OTHER HOST IS THIS? For machine callers, which cannot type a PIN.
//
// Another seeyourai host reaches this one over the tailnet, and the local
// Tailscale can say which machine a tailnet address is right now (`whois`). That
// plus a list (`seeyourai auth hosts add <name>`, kept as the machine's stable
// node id) is the whole credential: nothing to copy to the other host, nothing to
// leak, and removing the line ends it.
//
// It says which MACHINE, not which program: anything running on a listed host,
// as any user there, passes. That is why it opens only `hostRoute` below.

import { isIP } from 'node:net'
import { execGroup } from '../lib/core/proc.ts'
import { tailscaleCommand } from '../lib/system/tailscale.ts'
import { UNVERIFIED } from '../lib/core/unverified.ts'
import { normalizeIp } from './peer-access.ts'
import { updateAuth, type ListedHost } from './auth-store.ts'

export { UNVERIFIED }

export type TailnetNode = {
  nodeId: string; userId: string; tagged: boolean; name: string; hostname: string; ips: string[]
  /** The Tailscale account's login name, when Tailscale gives it (shown to the owner, never trusted for anything). */
  login?: string
  /** True when the node is in this tailnet only by sharing (shared in from another tailnet, or a sharee's node): never a worker. */
  shared?: true
}

export type HostVerdict =
  | { kind: 'listed'; name: string; aliases: string[]; chat: boolean; nodeId?: string }
  /** This very machine, dialling its own tailnet address. */
  | { kind: 'self'; name: string }
  /** The owner's own machine, not on the list (`nodeId` and `aliases` say which, for mail-trust.ts). */
  | { kind: 'unlisted'; name: string; nodeId?: string; aliases?: string[] }
  /** Not on the tailnet, somebody else's, or Tailscale could not say. */
  | { kind: 'unknown' }

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const label = (v: unknown): string => {
  const s = str(v).split('.')[0]!.toLowerCase()
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(s) ? s : ''
}
/** A machine name as Tailscale's short name: lower case, one DNS label; '' when it is not one. */
export const hostLabel = (v: unknown): string => label(v)
const bare = (a: unknown): string => str(a).split('/')[0]!

/** `tailscale whois --json <ip>`. */
export function nodeFromWhois(raw: unknown): TailnetNode | null {
  const r = raw as { Node?: Record<string, unknown>; UserProfile?: { LoginName?: unknown } } | null
  const n = r?.Node
  if (!n || !str(n.StableID) || typeof n.User !== 'number') return null
  const login = loginOf(r?.UserProfile?.LoginName)
  return {
    nodeId: str(n.StableID), userId: String(n.User), tagged: Array.isArray(n.Tags) && n.Tags.length > 0,
    name: label(n.Name) || label(n.ComputedName), hostname: label((n.Hostinfo as { Hostname?: unknown } | undefined)?.Hostname),
    ips: Array.isArray(n.Addresses) ? n.Addresses.map(bare) : [],
    ...(login ? { login } : {}),
    // Sharer: the user who shared this node in, when that is not its owner (a node from another tailnet).
    ...(typeof n.Sharer === 'number' && n.Sharer !== 0 ? { shared: true as const } : {}),
  }
}

/** A login name as shown to the owner: printable, one line, at most 120 characters; '' when there is none. */
const loginOf = (v: unknown): string => str(v).replace(/[^\x20-\x7e]/g, '').trim().slice(0, 120)

/** One entry of `tailscale status --json` (Self, or a Peer). */
export function nodeFromStatus(raw: unknown, users?: Record<string, unknown>): TailnetNode | null {
  const n = raw as Record<string, unknown> | null
  if (!n || typeof n !== 'object' || !str(n.ID) || typeof n.UserID !== 'number') return null
  const login = loginOf((users?.[String(n.UserID)] as { LoginName?: unknown } | undefined)?.LoginName)
  return {
    nodeId: str(n.ID), userId: String(n.UserID), tagged: Array.isArray(n.Tags) && n.Tags.length > 0,
    name: label(n.DNSName) || label(n.HostName), hostname: label(n.HostName),
    ips: Array.isArray(n.TailscaleIPs) ? n.TailscaleIPs.map(bare) : [],
    ...(login ? { login } : {}),
    // ShareeNode: a node of someone this tailnet shared a machine with; it is not a member of this tailnet.
    ...(n.ShareeNode === true ? { shared: true as const } : {}),
  }
}

export interface Tailnet {
  whois(ip: string): Promise<TailnetNode | null>
  status(): Promise<{ self: TailnetNode; peers: TailnetNode[] } | null>
}

/** The local Tailscale. Read-only commands; never run by the test suite. */
export const localTailnet: Tailnet = {
  async whois(ip) {
    return nodeFromWhois(await tailscaleJson(['whois', '--json', ip]))
  },
  async status() {
    const raw = (await tailscaleJson(['status', '--json'])) as { Self?: unknown; Peer?: Record<string, unknown>; User?: Record<string, unknown> } | null
    const users = raw?.User && typeof raw.User === 'object' ? raw.User : undefined
    const self = nodeFromStatus(raw?.Self, users)
    return self ? { self, peers: Object.values(raw?.Peer ?? {}).map(p => nodeFromStatus(p, users)).filter((n): n is TailnetNode => !!n) } : null
  },
}

/**
 * A read-only question to the local Tailscale; null when it cannot say. Run as its own process group, so the
 * timeout really ends it: on macOS `tailscale` is often a shell script that starts the app's binary without
 * exec, and killing the script alone left that binary holding the output open, so the call waited as long as it did.
 */
export async function tailscaleJson(args: string[]): Promise<unknown> {
  const ts = process.env.SEEYOURAI_TEST_SANDBOX ? null : tailscaleCommand()
  if (!ts) return null
  const r = await execGroup([...ts, ...args], { timeoutMs: 3000 })
  if (r.code !== 0) return null
  try { return JSON.parse(r.stdout) } catch { return null }
}

/** Which machine holds this tailnet address, and its full DNS name; null when Tailscale cannot say or it has none. */
export async function tailnetNameAt(ip: string): Promise<{ nodeId: string; dns: string } | null> {
  const raw = await tailscaleJson(['whois', '--json', ip])
  const node = nodeFromWhois(raw)
  const dns = str((raw as { Node?: { Name?: unknown } } | null)?.Node?.Name).toLowerCase().replace(/\.$/, '')
  return node && node.ips.includes(ip) && dns.includes('.') ? { nodeId: node.nodeId, dns } : null
}

/** Same person's machine? A tagged one belongs to no person, and all tagged ones share one user id, so never. */
export const sameOwner = (a: TailnetNode, b: TailnetNode): boolean => !a.tagged && !b.tagged && a.userId === b.userId

export type HostVerifier = (ip: string | null | undefined, listed: readonly ListedHost[]) => Promise<HostVerdict>

/**
 * Who holds a tailnet address, beside this machine's own node; null when not the same owner's, or Tailscale cannot say.
 * `otherAccount` is set only on an identifier made with `otherAccounts` (worker traffic, workers/worker-approvals.ts):
 * then a machine on ANOTHER person's Tailscale account in this same tailnet may be answered too, when that predicate says so.
 */
export type NodeIdentifier = (ip: string | null | undefined) => Promise<{ node: TailnetNode; me: TailnetNode; otherAccount?: true } | null>

/**
 * Another person's machine on this same tailnet, as far as Tailscale can say: neither machine tagged, a different user,
 * and the machine a full member of this tailnet (not shared in from another one, nor a sharee's node). Both what `whois`
 * says and its entry in `status` are checked, as either alone can miss a shared node.
 */
export function otherAccountPeer(node: TailnetNode, st: { self: TailnetNode; peers: TailnetNode[] } | null): boolean {
  if (!st || node.tagged || st.self.tagged || node.shared || node.userId === st.self.userId || node.nodeId === st.self.nodeId) return false
  const peer = st.peers.find(p => p.nodeId === node.nodeId)
  return !!peer && !peer.tagged && !peer.shared && peer.userId === node.userId
}

/** Answers are kept for a minute: an address can move to another machine, but not that often. */
export function createNodeIdentifier(net: Tailnet = localTailnet, o: { ttlMs?: number; now?: () => number; otherAccounts?: (node: TailnetNode) => boolean | Promise<boolean> } = {}): NodeIdentifier {
  const ttl = o.ttlMs ?? 60_000
  const now = o.now ?? Date.now
  const nodes = new Map<string, { at: number; node: Promise<TailnetNode | null> }>()
  let status: { at: number; st: Promise<{ self: TailnetNode; peers: TailnetNode[] } | null> } | null = null
  return async rawIp => {
    const ip = normalizeIp(rawIp)
    if (!ip || !isIP(ip)) return null
    const t = now()
    let hit = nodes.get(ip)
    if (!hit || t - hit.at > ttl) {
      if (nodes.size > 500) nodes.clear()
      nodes.set(ip, (hit = { at: t, node: net.whois(ip).catch(() => null) }))
    }
    if (!status || t - status.at > ttl) status = { at: t, st: net.status().catch(() => null) }
    const [node, st] = await Promise.all([hit.node, status.st])
    const me = st?.self ?? null
    // The address must be one that node holds, not one it merely routes for.
    if (!node || !me || !node.ips.includes(ip)) return null
    if (sameOwner(node, me)) return { node, me }
    // Asked on every call, never cached: an approval taken back counts at once.
    if (o.otherAccounts && otherAccountPeer(node, st) && await o.otherAccounts(node)) return { node, me, otherAccount: true }
    return null
  }
}

export function createHostVerifier(net: Tailnet = localTailnet, o: { ttlMs?: number; now?: () => number } = {}): HostVerifier {
  const identify = createNodeIdentifier(net, o)
  return async (rawIp, listed) => {
    const who = await identify(rawIp)
    if (!who) return { kind: 'unknown' }
    const { node, me } = who
    if (node.nodeId === me.nodeId) return { kind: 'self', name: me.name || UNVERIFIED }
    const entry = listed.find(h => h.nodeId === node.nodeId && label(h.name) && label(h.name) !== UNVERIFIED)
    const aliases = [node.name, node.hostname, ...node.ips].filter(Boolean)
    if (!entry) return { kind: 'unlisted', name: node.name, nodeId: node.nodeId, aliases }
    // The name it was listed under, so a renamed machine cannot become another one.
    return { kind: 'listed', name: entry.name, aliases, chat: entry.chat === true, nodeId: node.nodeId }
  }
}

/** The machine a name in `auth hosts add <name>` means, or why not. */
export async function findHost(name: string, net: Tailnet = localTailnet): Promise<{ node: TailnetNode } | { error: string }> {
  const want = name.trim().toLowerCase()
  if (!label(want) || label(want) === UNVERIFIED) return { error: `'${name}' is not a host name` }
  const st = await net.status()
  if (!st) return { error: 'Tailscale is not running here, so no other host can be recognised' }
  const all = st.peers.filter(p => p.name === label(want))
  if (all.length !== 1) return { error: `no single machine named '${want}' on this tailnet (see: tailscale status)` }
  const node = all[0]!
  if (st.self.tagged) return { error: 'this machine is tagged in Tailscale, so it has no owner another one could share' }
  if (node.tagged) return { error: `'${want}' is tagged in Tailscale, so it has no owner; only an untagged machine can be listed` }
  if (!sameOwner(node, st.self)) return { error: `'${want}' belongs to someone else` }
  return { node }
}

const SEG = '[A-Za-z0-9._-]+'
const CHAT: [methods: string[], re: RegExp][] = [
  [['GET', 'POST'], new RegExp(`^/api/chat/${SEG}/threads$`)],
  [['GET'], new RegExp(`^/api/chat/${SEG}/threads/${SEG}$`)],
  [['POST'], new RegExp(`^/api/chat/${SEG}/threads/${SEG}/(send|attach|react|edit|delete)$`)],
  [['GET'], new RegExp(`^/api/chat/${SEG}/attachments/${SEG}$`)],
  // What the bot did on Telegram, mail and schedules (read-only), for the other host's Chat tab.
  [['GET'], new RegExp(`^/api/bot/${SEG}/activity$`)],
  // The bot's board and its log of card changes (read-only), for the other host's Board tab.
  [['GET'], new RegExp(`^/api/bot/${SEG}/board$`)],
  [['GET'], new RegExp(`^/api/bot/${SEG}/board/feed$`)],
]

/**
 * Reads of the whole computer that another computer may make for ONE bot (`?bot=<name>`, a plain
 * name), for its read-only Schedules and Activity tabs: the days ahead, did they run, and the
 * activity log. Without `?bot=` they stay the person's.
 */
const ONE_BOT_READS = new Set(['/api/calendar', '/api/schedules/runs', '/api/activity'])
const BOT_PARAM = /^[A-Za-z0-9._-]{1,64}$/
/** The still of a bot's own avatar: the picture the other host's pages draw for it, as public as its listing. */
const STILL = new RegExp(`^/api/bot/${SEG}/avatar-still$`)

/**
 * The machine routes: exactly what another computer's daemon calls (mail/routes.ts,
 * discover, computers/peers). A bot name with an `@` is not one of them, so a
 * listed host cannot use this one to reach a third. 'describe' routes are what a listed host's
 * pages show of this one (its bots and their pictures). 'chat' routes need a host listed
 * with `--chat` (gate.ts): its web chats, its bots' activity on their other channels, and, read
 * only, each bot's board, schedules and activity log.
 */
export function hostRoute(method: string, url: URL): 'mail' | 'describe' | 'chat' | null {
  const p = url.pathname
  if (p === '/api/mail') return method === 'POST' ? 'mail' : null
  if (p === '/api/identity') return method === 'GET' ? 'describe' : null
  if (p === '/api/ai-setup') return method === 'GET' && !url.searchParams.has('computer') ? 'describe' : null
  if (p === '/api/computer/insights') return method === 'GET' && !url.searchParams.has('computer') ? 'describe' : null
  if (p === '/api/links') return method === 'GET' && url.searchParams.get('local') === '1' && !url.searchParams.has('bot') ? 'describe' : null
  if (p === '/api/board/work') return method === 'GET' && url.searchParams.get('local') === '1' ? 'describe' : null
  if (p === '/api/fleet') return method === 'GET' && url.searchParams.get('local') === '1' ? 'describe' : null
  if (STILL.test(p)) return method === 'GET' ? 'describe' : null
  if (ONE_BOT_READS.has(p)) return method === 'GET' && BOT_PARAM.test(url.searchParams.get('bot') ?? '') ? 'chat' : null
  return CHAT.some(([methods, re]) => methods.includes(method) && re.test(p)) ? 'chat' : null
}

/**
 * Sent by every call one seeyourai daemon makes to another. A web page cannot
 * add it to a request to another site without being let (CORS, which we never
 * answer), and a browser's own navigations and images cannot carry it at all; Origin
 * and Sec-Fetch alone would not do, as over http a plain GET has neither.
 */
export const HOST_CALL = { 'x-seeyourai-call': 'host' } as const

/**
 * One daemon calling another, as far as the request itself can say. Daemons dial
 * addresses; a name in Host could be a page's own, pointed at us after it loaded.
 */
export const isHostCall = (req: Request): boolean =>
  isIP((req.headers.get('host') ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '')) !== 0 && req.headers.get('x-seeyourai-call') === 'host' && !req.headers.has('origin') && ![...req.headers.keys()].some(h => h.startsWith('sec-fetch-'))

/**
 * List a machine (`seeyourai auth hosts add`, and the dashboard's Add computer): found on the owner's tailnet by
 * name, kept as its node id. One place, so the terminal and the page cannot drift. Whether the caller may do this
 * is the caller's to check.
 */
export async function addListedHost(dir: string, name: string, o: { chat?: boolean; tailnet?: Tailnet; now?: number } = {}): Promise<{ host: ListedHost } | { error: string }> {
  const r = await findHost(name, o.tailnet ?? localTailnet)
  if ('error' in r) return r
  const n = r.node
  const host: ListedHost = { name: n.name, nodeId: n.nodeId, addedAt: o.now ?? Date.now(), ...(o.chat ? { chat: true } : {}) }
  await updateAuth(dir, s => ({ ...s, hosts: [...s.hosts.filter(h => h.nodeId !== n.nodeId && h.name !== n.name), host] }))
  return { host }
}

/** Take a machine off the list: whether it was there. */
export async function removeListedHost(dir: string, name: string): Promise<boolean> {
  const gone = name.trim().toLowerCase()
  let there = false
  await updateAuth(dir, s => {
    const hosts = s.hosts.filter(h => h.name !== gone)
    there = hosts.length !== s.hosts.length
    return there ? { ...s, hosts } : null
  })
  return there
}

/** The owner's own tailnet machines that are not listed yet: what the Add computer box suggests. [] when Tailscale cannot say. */
export async function unlistedHosts(listed: readonly ListedHost[], net: Tailnet = localTailnet): Promise<string[]> {
  const st = await net.status()
  if (!st || st.self.tagged) return []
  const have = new Set(listed.map(h => h.nodeId))
  return st.peers.filter(p => !p.tagged && sameOwner(p, st.self) && !have.has(p.nodeId) && label(p.name) && label(p.name) !== UNVERIFIED).map(p => p.name).sort()
}
