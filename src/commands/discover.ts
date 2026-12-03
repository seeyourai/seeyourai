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

import { HOST_CALL } from '../lib/access/host-credential.ts'
import { execCapture, commandExists } from '../lib/system/proc.ts'
import { DEFAULT_PORT } from '../lib/system/daemon-unit.ts'

/** A candidate host to probe, before we know if it runs seeyourai. */
export interface PeerNode {
  /** Short, human name — MagicDNS label if available, else the device hostname. */
  name: string
  /** IPv4 address to reach it on (tailnet 100.x, or LAN). */
  ip: string
  os: string
  /** Tailscale's own view of whether the node is up (unknown for LAN scan). */
  online?: boolean
}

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

  const nodes: PeerNode[] = []
  for (const n of rawNodes) {
    if (!n || typeof n !== 'object') continue
    const node = n as { HostName?: string; DNSName?: string; TailscaleIPs?: unknown; OS?: string; Online?: boolean }
    const ip = firstV4(node.TailscaleIPs)
    if (!ip) continue
    nodes.push({ name: shortName(node), ip, os: node.OS ?? '?', online: node.Online })
  }
  return nodes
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
}

// Enumerate the tailnet (via `tailscale status --json`) and probe each node's
// /healthz concurrently. Returns seeyourai instances; with includeUnreachable
// it returns every tailnet node and its probe result. Returns [] (not an error)
// when Tailscale isn't installed — callers can then fall back to a LAN scan.
export async function discover(opts: DiscoverOpts = {}): Promise<DiscoverResult[]> {
  const port = opts.port ?? DEFAULT_PORT
  const timeoutMs = opts.timeoutMs ?? 1500
  if (!commandExists('tailscale')) return []

  const res = await execCapture(['tailscale', 'status', '--json'])
  if (res.code !== 0 || !res.stdout) return []

  let parsed: unknown
  try {
    parsed = JSON.parse(res.stdout)
  } catch {
    return []
  }

  const nodes = parseTailscaleStatus(parsed)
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
}

export interface PeerIdentity {
  service?: string
  version?: string
  os?: string
  hostname?: string
  lanIp?: string
  tailscaleIp?: string
  port?: number
  bots?: PeerBot[]
}

/** A discovered instance plus whatever /api/identity told us about it. */
export interface PeerRecord extends DiscoverResult {
  self?: boolean
  hostname?: string
  lanIp?: string
  bots?: PeerBot[]
}

// Ask a reachable host to describe itself. Returns null (not throw) when the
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
  console.error(`discover: ${key} refuses this host (HTTP ${res.status})${why ? `: ${why.replace(/[^\x20-\x7e]/g, ' ').slice(0, 300)}` : ''}`)
}

export async function fetchIdentity(ip: string, port: number, timeoutMs: number): Promise<PeerIdentity | null> {
  try {
    const res = await fetch(`http://${ip}:${port}/api/identity`, { signal: AbortSignal.timeout(timeoutMs), headers: HOST_CALL })
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) await sayRefused(ip, port, res)
      return null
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
  const base = await discover({ port, timeoutMs, includeUnreachable: opts.includeUnreachable })
  return Promise.all(
    base.map(async (r): Promise<PeerRecord> => {
      if (!r.reachable) return r
      const id = await fetchIdentity(r.ip, port, timeoutMs)
      if (!id) return r
      return { ...r, hostname: id.hostname, lanIp: id.lanIp, bots: id.bots, version: id.version ?? r.version }
    }),
  )
}

// Render results as an aligned text table. Kept separate from discover() so the
// CLI can also emit --json straight from the structured results.
export function formatDiscoverText(results: DiscoverResult[], port: number): string {
  if (!results.length) {
    return `no seeyourai instances found (probed :${port} across the tailnet)\n`
  }
  const rows = results.map(r => ({
    status: r.reachable ? '● up' : (r.online === false ? '○ offline' : '· no daemon'),
    name: r.name,
    url: `http://${r.ip}:${r.port}/`,
    os: r.os,
    detail: r.reachable
      ? `v${r.version ?? '?'} · ${r.rttMs ?? '?'}ms`
      : '',
  }))
  const w = (k: keyof (typeof rows)[number]) => Math.max(...rows.map(row => row[k].length))
  const ws = w('status'), wn = w('name'), wu = w('url'), wo = w('os')
  const lines = rows.map(
    r => `${r.status.padEnd(ws)}  ${r.name.padEnd(wn)}  ${r.url.padEnd(wu)}  ${r.os.padEnd(wo)}  ${r.detail}`.trimEnd(),
  )
  const up = results.filter(r => r.reachable).length
  return `${lines.join('\n')}\n\n${up} seeyourai instance${up === 1 ? '' : 's'} up on :${port}\n`
}
