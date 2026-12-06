// The work queue across bots: what each bot is working on now (status In Progress) and what is
// queued (status To Do, in the board's queue order, numbered 1, 2, 3), for Home.
//
// This computer's bots are read from their boards (the same loadBoard the waiting list uses).
// The other computers' bots come from each peer's own GET /api/board/work?local=1, over the
// same plumbing as peer-links.ts: the peer list from discovery, the host-call header, the
// peer's discovered address, a short time limit, and a peer that fails is named and skipped.
// Everything a peer sends is untrusted text: shape and types are checked, lengths capped, and
// what does not fit is dropped. It is only ever rendered as text.

import { BOT_NAME_RE } from './bot-name.ts'
import type { Board } from './board-model.ts'
import { HOST_CALL } from '../access/host-credential.ts'
import { type Fetch, findPeer, HOST_LABEL_RE, peerBase, type RemotePeer } from '../channels/remote-bots.ts'

/** Titles shown per list; the counts stay true. */
export const MAX_TITLES = 20
const MAX_BOTS_PER_HOST = 100
const MAX_TITLE = 200
const MAX_ID = 40
const MAX_COUNT = 1_000_000

export interface WorkNow { id: string; title: string }
export interface WorkQueued extends WorkNow { position: number }
export interface BotWork {
  bot: string
  now: WorkNow[]
  queue: WorkQueued[]
  /** The true numbers; the lists above stop at MAX_TITLES. */
  counts: { now: number; queue: number }
}
export interface PeerBotWork extends BotWork { host: string }
export interface PeerHostStatus { host: string; reachable: boolean; error?: string }
export interface PeerWork { bots: PeerBotWork[]; hosts: PeerHostStatus[] }

const lane = (status: string) => status.trim().toLowerCase()

/** One bot's board as Now and Queue. The board's tasks are already in queue order (byPosition). */
export function workOf(bot: string, board: Board): BotWork {
  const now = board.tasks.filter(t => lane(t.status) === 'in progress')
  const queue = board.tasks.filter(t => lane(t.status) === 'to do')
  return {
    bot,
    now: now.slice(0, MAX_TITLES).map(t => ({ id: t.id, title: t.title })),
    queue: queue.slice(0, MAX_TITLES).map((t, i) => ({ id: t.id, title: t.title, position: i + 1 })),
    counts: { now: now.length, queue: queue.length },
  }
}

/** Control characters, line and paragraph separators and bidi overrides. */
const CONTROLS = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]+', 'g')

/** Text from a peer: a trimmed string with no control characters, capped; else null. */
function clean(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const s = v.replace(CONTROLS, ' ').trim().slice(0, max)
  return s || null
}

const count = (v: unknown, floor: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= floor ? Math.min(v, MAX_COUNT) : floor

function items(v: unknown): WorkNow[] {
  if (!Array.isArray(v)) return []
  const out: WorkNow[] = []
  for (const x of v.slice(0, MAX_TITLES * 2)) {
    const title = clean((x as { title?: unknown } | null)?.title, MAX_TITLE)
    if (!title) continue
    out.push({ id: clean((x as { id?: unknown }).id, MAX_ID) ?? '', title })
    if (out.length === MAX_TITLES) break
  }
  return out
}

/** The bots a peer's /api/board/work answered with; null when the body is not that. Positions are ours: the peer's order, counted again here. */
export function parsePeerWork(body: unknown, host: string): PeerBotWork[] | null {
  const bots = (body as { bots?: unknown } | null)?.bots
  if (!Array.isArray(bots)) return null
  const out: PeerBotWork[] = []
  for (const b of bots.slice(0, MAX_BOTS_PER_HOST)) {
    const r = b as Record<string, unknown> | null
    if (!r || typeof r.bot !== 'string' || !BOT_NAME_RE.test(r.bot)) continue // also drops an `x@y` a peer relayed
    const now = items(r.now)
    const queue = items(r.queue).map((q, i) => ({ ...q, position: i + 1 }))
    const c = (r.counts ?? {}) as { now?: unknown; queue?: unknown }
    const counts = { now: count(c.now, now.length), queue: count(c.queue, queue.length) }
    if (counts.now === 0 && counts.queue === 0) continue // nothing to show
    out.push({ bot: r.bot, host, now, queue, counts })
  }
  return out
}

export interface PeerWorkOpts {
  /** The peer list (discovery, cached by the caller; hidden computers already left out). */
  peers: () => Promise<readonly RemotePeer[]>
  fetch?: Fetch
  timeoutMs?: number
}

export function createPeerWork(opts: PeerWorkOpts): { get: () => Promise<PeerWork> } {
  const doFetch: Fetch = opts.fetch ?? ((u, i) => fetch(u, i))
  const timeoutMs = opts.timeoutMs ?? 2500

  async function ask(peer: RemotePeer): Promise<{ bots: PeerBotWork[]; status: PeerHostStatus }> {
    const host = peer.name.toLowerCase()
    try {
      // ?local=1: the peer lists its own bots only, never ours back.
      const res = await doFetch(`${peerBase(peer)}/api/board/work?local=1`, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { accept: 'application/json', ...HOST_CALL },
      })
      if (!res.ok) throw new Error(res.status === 401 || res.status === 403 || res.status === 404 ? 'does not share its work queue (older version?)' : `HTTP ${res.status}`)
      const bots = parsePeerWork(await res.json().catch(() => null), host)
      if (!bots) throw new Error('does not share its work queue (older version?)')
      return { bots, status: { host, reachable: true } }
    } catch (err) {
      const why = err instanceof Error ? (err.name === 'TimeoutError' ? 'did not answer in time' : err.message) : String(err)
      return { bots: [], status: { host, reachable: false, error: why.slice(0, 200) } }
    }
  }

  return {
    /** Every reachable peer's bots, all asked at once. Never throws: a host that fails is named in `hosts`. */
    async get() {
      let peers: readonly RemotePeer[] = []
      try { peers = await opts.peers() } catch { return { bots: [], hosts: [] } }
      const live = peers.filter(p => !p.self && p.reachable && HOST_LABEL_RE.test(p.name) && findPeer(p.name, [p]))
      const answers = await Promise.all(live.map(ask))
      return { bots: answers.flatMap(a => a.bots), hosts: answers.map(a => a.status) }
    },
  }
}
