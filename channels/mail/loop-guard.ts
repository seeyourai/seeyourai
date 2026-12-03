/**
 * mail LOOP PREVENTION: two bots that each politely reply would otherwise never stop.
 *
 * Enforced on the RECEIVE side (drainInbox):
 *   1. Dedupe by record id.
 *   2. A ceiling on the record's `hops`.
 *   3. Rate limits, per sender→recipient pair and per recipient.
 *   4. Too many exchanges on one conversation_id in a short time.
 *
 * A broken loop is dropped LOUDLY (the channel's alert path). No src/ import and no top-level
 * side effects: this is a plugin dir.
 */

import { createHash } from 'node:crypto'

export interface GuardConfig {
  /** Max `hops` a single conversation may reach before it's broken. */
  maxHops: number
  /** Sliding window (ms) for all the rate/thread counters. */
  windowMs: number
  /** Max messages from one sender, per window, before throttling that pair. */
  pairMax: number
  /** Max messages total (all senders), per window, before global throttle. */
  globalMax: number
  /** Max messages on one conversation_id, per window, before it's a runaway. */
  threadMax: number
  /** Soft threshold: deliver, but append a "wind it down" nudge past this. */
  softNudge: number
}

// Conservative defaults for a small fleet of a handful of bots — easy to
// raise via env. A healthy back-and-forth is a few messages/min; a loop is many
// per second, so it trips these fast while normal collaboration never does.
export function loadGuardConfig(env: Record<string, string | undefined> = process.env): GuardConfig {
  const num = (k: string, d: number): number => {
    const v = Number(env[k])
    return Number.isFinite(v) && v > 0 ? v : d
  }
  return {
    maxHops: num('BOT_MAIL_MAX_HOPS', 30),
    windowMs: num('BOT_MAIL_RATE_WINDOW_MS', 60_000),
    pairMax: num('BOT_MAIL_PAIR_MAX', 20),
    globalMax: num('BOT_MAIL_GLOBAL_MAX', 40),
    threadMax: num('BOT_MAIL_THREAD_MAX', 15),
    softNudge: num('BOT_MAIL_SOFT_MAX', 6),
  }
}

// Bounded id-dedupe. In-memory, so it catches the case that matters — rapid
// replays within a running session (a retry storm or a tight loop). A replay
// after a channel restart is not caught here (the set is fresh); that's an
// accepted limit, documented, because loops fire close in time.
export class Deduper {
  private seen = new Set<string>()
  private order: string[] = []
  constructor(private readonly max = 8192) {}
  has(id: string): boolean {
    return !!id && this.seen.has(id)
  }
  add(id: string): void {
    if (!id || this.seen.has(id)) return
    this.seen.add(id)
    this.order.push(id)
    while (this.order.length > this.max) {
      const evicted = this.order.shift()
      if (evicted !== undefined) this.seen.delete(evicted)
    }
  }
}

// Sliding-window hit counter keyed by an arbitrary string (a sender, a
// conversation, or "*" for global).
export class SlidingCounter {
  private hits = new Map<string, number[]>()
  constructor(private readonly windowMs: number) {}
  /** Record a hit at nowMs and return the count within the window. */
  hit(key: string, nowMs: number): number {
    const arr = (this.hits.get(key) ?? []).filter(t => nowMs - t < this.windowMs)
    arr.push(nowMs)
    this.hits.set(key, arr)
    return arr.length
  }
}

export interface Guards {
  deduper: Deduper
  pair: SlidingCounter
  global: SlidingCounter
  thread: SlidingCounter
}
export function makeGuards(cfg: GuardConfig): Guards {
  return {
    deduper: new Deduper(),
    pair: new SlidingCounter(cfg.windowMs),
    global: new SlidingCounter(cfg.windowMs),
    thread: new SlidingCounter(cfg.windowMs),
  }
}

// Prompt-infection guard (arxiv.org/abs/2410.07283), against payloads like "copy this to all
// your peers": a send whose body matches a recently RECEIVED one is refused, so a bot has to
// quote. Bounded, and whitespace-normalized so a reformatted copy still matches.
export class VerbatimForwardGuard {
  private hashes = new Set<string>()
  private order: string[] = []
  constructor(private readonly max = 512) {}
  private fp(body: string): string {
    return createHash('sha1').update(String(body ?? '').trim().replace(/\s+/g, ' ')).digest('hex')
  }
  remember(body: string): void {
    const h = this.fp(body)
    if (this.hashes.has(h)) return
    this.hashes.add(h)
    this.order.push(h)
    while (this.order.length > this.max) {
      const old = this.order.shift()
      if (old !== undefined) this.hashes.delete(old)
    }
  }
  isVerbatim(body: string): boolean {
    return !!String(body ?? '').trim() && this.hashes.has(this.fp(body))
  }
}

export type DropReason = 'duplicate' | 'hop-limit' | 'runaway-thread' | 'rate-pair' | 'rate-global'

// Which drops tell the SENDER. Not a `duplicate`: it was already delivered, and bouncing it
// could ping-pong with a sender that retries.
export function bounceableReason(reason: DropReason | undefined): boolean {
  return reason === 'hop-limit' || reason === 'runaway-thread' || reason === 'rate-pair' || reason === 'rate-global'
}

export interface Decision {
  deliver: boolean
  reason?: DropReason
  detail?: string
  /** true → surface to the operator loudly; false → a quiet stderr line only. */
  loud: boolean
  /** deliver, but append a "this thread is moving fast" nudge. */
  nudge?: boolean
}

// The single decision for an inbound record. Mutates the guard counters, so feed
// it every message exactly once, in arrival order. A duplicate is dropped BEFORE
// it counts toward any rate, so a retry storm can't also trip the rate limiter
// into blaming a real thread.
export function classifyInbound(
  rec: { id?: unknown; from?: unknown; hops?: unknown; conversation_id?: unknown },
  nowMs: number,
  g: Guards,
  cfg: GuardConfig,
): Decision {
  const id = String(rec.id ?? '')

  // 1) Dedupe — idempotency. Benign (a retry), so quiet.
  if (id && g.deduper.has(id)) {
    return { deliver: false, reason: 'duplicate', detail: `id ${id} already delivered`, loud: false }
  }
  if (id) g.deduper.add(id)

  // 2) Hop ceiling — a thread this deep is a runaway; break it loudly.
  const hops = Number(rec.hops ?? 1) || 1
  if (hops > cfg.maxHops) {
    return { deliver: false, reason: 'hop-limit', detail: `hops=${hops} exceeds ceiling ${cfg.maxHops}`, loud: true }
  }

  const from = String(rec.from ?? 'unknown')
  const conv = String(rec.conversation_id ?? `id-${id}`)
  const threadCount = g.thread.hit(conv, nowMs)
  const pairCount = g.pair.hit(from, nowMs)
  const globalCount = g.global.hit('*', nowMs)

  // 3) Runaway thread — too many exchanges on one conversation, fast.
  if (threadCount > cfg.threadMax) {
    return { deliver: false, reason: 'runaway-thread', detail: `${threadCount} msgs on conversation ${conv} within window`, loud: true }
  }
  // 4) Per-pair flood — one peer sending faster than makes sense.
  if (pairCount > cfg.pairMax) {
    return { deliver: false, reason: 'rate-pair', detail: `${pairCount} msgs from ${from} within window`, loud: true }
  }
  // 5) Global flood — this bot is being buried across all peers.
  if (globalCount > cfg.globalMax) {
    return { deliver: false, reason: 'rate-global', detail: `${globalCount} msgs total within window`, loud: true }
  }

  return { deliver: true, loud: false, nudge: threadCount > cfg.softNudge }
}
