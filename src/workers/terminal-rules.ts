// The owner's terminal on a worker (docs/WORKERS.md#a-terminal-on-a-worker): the limits, the frames and the small pure pieces
// that both ends use. The primary's end is terminal-relay.ts, the worker's is worker-terminal.ts. Each end keeps every limit
// for itself, so neither depends on the other one keeping it.
//
//   page → primary            the first frame, before anything else: {"t":"key","key":"<the page's key>"}
//   page → primary → worker   text JSON: {"t":"in","d":"<keys>"}, {"t":"size","cols":n,"rows":n}; worker link only: {"t":"beat"}, {"t":"end","why":<EndReason>}
//   worker → primary          binary: the shell's output; text JSON: {"t":"beat"}, {"t":"bye","why":<EndReason>}
//   primary → page            binary: the shell's output; text JSON: {"t":"note","text":<our own words>}. Never text the worker wrote.

/**
 * What a terminal shows: a login shell, or the live session of that computer's own Steward. The order carries `open: 'steward'` or no
 * word at all (= a shell, as before there was a choice): a fixed word, never a session's name, a path or a command. The worker
 * finds its Steward itself (host/owner-link.ts).
 */
export type TerminalKind = 'shell' | 'steward'
export interface TerminalOpen { open?: 'steward' }
export const kindOf = (o: TerminalOpen): TerminalKind => o.open === 'steward' ? 'steward' : 'shell'

export const TERMINAL_LIMITS = {
  /** No key pressed for this long ends the session. */
  idleMs: 15 * 60_000,
  /** The longest a session lasts in all. */
  totalMs: 4 * 60 * 60_000,
  /** How long an order (and its secret) is good for. */
  orderMs: 30_000,
  /** How long the page has to come back after a lost connection. */
  awayMs: 30_000,
  /** How long a page's socket has to show the page's key. */
  keyMs: 5_000,
  /** Each end says it is there this often, and takes the other for gone after `silentMs` without a word. */
  beatMs: 10_000,
  silentMs: 45_000,
  /** One frame of keys, and how much may be typed or pasted at once and per second. */
  inFrame: 64 * 1024,
  inBurst: 256 * 1024,
  inPerSec: 32 * 1024,
  /** Keys waiting to be sent to the worker before more is dropped, and said so. */
  inQueued: 256 * 1024,
  /** A small frame counts as this many bytes, in and out: a flood of one-byte frames is held back like any other. */
  inLeast: 64,
  outLeast: 256,
  /** Output at once and per second; more is skipped, and said so. */
  outBurst: 4 * 1024 * 1024,
  outPerSec: 1024 * 1024,
  /** Output waiting to be sent on one connection before more is skipped. */
  outQueued: 1024 * 1024,
  /** The end of what was skipped, kept to be shown when there is room again: it has the prompt in it. */
  outTail: 16 * 1024,
  /** Output kept in memory while the page is away; the oldest goes first. */
  awayBytes: 256 * 1024,
} as const

export type TerminalLimits = { [K in keyof typeof TERMINAL_LIMITS]: number }

/** Why a session ended. A worker may only name one of these; the words are always written by the computer that shows them. */
export const END_REASONS = ['exit', 'page', 'lost', 'worker-lost', 'idle', 'total', 'owner', 'signed-out', 'turned-off', 'worker-stopped', 'worker-removed', 'worker-end', 'primary-stopped', 'failed'] as const
export type EndReason = typeof END_REASONS[number]
export const endReasonOf = (v: unknown): EndReason => END_REASONS.find(r => r === v) ?? 'worker-lost'

/** Said on the page and in both logs. */
export const END_WORDS: Record<EndReason, string> = {
  exit: 'the shell ended',
  page: 'the page was closed',
  lost: 'the page did not come back in time',
  'worker-lost': 'the connection to the worker was lost',
  idle: 'no key was pressed for 15 minutes',
  total: 'it had been open for 4 hours',
  owner: 'it was ended from the dashboard',
  'signed-out': 'this device may no longer use it',
  'turned-off': 'the terminal was turned off for this worker',
  'worker-stopped': 'the worker stopped',
  'worker-removed': 'the worker is not enrolled here any more',
  'worker-end': 'it was ended at the worker',
  'primary-stopped': 'the dashboard stopped',
  failed: 'the terminal could not be started',
}

/** The same for the terminal of a Steward: its session goes on, whatever ends the look at it. */
export const endWords = (why: EndReason, kind: TerminalKind): string => kind === 'shell' ? END_WORDS[why]
  : why === 'exit' ? 'it was detached, or the Steward stopped' : why === 'turned-off' ? 'it was turned off for this worker' : END_WORDS[why]

/** Close codes for the page: 4401 and 4403 as on every other socket, ENDED for an end that coming back cannot undo. */
export const TERMINAL_ENDED = 4410
/** What the page closes with when a person leaves it: the session ends at once. */
export const TERMINAL_LEFT = 4000

export const TERMINAL_SESSION_RE = /^t-[a-f0-9]{16}$/
export const TERMINAL_SECRET_RE = /^[A-Za-z0-9_-]{43}$/
/** A session as the logs name it: enough to match its lines on both computers, never the whole id. */
export const logSession = (session: string): string => session.slice(0, 't-'.length + 6)
/** The header the worker shows the order's secret in, when it connects. */
export const TERMINAL_SECRET_HEADER = 'x-terminal-secret'
/** The worker's one connection for a session. */
export const terminalLinkPath = (session: string): string => `/api/worker/terminal/${session}`

/** A device's name as the logs carry it: one line of plain characters, so a name can never forge a log line. */
export const logName = (s: string): string => s.replace(/[^\p{L}\p{N} .,:_()[\]'’@+-]/gu, ' ').replace(/ +/g, ' ').trim().slice(0, 80) || 'a device'
export const isLogName = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v === logName(v)

/**
 * Did the terminal itself write this, not a person? xterm.js answers the shell's questions (cursor position, device
 * attributes, colours, focus, mouse reports) on the same line keys come on. Such an answer is passed on, and never counts as
 * a key pressed: else a program that asks every second would keep an unwatched session open for ever.
 */
// eslint-disable-next-line no-control-regex
const REPLY = /^(?:\x1b\[[?>=]?[\d;]*[cRnyt]|\x1b\[[?>=]?[\d;]*\$y|\x1b\[[IO]|\x1b\[<[\d;]*[Mm]|\x1b\[M[\s\S]{3}|\x1b[\]P_^][^\x07\x1b]*(?:\x07|\x1b\\))+$/
export const isTerminalReply = (d: string): boolean => REPLY.test(d)

/** `take(n)`: is there room for n more now? Fills at `perSec`, up to `burst`. */
export function tokenBucket(burst: number, perSec: number, now: () => number): (n: number) => boolean {
  let left = burst
  let at = now()
  return n => {
    const t = now()
    left = Math.min(burst, left + Math.max(0, t - at) / 1000 * perSec)
    at = t
    if (n > left) return false
    left -= n
    return true
  }
}

/** Ends whatever escape sequence the skipped part cut in two (CAN), then says so. */
export const SKIPPED = new TextEncoder().encode('\x18\r\n[some output was skipped]\r\n')

export interface Outlet {
  push(bytes: Uint8Array): void
  /** Say what was skipped once there is room again, even when no more output comes. */
  flush(): void
}

/** Output on its way to a connection that may be slower than the shell: what does not fit is skipped, all but its last bit. */
export function outlet(o: { send: (bytes: Uint8Array) => void; queued: () => number; limits: TerminalLimits; now: () => number }): Outlet {
  const room = tokenBucket(o.limits.outBurst, o.limits.outPerSec, o.now)
  const last = tail(o.limits.outTail)
  let skipped = false
  const fits = (n: number) => o.queued() + n <= o.limits.outQueued && room(Math.max(n, o.limits.outLeast))
  const flush = () => {
    if (!skipped || !fits(SKIPPED.length + o.limits.outTail)) return
    skipped = false
    // Nothing was lost when all of it was still in the tail.
    for (const b of last.take()) o.send(b)
  }
  return {
    push: bytes => {
      if (!bytes.length) return
      if (skipped) flush()
      if (skipped || !fits(bytes.length)) { skipped = true; last.push(bytes); return }
      o.send(bytes)
    },
    flush,
  }
}

/**
 * The newest output in memory, at most `max` bytes. One block of memory that is written round and round: a frame is never kept as
 * such, so a million one-byte frames cost what their bytes cost.
 */
export function tail(max: number): { push(bytes: Uint8Array): void; take(): Uint8Array[] } {
  let ring: Uint8Array | null = null
  /** Where the next byte goes, and how many are held before it. */
  let at = 0
  let size = 0
  let cut = false
  return {
    push: bytes => {
      if (!bytes.length) return
      if (size + bytes.length > max) cut = true
      const b = bytes.length > max ? bytes.subarray(bytes.length - max) : bytes
      ring ??= new Uint8Array(max)
      const first = Math.min(b.length, max - at)
      ring.set(b.subarray(0, first), at)
      ring.set(b.subarray(first), 0)
      at = (at + b.length) % max
      size = Math.min(max, size + b.length)
    },
    take: () => {
      if (!ring || !size) return []
      const from = (at - size + max) % max
      const first = Math.min(size, max - from)
      const all = new Uint8Array(size)
      all.set(ring.subarray(from, from + first))
      all.set(ring.subarray(0, size - first), first)
      const out = cut ? [SKIPPED, all] : [all]
      ring = null; at = 0; size = 0; cut = false
      return out
    },
  }
}

export type TerminalFrame = { t: 'key'; key: string } | { t: 'in'; d: string } | { t: 'size'; cols: number; rows: number } | { t: 'interactive'; on: boolean } | { t: 'beat' } | { t: 'end' | 'bye'; why: EndReason }

const clamp = (n: unknown, lo: number, hi: number, otherwise: number) => {
  const v = Math.floor(Number(n))
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : otherwise
}
export const terminalSize = (cols: unknown, rows: unknown) => ({ cols: clamp(cols, 10, 500, 80), rows: clamp(rows, 4, 200, 24) })

/** One text frame, checked; null for anything else. The caller has checked its length. */
export function parseTerminalFrame(text: string): TerminalFrame | null {
  let m: Record<string, unknown>
  try { m = JSON.parse(text) } catch { return null }
  if (!m || typeof m !== 'object') return null
  switch (m.t) {
    case 'key': return typeof m.key === 'string' && TERMINAL_SECRET_RE.test(m.key) ? { t: 'key', key: m.key } : null
    case 'in': return typeof m.d === 'string' ? { t: 'in', d: m.d } : null
    case 'size': return { t: 'size', ...terminalSize(m.cols, m.rows) }
    case 'interactive': return { t: 'interactive', on: m.on === true }
    case 'beat': return { t: 'beat' }
    case 'end': case 'bye': return { t: m.t, why: endReasonOf(m.why) }
  }
  return null
}

/** "for 2m 10s", for the logs. */
export const lastedWords = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60)
  return [h ? `${h}h` : '', h || m ? `${m}m` : '', `${s % 60}s`].filter(Boolean).join(' ')
}
