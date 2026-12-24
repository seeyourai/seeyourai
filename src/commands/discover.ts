// `seeyourai discover` — find other seeyourai daemons reachable from this
// machine, with NO central registry. Two sources of candidate hosts:
//
//   1. The tailnet (preferred): `tailscale status --json` already enumerates
//      every node you own, with stable 100.x IPs and MagicDNS names. That IS a
//      discovery+naming fabric — we just probe each peer's /healthz.
//   2. A LAN /24 sweep (fallback): when Tailscale isn't present, derive the
//      local subnet and probe every host on :PORT.
//
// A host counts as a seeyourai instance iff GET /healthz returns
// {"service":"seeyourai"} — the same self-identifying probe the daemon serves
// (see daemon.ts). Everything network-touching lives in discover(); the parsing
// (parseTailscaleStatus) is pure so it can be unit-tested without a tailnet.

import { HOST_CALL, peerUrlFor } from '../access/index.ts'
import { execCapture } from '../lib/core/proc.ts'
import { tailscaleCommand } from '../lib/system/tailscale.ts'
import { DEFAULT_PORT } from '../service/index.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { hiddenIn, notAnswering, readKnownComputers, type KnownComputer } from '../lib/system/known-computers.ts'
import { ago } from '../lib/core/ago.ts'
import { COMPUTER_ID_RE } from '../lib/system/computer-id.ts'

/** A candidate host to probe, before we know if it runs seeyourai. */
export interface PeerNode {
  /** Short, human name — MagicDNS label if available, else the device hostname. */
  name: string
  /** IPv4 address to reach it on (tailnet 100.x, or LAN). */
  ip: string
  os: string
  /** Its full tailnet (MagicDNS) name from Tailscale, lower case, no trailing dot; absent when Tailscale gave none. */
  dns?: string
  /** Tailscale's stable node id: the same machine under any name, so a worker enrolled from it can be told from another computer of the same name. */
  nodeId?: string
  /** Tailscale's own view of whether the node is up (unknown for LAN scan). */
  online?: boolean
  /** Why `auth hosts add` would refuse the two of them, as this computer's Tailscale sees it; absent when it would not (or for a LAN scan). */
  cannotList?: 'other-account' | 'tagged'
}

/**
 * Why a computer that answers gave this one no identity, so no agents: it requires sign-in and has not listed this
 * computer; it cannot list it (another person's Tailscale account, or one of the two is tagged); or anything else
 * (an older version, a timeout). A fixed word of ours, never the other computer's own text.
 */
export type NotSharing = 'not-listed' | 'other-account' | 'tagged' | 'no-answer'

/** The result of probing a PeerNode's /healthz. */
export interface DiscoverResult extends PeerNode {
  port: number
  /** True iff /healthz answered with service === 'seeyourai'. */
  reachable: boolean
  /** Reported daemon version, when reachable. */
  version?: string
  /** Round-trip time of the probe, ms. */
  rttMs?: number
}

// The first label of a MagicDNS name ("alphabot.tailnet.ts.net" -> "alphabot")
// is the friendly name people actually use; fall back to the raw device HostName.
function shortName(node: { DNSName?: string; HostName?: string }): string {
  const dns = (node.DNSName ?? '').split('.')[0]
  return dns || node.HostName || '?'
}

function firstV4(ips: unknown): string | undefined {
  if (!Array.isArray(ips)) return undefined
  return ips.find((ip): ip is string => typeof ip === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip))
}

// Turn parsed `tailscale status --json` into candidate nodes. Includes Self so a
// node can see its own daemon in the list. Nodes without an IPv4 (v6-only) are
// dropped — we probe over IPv4. Pure: takes the already-parsed object.
export function parseTailscaleStatus(raw: unknown): PeerNode[] {
  if (!raw || typeof raw !== 'object') return []
  const obj = raw as { Self?: unknown; Peer?: Record<string, unknown> }
  const rawNodes: unknown[] = []
  if (obj.Self) rawNodes.push(obj.Self)
  if (obj.Peer && typeof obj.Peer === 'object') rawNodes.push(...Object.values(obj.Peer))

  type Owned = { UserID?: unknown; Tags?: unknown }
  const tagged = (n: Owned) => Array.isArray(n.Tags) && n.Tags.length > 0
  const self = obj.Self && typeof obj.Self === 'object' ? (obj.Self as Owned) : undefined
  const cannotList = (n: Owned): PeerNode['cannotList'] => {
    if (!self || n === self) return undefined
    if (tagged(self) || tagged(n)) return 'tagged'
    return typeof self.UserID === 'number' && typeof n.UserID === 'number' && n.UserID !== self.UserID ? 'other-account' : undefined
  }

  const nodes: PeerNode[] = []
  for (const n of rawNodes) {
    if (!n || typeof n !== 'object') continue
    const node = n as { ID?: string; HostName?: string; DNSName?: string; TailscaleIPs?: unknown; OS?: string; Online?: boolean } & Owned
    const ip = firstV4(node.TailscaleIPs)
    if (!ip) continue
    const dns = (node.DNSName ?? '').toLowerCase().replace(/\.$/, '')
    const no = cannotList(node)
    nodes.push({ name: shortName(node), ip, os: node.OS ?? '?', ...(dns ? { dns } : {}), ...(typeof node.ID === 'string' && node.ID ? { nodeId: node.ID } : {}), online: node.Online, ...(no ? { cannotList: no } : {}) })
  }
  return nodes
}

/**
 * Which machines (by stable node id) a `tailscale status --json` answer lists online. Null when it cannot say: this
 * computer is not online itself, so it would see every other one as off.
 */
export function onlineByNode(raw: unknown): Map<string, boolean> | null {
  const obj = raw as { Self?: { Online?: unknown }; Peer?: Record<string, unknown> } | null
  if (!obj?.Self || obj.Self.Online === false) return null
  const out = new Map<string, boolean>()
  for (const n of Object.values(obj.Peer ?? {})) {
    const { ID, Online } = (n ?? {}) as { ID?: unknown; Online?: unknown }
    if (typeof ID === 'string' && ID && typeof Online === 'boolean') out.set(ID, Online)
  }
  return out
}

// Probe one host's /healthz. Never throws — an unreachable or non-seeyourai
// host just comes back reachable:false, so the caller can probe the whole
// tailnet concurrently and filter.
async function probe(node: PeerNode, port: number, timeoutMs: number): Promise<DiscoverResult> {
  const started = performance.now()
  try {
    const res = await fetch(`http://${node.ip}:${port}/healthz`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    const rttMs = Math.round(performance.now() - started)
    if (!res.ok) return { ...node, port, reachable: false, rttMs }
    const body = (await res.json()) as { service?: string; version?: string }
    if (body?.service !== 'seeyourai') return { ...node, port, reachable: false, rttMs }
    return { ...node, port, reachable: true, version: body.version, rttMs }
  } catch {
    return { ...node, port, reachable: false }
  }
}

export interface DiscoverOpts {
  /** Daemon port to probe (default DEFAULT_PORT). */
  port?: number
  /** Per-host probe timeout, ms. */
  timeoutMs?: number
  /** Include hosts that answered but aren't seeyourai / didn't answer. */
  includeUnreachable?: boolean
  /** The seeyourai home whose hidden computers are never probed (known-computers.ts); default this user's. */
  seeyouraiHome?: string
  /** The candidates to probe; default the tailnet's. Injectable so tests never touch it. */
  nodes?: () => Promise<PeerNode[]>
  /** Given each `tailscale status --json` answer the default candidates are read from, parsed. */
  onStatus?: (raw: unknown) => void
}

/** The tailnet's nodes, from `tailscale status --json`; none when Tailscale is not here. */
async function tailnetNodes(onStatus?: (raw: unknown) => void): Promise<PeerNode[]> {
  const ts = tailscaleCommand()
  if (!ts) return []
  const res = await execCapture([...ts, 'status', '--json'])
  if (res.code !== 0 || !res.stdout) return []
  try {
    const raw = JSON.parse(res.stdout) as unknown
    onStatus?.(raw)
    return parseTailscaleStatus(raw)
  } catch {
    return []
  }
}

// Enumerate the tailnet (via `tailscale status --json`) and probe each node's
// /healthz concurrently. Returns seeyourai instances; with includeUnreachable
// it returns every tailnet node and its probe result. Returns [] (not an error)
// when Tailscale isn't installed — callers can then fall back to a LAN scan.
// A computer hidden in the seeyourai home is not probed, and not in the result.
export async function discover(opts: DiscoverOpts = {}): Promise<DiscoverResult[]> {
  const port = opts.port ?? DEFAULT_PORT
  const timeoutMs = opts.timeoutMs ?? 1500
  const known = readKnownComputers(opts.seeyouraiHome ?? defaultHarnessHome())
  const nodes = (await (opts.nodes ?? (() => tailnetNodes(opts.onStatus)))()).filter(n => !hiddenIn(known, n))
  const results = await Promise.all(nodes.map(n => probe(n, port, timeoutMs)))
  const found = opts.includeUnreachable ? results : results.filter(r => r.reachable)
  // Reachable first, then by name, for a stable readable table.
  return found.sort((a, b) => Number(b.reachable) - Number(a.reachable) || a.name.localeCompare(b.name))
}

// --- rich peer metadata (for the dashboard) ---------------------------------
// /healthz proves liveness; /api/identity carries the full picture a peer wants
// to advertise — its LAN + Tailscale IPs, OS, version, and the bots it hosts.

export interface PeerBot {
  name: string
  status: string
  /** The version its watchdog started from, and a binary or a checkout (absent from an older computer). Never a path. */
  startedVersion?: string
  startedKind?: 'binary' | 'source'
}

export interface PeerIdentity {
  service?: string
  /** Its permanent computer ID (lib/system/computer-id.ts); absent on an older daemon. */
  computerId?: string
  version?: string
  os?: string
  hostname?: string
  lanIp?: string
  tailscaleIp?: string
  port?: number
  bots?: PeerBot[]
  /** The https address of its dashboard (absent on an older daemon, or one with no certificate). Untrusted: see peer-url.ts. */
  url?: string
}

/** A discovered instance plus whatever /api/identity told us about it. */
export interface PeerRecord extends DiscoverResult {
  self?: boolean
  /** Its permanent computer ID, as it reported it; never changes when the computer is renamed. Absent on an older daemon. */
  computerId?: string
  hostname?: string
  lanIp?: string
  bots?: PeerBot[]
  /** Its dashboard's https address, as it reported it and as peer-url.ts accepts it. */
  url?: string
  /** ISO time it last answered: now for one that just did. */
  lastSeen?: string
  /** Set on a computer that answers but gave no identity (so no `bots`): why. */
  notSharing?: NotSharing
}

/**
 * A remembered computer that did not answer (lib/system/known-computers.ts), in the
 * shape of a discovered one: reachable and online false, its last-known bots marked
 * 'offline', and when it was last seen. The one way an offline computer is described.
 */
export function offlinePeer(c: KnownComputer): PeerRecord {
  return {
    name: c.name,
    ip: c.ip,
    os: c.os ?? '?',
    port: c.port,
    online: false,
    reachable: false,
    ...(c.hostname ? { hostname: c.hostname } : {}),
    ...(c.version ? { version: c.version } : {}),
    ...(c.nodeId ? { nodeId: c.nodeId } : {}),
    bots: c.bots.map(b => ({ name: b.name, status: 'offline' })),
    lastSeen: c.lastSeen,
  }
}

// Ask a reachable host to describe itself. Returns 'refused' when it wants a sign-in
// this computer has not got (401), and null (not throw) when the
// host is an older daemon without /api/identity, so enrichment degrades to the
// /healthz-level data instead of dropping the peer.
// A host that answers but will not tell us about itself would otherwise just
// lose its bots here without a word. Once, until it answers again.
const refused = new Set<string>()
async function sayRefused(ip: string, port: number, res: Response): Promise<void> {
  const key = `${ip}:${port}`
  if (refused.has(key)) return
  refused.add(key)
  const why = await res.json().then(b => String((b as { error?: unknown } | null)?.error ?? ''), () => '')
  console.error(`discover: ${key} refuses this computer (HTTP ${res.status})${why ? `: ${why.replace(/[^\x20-\x7e]/g, ' ').slice(0, 300)}` : ''}`)
}

export async function fetchIdentity(ip: string, port: number, timeoutMs: number): Promise<PeerIdentity | 'refused' | null> {
  try {
    const res = await fetch(`http://${ip}:${port}/api/identity`, { signal: AbortSignal.timeout(timeoutMs), headers: HOST_CALL })
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) await sayRefused(ip, port, res)
      // Only 401 is about the list; a 403 is the other's network rules, which listing would not change.
      return res.status === 401 ? 'refused' : null
    }
    refused.delete(`${ip}:${port}`)
    const body = (await res.json()) as PeerIdentity
    return body?.service === 'seeyourai' ? body : null
  } catch {
    return null
  }
}

// discover() + a second /api/identity round-trip per reachable host, so callers
// (the dashboard's /api/peers) get LAN IP + hosted-bot metadata, not just the
// liveness/version from /healthz. Unreachable hosts pass through untouched.
export async function discoverPeers(opts: DiscoverOpts = {}): Promise<PeerRecord[]> {
  const port = opts.port ?? DEFAULT_PORT
  const timeoutMs = opts.timeoutMs ?? 1500
  const base = await discover({ ...opts, port, timeoutMs })
  return Promise.all(
    base.map(async ({ cannotList, ...r }): Promise<PeerRecord> => {
      if (!r.reachable) return r
      const id = await fetchIdentity(r.ip, port, timeoutMs)
      if (id === 'refused') return { ...r, notSharing: cannotList ?? 'not-listed' }
      if (!id) return { ...r, notSharing: 'no-answer' }
      // Held to the name Tailscale gave this very computer (this one's own, for the self entry).
      const url = peerUrlFor(id.url, r.dns)
      return { ...r, ...(typeof id.computerId === 'string' && COMPUTER_ID_RE.test(id.computerId) ? { computerId: id.computerId } : {}), hostname: id.hostname, lanIp: id.lanIp, bots: id.bots, version: id.version ?? r.version, ...(url ? { url } : {}) }
    }),
  )
}

// Render results as an aligned text table. Kept separate from discover() so the
// CLI can also emit --json straight from the structured results.
// A row with `lastSeen` that is not reachable is a remembered computer (offlinePeer).
// `hidden` names the computers hidden here, which discovery left alone.
export function formatDiscoverText(results: PeerRecord[], port: number, now = Date.now(), hidden: readonly string[] = []): string {
  const hid = hidden.length ? `\n${hidden.length} hidden, not contacted: ${hidden.join(', ')} (unhide on the dashboard's Machines page)` : ''
  if (!results.length) {
    return `no seeyourai instances found (probed :${port} across the tailnet)${hid}\n`
  }
  const rows = results.map(r => ({
    status: r.reachable ? '● up' : (r.online === false ? '○ offline' : '· no daemon'),
    name: r.name,
    url: `http://${r.ip}:${r.port}/`,
    os: r.os,
    detail: r.reachable
      ? `v${r.version ?? '?'} · ${r.rttMs ?? '?'}ms`
      : r.lastSeen ? `last seen ${ago(now - Date.parse(r.lastSeen))}${r.bots?.length ? ` · had ${r.bots.map(b => b.name).join(', ')}` : ''}` : '',
  }))
  const w = (k: keyof (typeof rows)[number]) => Math.max(...rows.map(row => row[k].length))
  const ws = w('status'), wn = w('name'), wu = w('url'), wo = w('os')
  const lines = rows.map(
    r => `${r.status.padEnd(ws)}  ${r.name.padEnd(wn)}  ${r.url.padEnd(wu)}  ${r.os.padEnd(wo)}  ${r.detail}`.trimEnd(),
  )
  const up = results.filter(r => r.reachable).length
  const gone = results.filter(r => !r.reachable && r.lastSeen).length
  const tail = gone ? ` · ${gone} computer${gone === 1 ? '' : 's'} seen before not answering (forget one on the dashboard's Machines page)` : ''
  return `${lines.join('\n')}\n\n${up} seeyourai instance${up === 1 ? '' : 's'} up on :${port}${tail}${hid}\n`
}

/**
 * `results` with every remembered computer (in `home`) that did not answer added as
 * offline, after the ones that did. A row --all already lists for a remembered computer
 * is replaced by the remembered one, which says when it was last seen.
 */
export function withRemembered(results: DiscoverResult[], home: string): PeerRecord[] {
  const offline = notAnswering(readKnownComputers(home), results.filter(r => r.reachable).map(r => r.name)).map(offlinePeer)
  const isOffline = new Set(offline.map(o => o.name.toLowerCase()))
  return [...results.filter(r => !isOffline.has(r.name.toLowerCase())), ...offline]
}
