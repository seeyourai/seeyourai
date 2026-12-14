// The FLEET half of remote bots (remote-bots.ts): every reachable peer's bots, listed beside the
// local ones in /api/fleet and /api/bots as `<bot>@<host>`. A host that drops off keeps its bots
// listed, as offline, for a while.

import { BOT_NAME_RE } from '../bot/bot-name.ts'
import { checkDisplayName } from '../bot/display-name.ts'
import { HOST_CALL } from '../access/host-credential.ts'
import { parseLastActivity, type LastActivity } from '../claude/last-activity.ts'
import { type Fetch, findPeer, HOST_LABEL_RE, peerBase, type RemotePeer } from './remote-bots.ts'

/** One remote bot as /api/fleet lists it. Field names match FleetBot where they overlap. */
export interface RemoteFleetBot {
  /** The address, `<bot>@<host>` — what every other API takes. */
  bot: string
  running: boolean
  /** The remote's own word for it: 'RUNNING' / 'stopped', or 'unreachable' when its host dropped off. */
  status: string
  remote: {
    host: string
    bot: string
    /** The host answered on the last look. False = these bots are the last-known list. */
    reachable: boolean
    version?: string
    /** Where the detail came from: the remote's /api/fleet, or only its /api/identity. */
    source: 'fleet' | 'identity' | 'last-known'
    /** When the host was last heard from (ISO). */
    seenAt: string
    error?: string
  }
  /** Passed through from the remote's /api/fleet when it answered; absent otherwise. */
  channels?: string[]
  channelStates?: unknown[]
  model?: string
  effort?: string
  effortSetting?: { level: string; source: string }
  emoji?: string
  picture?: string
  /** Its display name, as its host lists it, checked again here; absent: none, or an older host. */
  displayName?: string
  /** The version of the still of its own avatar, as its host lists it (read through avatar-still); absent from an older host. */
  avatarStill?: string
  uptimeSince?: string | null
  lastActive?: string | null
  observedModel?: string
  observedModelAt?: string
  activeAgents?: number
  /** On a turn right now, as its host saw it; absent from an older host (never a guess). */
  working?: true
  /** That computer's Maintainer, as its host lists it: talked to there only, never relayed. */
  maintainer?: true
  /** The version its watchdog started from and whether a binary or a checkout; absent from an older host. Never its path. */
  startedVersion?: string
  startedKind?: 'binary' | 'source'
  /** Its newest message on any channel, when the host sends it (an older one does not). */
  lastActivity?: LastActivity
  costToday: number
  costMonth: number
}

export interface RemoteHostStatus {
  host: string
  reachable: boolean
  bots: number
  version?: string
  seenAt: string | null
  error?: string
}

export interface RemoteFleet {
  bots: RemoteFleetBot[]
  hosts: RemoteHostStatus[]
}

export interface RemoteFleetOpts {
  /** The peer list (discovery, cached by the caller). */
  peers: () => Promise<readonly RemotePeer[]>
  fetch?: Fetch
  /** How long one host's bot list is served without asking it again. */
  ttlMs?: number
  /** How long a host that vanished keeps its bots listed (as offline). */
  forgetAfterMs?: number
  /** A host hidden here (lib/system/known-computers.ts): `peers` leaves it out, and its last-known bots are dropped, not listed offline. */
  hidden?: (host: string) => boolean
  timeoutMs?: number
  now?: () => number
  log?: (line: string) => void
}

/** The fields we keep from a remote FleetBot — everything else (its local paths) stays there. */
function pickRemoteDetail(b: Record<string, unknown>): Partial<RemoteFleetBot> {
  const out: Partial<RemoteFleetBot> = {}
  if (Array.isArray(b.channels)) out.channels = b.channels.filter((c): c is string => typeof c === 'string')
  if (Array.isArray(b.channelStates)) {
    out.channelStates = b.channelStates
      .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
      .map(c => ({ name: c.name, kind: c.kind, health: c.health, detail: c.detail }))
  }
  for (const k of ['model', 'effort', 'emoji', 'picture', 'observedModel', 'observedModelAt'] as const) {
    if (typeof b[k] === 'string') (out as Record<string, unknown>)[k] = b[k]
  }
  const shown = checkDisplayName(b.displayName)
  if (shown.ok && shown.name) out.displayName = shown.name
  // A version goes into a URL here: only its own short shape crosses.
  if (typeof b.avatarStill === 'string' && /^[a-z0-9-]{1,40}$/.test(b.avatarStill)) out.avatarStill = b.avatarStill
  const es = b.effortSetting as { level?: unknown; source?: unknown } | null | undefined
  if (es && typeof es.level === 'string' && typeof es.source === 'string') out.effortSetting = { level: es.level, source: es.source }
  for (const k of ['uptimeSince', 'lastActive'] as const) {
    if (typeof b[k] === 'string' || b[k] === null) (out as Record<string, unknown>)[k] = b[k]
  }
  const last = parseLastActivity(b.lastActivity)
  if (last) out.lastActivity = last
  if (b.working === true) out.working = true
  if (b.maintainer === true) out.maintainer = true
  if (typeof b.startedVersion === 'string') out.startedVersion = b.startedVersion
  if (b.startedKind === 'binary' || b.startedKind === 'source') out.startedKind = b.startedKind
  if (typeof b.activeAgents === 'number') out.activeAgents = b.activeAgents
  if (typeof b.costToday === 'number') out.costToday = b.costToday
  if (typeof b.costMonth === 'number') out.costMonth = b.costMonth
  return out
}

/**
 * The remote half of /api/fleet, cached per host. Uses the peer's /api/fleet,
 * falling back to the bot list from its /api/identity. A host that drops off keeps
 * its bots listed as offline for a while, and says so in `hosts` and on stderr.
 */
export function createRemoteFleet(opts: RemoteFleetOpts): { get: () => Promise<RemoteFleet>; list: () => Promise<RemoteFleet> } {
  const doFetch: Fetch = opts.fetch ?? ((u, i) => fetch(u, i))
  const ttl = opts.ttlMs ?? 20_000
  const forgetAfter = opts.forgetAfterMs ?? 30 * 60_000
  const timeoutMs = opts.timeoutMs ?? 4000
  const now = opts.now ?? (() => Date.now())
  const log = opts.log ?? ((l: string) => process.stderr.write(`${l}\n`))

  type Entry = { at: number; seenAt: number; bots: RemoteFleetBot[]; version?: string; source: 'fleet' | 'identity'; error?: string }
  const cache = new Map<string, Entry>()
  const inFlight = new Map<string, Promise<Entry>>()
  const down = new Set<string>()

  const base = (peer: RemotePeer, t: number, b: { name: string; status: string }, source: 'fleet' | 'identity'): RemoteFleetBot => {
    const host = peer.name.toLowerCase()
    return {
      bot: `${b.name}@${host}`,
      running: b.status === 'RUNNING',
      status: b.status,
      remote: { host, bot: b.name, reachable: true, version: peer.version, source, seenAt: new Date(t).toISOString() },
      costToday: 0,
      costMonth: 0,
    }
  }
  /** The bot list discovery already brought back from the host's /api/identity. */
  const fromIdentity = (peer: RemotePeer, t: number, error?: string): Entry => ({
    at: t,
    seenAt: t,
    bots: (peer.bots ?? []).filter(b => BOT_NAME_RE.test(b?.name ?? '')).map(b => base(peer, t, b, 'identity')),
    version: peer.version,
    source: 'identity',
    ...(error ? { error } : {}),
  })

  const fetchHost = async (peer: RemotePeer): Promise<Entry> => {
    const t = now()
    try {
      // ?local=1 stops a newer peer returning its own remote bots (us among them). Older
      // peers ignore it; anything with an `@` is filtered out below anyway.
      const res = await doFetch(`${peerBase(peer)}/api/fleet?local=1`, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json', ...HOST_CALL } })
      if (!res.ok) {
        const why = await res.json().then(b => String((b as { error?: unknown } | null)?.error ?? ''), () => '')
        throw new Error(`HTTP ${res.status}${why ? `: ${why.replace(/[^\x20-\x7e]/g, ' ').slice(0, 300)}` : ''}`)
      }
      const body = (await res.json()) as { bots?: Record<string, unknown>[] }
      if (!Array.isArray(body?.bots)) throw new Error('no agents in its fleet')
      const bots: RemoteFleetBot[] = []
      for (const b of body.bots) {
        const name = typeof b?.bot === 'string' ? b.bot : ''
        if (!BOT_NAME_RE.test(name)) continue // also drops any `x@y` the peer relayed
        const running = b.running === true
        bots.push({ ...base(peer, t, { name, status: running ? 'RUNNING' : 'stopped' }, 'fleet'), ...pickRemoteDetail(b), running })
      }
      return { at: t, seenAt: t, bots, version: peer.version, source: 'fleet' }
    } catch (err) {
      // Discovery just answered, so the identity bot list is current, minus channel detail.
      return fromIdentity(peer, t, `its /api/fleet failed (${err instanceof Error ? err.message : String(err)}); showing the agent list from discovery`)
    }
  }

  /** `wait: false`: a host never asked yet is answered from discovery's bot list at once,
   *  and asked in the background (for the next call). */
  const hostEntry = (peer: RemotePeer, wait: boolean): Promise<Entry> => {
    const host = peer.name.toLowerCase()
    const hit = cache.get(host)
    if (hit && now() - hit.at < ttl) return Promise.resolve(hit)
    let p = inFlight.get(host)
    if (!p) {
      p = fetchHost(peer)
        .then(e => { cache.set(host, e); return e })
        .finally(() => inFlight.delete(host))
      inFlight.set(host, p)
    }
    // Stale-while-revalidate: a slow peer must not hold the local fleet up.
    if (hit) return Promise.resolve(hit)
    return wait ? p : Promise.resolve(fromIdentity(peer, now()))
  }

  const collect = async (wait: boolean): Promise<RemoteFleet> => {
    let peers: readonly RemotePeer[] = []
    let peersError: string | undefined
    try {
      peers = await opts.peers()
    } catch (err) {
      peersError = `peer discovery failed: ${err instanceof Error ? err.message : String(err)}`
    }
    const live = peers.filter(p => !p.self && p.reachable && HOST_LABEL_RE.test(p.name) && findPeer(p.name, [p]))
    const liveNames = new Set(live.map(p => p.name.toLowerCase()))
    const entries = await Promise.all(live.map(p => hostEntry(p, wait).then(e => [p.name.toLowerCase(), e] as const)))

    const bots: RemoteFleetBot[] = []
    const hosts: RemoteHostStatus[] = []
    for (const [host, e] of entries) {
      if (down.delete(host)) log(`remote agents: host '${host}' is reachable again (${e.bots.length} agent(s))`)
      bots.push(...e.bots)
      hosts.push({ host, reachable: true, bots: e.bots.length, version: e.version, seenAt: new Date(e.seenAt).toISOString(), error: e.error })
    }
    // Hosts gone from discovery: last-known bots, offline.
    for (const [host, e] of cache) {
      if (liveNames.has(host)) continue
      if (now() - e.seenAt > forgetAfter || opts.hidden?.(host)) { cache.delete(host); down.delete(host); continue }
      const error = peersError ?? 'host not reachable on the tailnet'
      if (!down.has(host)) { down.add(host); log(`remote agents: host '${host}' is UNREACHABLE — listing its ${e.bots.length} agent(s) as offline (${error})`) }
      const seenAt = new Date(e.seenAt).toISOString()
      for (const b of e.bots) {
        bots.push({ ...b, running: false, status: 'unreachable', remote: { ...b.remote, reachable: false, source: 'last-known', seenAt, error } })
      }
      hosts.push({ host, reachable: false, bots: e.bots.length, version: e.version, seenAt, error })
    }
    return { bots, hosts }
  }

  return {
    /** Every peer's bots, with the detail from each one's /api/fleet (waits for a host never asked yet). */
    get: () => collect(true),
    /** The same list without waiting on any peer's /api/fleet: only on discovery. A host not
     *  asked yet is listed from its /api/identity bot list (names and running, no channels). */
    list: () => collect(false),
  }
}

/**
 * /api/fleet with the remote bots appended. Local entries and totals are untouched;
 * a remote name carries an `@`, so it cannot shadow a local one.
 */
export function mergeRemoteFleet<F extends { bots: unknown[] }>(fleet: F, remote: RemoteFleet): F & { remote: { hosts: RemoteHostStatus[] } } {
  return { ...fleet, bots: [...fleet.bots, ...remote.bots], remote: { hosts: remote.hosts } }
}
