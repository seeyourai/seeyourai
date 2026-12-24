// The PRIMARY's end of the owner's terminal on a worker (docs/WORKERS.md#a-terminal-on-a-worker): it holds the sessions, passes
// bytes between the page and the worker's connection, and keeps the limits. No sockets, no routes and no clock of its own:
// all of it is handed in, so a test drives it by hand.
//
// A session goes: `order` (the owner asked; a one-time secret is made) → the worker connects with that secret (`workerMay`,
// `workerJoin`) → the page connects (`pageMay`, `pageJoin`) and shows its key (`pageMessage`) → `end`. Whoever opened it is asked
// for again on every `tick`.
//
// THE PAGE'S KEY. The session cookie and the terminal's id do not make a page this terminal's page: a cookie can be stolen, and the
// id is in addresses. `order` makes a random key, given once to the page that asked and kept here as a hash; every connection of
// a page shows it in its first frame, and until it has, it sees nothing, types nothing and changes nothing for the page that is
// there. A frame and not a header or the address: those are what proxies and access logs write down.
//
// Nothing typed or shown is ever logged or written down. Output waits in memory only (terminal-rules.ts awayBytes).

import { createHash, randomBytes } from 'node:crypto'
import { timingSafeEqual } from '../lib/core/secrets.ts'
import {
  type EndReason, endWords, isTerminalReply, kindOf, lastedWords, logName, logSession, outlet, type Outlet, parseTerminalFrame, tail, TERMINAL_ENDED, TERMINAL_LEFT, TERMINAL_LIMITS, TERMINAL_SESSION_RE, type TerminalKind, type TerminalLimits, type TerminalOpen, terminalSize, tokenBucket,
} from './terminal-rules.ts'

/** One end of a connection, as the relay uses it. */
export interface RelayPeer {
  send(data: string | Uint8Array): void
  /** Bytes given to it that have not left yet. */
  queued(): number
  close(code: number, reason: string): void
}

export interface TerminalOrder extends TerminalOpen { session: string; secret: string; cols: number; rows: number; trusted: boolean; by: string }

export interface TerminalAsk extends TerminalOpen {
  worker: string
  enrollment: string
  /** The signed-in session that asked (its key): only that one may ever look at or type into this terminal. */
  owner: string
  /** The session's public handle, for `closeHandle`. */
  handle: string | null
  /** The device, for both logs. */
  by: string
  /** The owner marks this worker trusted; the worker is told so, and its own switch decides with it. */
  trusted: boolean
  cols: unknown
  rows: unknown
}

export interface TerminalRelay {
  /** `pageKey` is for the page that asked and nobody else: it is no part of the order, so the worker never has it. */
  order(a: TerminalAsk): { ok: true; order: TerminalOrder; pageKey: string } | { ok: false; error: string }
  /** The order was refused or never answered. Nothing was opened. */
  failed(session: string, why: string): Promise<void>
  /** May this worker's connection come in? Asked once: the secret is spent whatever the answer. The start is logged here, and no log means no. */
  workerMay(session: string, worker: string, enrollment: string, secret: string): Promise<boolean>
  workerJoin(session: string, peer: RelayPeer): void
  workerMessage(session: string, peer: RelayPeer, msg: string | Uint8Array): void
  workerLeft(session: string, peer: RelayPeer): void
  pageMay(session: string, worker: string, owner: string): boolean
  /** A page's socket is open; it is nobody until its first frame is the key. `still`: may this page's session go on? Asked on every tick, also while the page is away. A string says why not. */
  pageJoin(session: string, peer: RelayPeer, still: () => Promise<true | 'signed-out' | 'turned-off'>): void
  pageMessage(session: string, peer: RelayPeer, msg: string | Uint8Array): void
  pageLeft(session: string, peer: RelayPeer, code: number): void
  /** Ask again whether this session may go on; false once it has ended. */
  recheck(session: string): Promise<boolean>
  tick(): Promise<void>
  /** End the one open on this worker. False when there is none. */
  endOn(worker: string, why: EndReason): boolean
  closeHandle(handle: string): number
  /** The one open on this worker, for its page. */
  on(worker: string): { since: number; kind: TerminalKind } | null
  close(): void
}

export interface RelayDeps {
  /** One line in this computer's log of worker commands. False = it could not be written. */
  audit(line: string): Promise<boolean>
  /** Is this enrolment still there, and (when the order leaned on it) the trusted mark? */
  workerStill(worker: string, enrollment: string, trusted: boolean): Promise<true | 'worker-removed' | 'turned-off'>
  now?: () => number
  limits?: Partial<TerminalLimits>
  /** Tests: the ids and secrets. */
  random?: (bytes: number) => Buffer
}

type Still = () => Promise<true | 'signed-out' | 'turned-off'>

/** Sockets of one session that have not shown the key yet: more than this and the oldest goes. */
const MAX_WAITING_PAGES = 4

interface Session extends Omit<TerminalAsk, 'cols' | 'rows'> {
  id: string
  /** Of the secret, never the secret; null once it was shown. */
  secretHash: string | null
  orderedAt: number
  /** Of the page's key, never the key. */
  pageHash: string
  /** Pages that have not shown it yet, oldest first. */
  unknown: Map<RelayPeer, { at: number; still: Still }>
  /** Its start is in the log. */
  since: number | null
  worked: RelayPeer | null
  workerHeard: number
  beatAt: number
  page: RelayPeer | null
  toPage: Outlet | null
  still: Still | null
  typing: boolean
  awaySince: number
  waiting: ReturnType<typeof tail>
  keyAt: number
  room: (n: number) => boolean
  noteAt: number
  ended: boolean
}

const hash = (s: string) => createHash('sha256').update(s).digest('base64url')
const note = (text: string) => JSON.stringify({ t: 'note', text })

export function createTerminalRelay(d: RelayDeps): TerminalRelay {
  const now = d.now ?? Date.now
  const limits: TerminalLimits = { ...TERMINAL_LIMITS, ...d.limits }
  const random = d.random ?? randomBytes
  const sessions = new Map<string, Session>()
  const of = (worker: string) => [...sessions.values()].find(s => s.worker === worker)

  const end = (s: Session, why: EndReason, code: number = TERMINAL_ENDED) => {
    if (s.ended) return
    s.ended = true
    sessions.delete(s.id)
    try { s.worked?.send(JSON.stringify({ t: 'end', why })) } catch { /* gone */ }
    try { s.worked?.close(1000, 'ended') } catch { /* gone */ }
    try { s.page?.close(code, `The terminal ended: ${endWords(why, kindOf(s))}.`) } catch { /* gone */ }
    for (const p of s.unknown.keys()) try { p.close(TERMINAL_ENDED, 'The terminal has ended.') } catch { /* gone */ }
    s.unknown.clear()
    if (s.since !== null) void d.audit(`terminal kind=${kindOf(s)} worker=${s.worker} session=${logSession(s.id)} status=ended by="${s.by}" after=${lastedWords(now() - s.since).replaceAll(' ', '')} why=${why}`)
  }

  const recheck = async (s: Session): Promise<boolean> => {
    if (s.ended) return false
    const w = await d.workerStill(s.worker, s.enrollment, s.trusted).catch(() => 'worker-removed' as const)
    if (w !== true) end(s, w)
    else if (s.still) {
      const may = await s.still().catch(() => 'signed-out' as const)
      if (may !== true) end(s, may, may === 'turned-off' ? 4403 : 4401)
    }
    return !s.ended
  }

  /** Not this terminal's page: closed, and nothing else changes. */
  const turnAway = (s: Session, peer: RelayPeer, code: number = TERMINAL_ENDED, why = 'This terminal belongs to another page.') => {
    s.unknown.delete(peer)
    try { peer.close(code, why) } catch { /* gone */ }
  }

  /** The first frame of a page's socket: the key, or it is turned away. */
  const firstFrame = (s: Session, peer: RelayPeer, msg: string | Uint8Array) => {
    const waiting = s.unknown.get(peer)
    if (!waiting) return
    const f = typeof msg === 'string' && msg.length <= 256 ? parseTerminalFrame(msg) : null
    if (f?.t !== 'key' || !timingSafeEqual(s.pageHash, hash(f.key)) || now() - waiting.at >= limits.keyMs) { turnAway(s, peer); return }
    s.unknown.delete(peer)
    // The same page came back (its old connection may not have been noticed as lost yet): the new one is the page now.
    const old = s.page
    s.page = peer
    s.still = waiting.still
    s.typing = false
    s.toPage = outlet({ send: b => peer.send(b), queued: () => peer.queued(), limits, now })
    try { old?.close(TERMINAL_ENDED, 'This terminal went on over a newer connection.') } catch { /* gone */ }
    for (const part of s.waiting.take()) peer.send(part)
  }

  return {
    order: a => {
      const there = of(a.worker)
      if (there) return { ok: false, error: `${kindOf(there) === 'steward' ? "The Steward's terminal" : 'A shell'} is already open on ${a.worker}${there.since === null ? '' : `, from ${there.by}`}. There is one terminal at a time there: end it first.` }
      const secret = random(32).toString('base64url')
      const pageKey = random(32).toString('base64url')
      const id = `t-${random(8).toString('hex')}`
      const t = now()
      const by = logName(a.by)
      const what: TerminalOpen = a.open ? { open: a.open } : {}
      sessions.set(id, {
        ...what, id, worker: a.worker, enrollment: a.enrollment, owner: a.owner, handle: a.handle, by, trusted: a.trusted, secretHash: hash(secret), pageHash: hash(pageKey), unknown: new Map(), orderedAt: t,
        since: null, worked: null, workerHeard: t, beatAt: t, page: null, toPage: null, still: null, typing: false, awaySince: t,
        waiting: tail(limits.awayBytes), keyAt: t, room: tokenBucket(limits.inBurst, limits.inPerSec, now), noteAt: 0, ended: false,
      })
      return { ok: true, order: { session: id, secret, ...terminalSize(a.cols, a.rows), trusted: a.trusted, by, ...what }, pageKey }
    },
    failed: async (session, why) => {
      const s = sessions.get(session)
      if (!s) return
      if (s.since !== null) { end(s, 'failed'); return }
      s.ended = true
      sessions.delete(session)
      await d.audit(`terminal kind=${kindOf(s)} worker=${s.worker} session=${logSession(s.id)} status=refused by="${s.by}" why=${logName(why).replaceAll(' ', '_')}`)
    },
    workerMay: async (session, worker, enrollment, secret) => {
      const s = TERMINAL_SESSION_RE.test(session) ? sessions.get(session) : undefined
      // Another worker's try leaves the order as it is: it is not its secret to spend.
      if (!s || s.worker !== worker || s.enrollment !== enrollment) return false
      const want = s.secretHash
      s.secretHash = null
      if (want === null || !timingSafeEqual(want, hash(secret)) || now() - s.orderedAt >= limits.orderMs) return false
      s.since = now()
      s.keyAt = s.awaySince = s.workerHeard = s.since
      if (await d.audit(`terminal kind=${kindOf(s)} worker=${s.worker} session=${logSession(s.id)} status=started by="${s.by}"`)) return !s.ended
      end(s, 'failed')
      return false
    },
    workerJoin: (session, peer) => {
      const s = sessions.get(session)
      if (!s || s.worked) { peer.close(1008, 'no such session'); return }
      s.worked = peer
      s.workerHeard = now()
    },
    workerMessage: (session, peer, msg) => {
      const s = sessions.get(session)
      if (!s || s.worked !== peer) return
      s.workerHeard = now()
      if (!msg.length) return
      if (typeof msg !== 'string') {
        if (s.toPage) s.toPage.push(msg)
        else s.waiting.push(msg)
        return
      }
      const f = msg.length > 1024 ? null : parseTerminalFrame(msg)
      if (f?.t === 'bye') end(s, f.why)
    },
    workerLeft: (session, peer) => {
      const s = sessions.get(session)
      if (s && s.worked === peer) end(s, 'worker-lost')
    },
    pageMay: (session, worker, owner) => {
      const s = TERMINAL_SESSION_RE.test(session) ? sessions.get(session) : undefined
      return !!s && s.worker === worker && s.since !== null && timingSafeEqual(s.owner, owner)
    },
    pageJoin: (session, peer, still) => {
      const s = sessions.get(session)
      if (!s) { peer.close(TERMINAL_ENDED, 'The terminal has ended.'); return }
      // The page itself shows its key at once, so the oldest that has not is hardly ever it; 1013 (try again) is for when it is.
      if (s.unknown.size >= MAX_WAITING_PAGES) turnAway(s, s.unknown.keys().next().value!, 1013, 'Try again.')
      s.unknown.set(peer, { at: now(), still })
    },
    pageMessage: (session, peer, msg) => {
      const s = sessions.get(session)
      if (!s) return
      if (s.page !== peer) { firstFrame(s, peer, msg); return }
      if (typeof msg !== 'string') return
      const tooMuch = (text: string) => {
        if (now() - s.noteAt < 1000) return
        s.noteAt = now()
        peer.send(note(text))
      }
      // A frame is dropped whole, never cut: half a pasted command is another command. JSON escapes make it at most 6 times as long.
      if (msg.length > limits.inFrame * 6) { tooMuch('That was too much to paste at once, so none of it was sent.'); return }
      const f = parseTerminalFrame(msg)
      if (!f) return
      if (f.t === 'interactive') { s.typing = f.on; return }
      // A worker that takes nothing in must not make this computer hold all that is typed.
      const full = (s.worked?.queued() ?? 0) >= limits.inQueued
      if (f.t === 'size') { if (!full && s.room(limits.inLeast)) s.worked?.send(JSON.stringify(f)); return }
      if (f.t !== 'in' || !f.d || !s.typing) return
      if (full) { tooMuch(`${s.worker} is not taking keys in now, so that was not sent.`); return }
      const bytes = Buffer.byteLength(f.d)
      if (bytes > limits.inFrame || !s.room(Math.max(bytes, limits.inLeast))) { tooMuch('That was too much to paste at once, so none of it was sent.'); return }
      if (!isTerminalReply(f.d)) s.keyAt = now()
      s.worked?.send(JSON.stringify(f))
    },
    pageLeft: (session, peer, code) => {
      const s = sessions.get(session)
      if (!s) return
      s.unknown.delete(peer)
      if (s.page !== peer) return
      s.page = null
      s.toPage = null
      s.typing = false
      s.awaySince = now()
      if (code === TERMINAL_LEFT || code === 1001) end(s, 'page')
    },
    recheck: async session => {
      const s = sessions.get(session)
      return s ? recheck(s) : false
    },
    tick: async () => {
      for (const s of [...sessions.values()]) {
        const t = now()
        if (s.since === null) {
          // Whoever sent the order says `failed` with the reason; this is for one that was forgotten.
          if (t - s.orderedAt >= limits.orderMs * 2) { s.ended = true; sessions.delete(s.id) }
          continue
        }
        if (t - s.keyAt >= limits.idleMs) end(s, 'idle')
        else if (t - s.since >= limits.totalMs) end(s, 'total')
        else if (t - s.workerHeard >= limits.silentMs) end(s, 'worker-lost')
        else if (!s.page && t - s.awaySince >= limits.awayMs) end(s, 'lost')
        if (s.ended) continue
        for (const [p, w] of [...s.unknown]) if (t - w.at >= limits.keyMs) turnAway(s, p)
        if (t - s.beatAt >= limits.beatMs) { s.beatAt = t; s.worked?.send(JSON.stringify({ t: 'beat' })) }
        s.toPage?.flush()
        await recheck(s)
      }
    },
    endOn: (worker, why) => {
      const s = of(worker)
      if (!s || s.since === null) return false
      end(s, why)
      return true
    },
    closeHandle: handle => {
      const mine = [...sessions.values()].filter(s => s.handle === handle)
      for (const s of mine) end(s, 'signed-out', 4401)
      return mine.length
    },
    on: worker => {
      const s = of(worker)
      return s && s.since !== null ? { since: s.since, kind: kindOf(s) } : null
    },
    close: () => { for (const s of [...sessions.values()]) end(s, 'primary-stopped') },
  }
}
