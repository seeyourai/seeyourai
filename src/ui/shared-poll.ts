// One poll per endpoint, however many parts of the page read it. The bot list down the left (a wide
// screen) and Home read the same five things (the bots, the computers, each bot's verdict, the work and
// what waits on you); with both on the page, each is asked for once per interval, not twice. A value
// is kept after the last reader goes, so a page drawn again starts from it instead of from nothing.
//
// The store is DOM-free (the page and the timers are passed in, as poll.ts takes them), so it is tested
// without a browser; useSharedPoll is the React side.

import { useCallback, useSyncExternalStore } from 'react'
import { startPolling, type PollPage, type PollTimers } from './poll.ts'

/** `seq`: how many reads of this key have come back with news, good or bad (Home's Retry waits for the next). */
export interface Polled<T> { data: T | null; error: string | null; seq?: number }

interface Entry {
  snap: Polled<unknown>
  listeners: Set<() => void>
  fn: () => Promise<unknown>
  everyMs: number
  stop: (() => void) | null
  busy: boolean
}

const EMPTY: Polled<never> = { data: null, error: null }

export interface PollStore {
  /** Start reading `key` (the first reader starts the poll); returns stop (the last one stops it). */
  subscribe(key: string, fn: () => Promise<unknown>, everyMs: number, listener: () => void): () => void
  /** What was last read for `key` (the same object until it changes). */
  get<T>(key: string): Polled<T>
  /** Ask again now (a button that changed something). */
  reload(key: string): void
  /** Set what `key` holds, as if it had just been read (a test, or a picture drawn from known data). */
  prime(key: string, data: unknown): void
  /** How many polls are running (tests). */
  running(): number
}

export function createPollStore(page?: () => PollPage | undefined, timers?: PollTimers): PollStore {
  const entries = new Map<string, Entry>()
  /** Ask once; the promise says whether the read worked, so the poll retries a failure soon (poll.ts retryDelay). */
  const run = (key: string): Promise<boolean> | undefined => {
    const e = entries.get(key)
    // One at a time: a slow answer is not asked for again behind itself.
    if (!e || e.busy) return undefined
    e.busy = true
    const settle = (snap: Polled<unknown>, ok: boolean): boolean => {
      e.snap = snap
      e.busy = false
      for (const l of [...e.listeners]) { try { l() } catch { /* a reader's error is its own */ } }
      return ok
    }
    let asked: Promise<unknown>
    try { asked = e.fn() } catch (err) { asked = Promise.reject(err) }
    return asked.then(
      data => {
        // The very object it already holds (api.ts: an unchanged answer): no reader has anything to draw.
        if (data !== null && data === e.snap.data && e.snap.error === null) { e.busy = false; return true }
        return settle({ data, error: null, seq: (e.snap.seq ?? 0) + 1 }, true)
      },
      err => settle({ data: e.snap.data, error: err instanceof Error ? err.message : String(err), seq: (e.snap.seq ?? 0) + 1 }, false),
    )
  }
  return {
    subscribe(key, fn, everyMs, listener) {
      let e = entries.get(key)
      if (!e) { e = { snap: EMPTY, listeners: new Set(), fn, everyMs, stop: null, busy: false }; entries.set(key, e) }
      e.fn = fn
      e.listeners.add(listener)
      if (!e.stop) { e.everyMs = everyMs; e.stop = startPolling(() => run(key), everyMs, page?.(), timers) }
      const entry = e
      return () => {
        entry.listeners.delete(listener)
        if (entry.listeners.size === 0 && entry.stop) { entry.stop(); entry.stop = null }
      }
    },
    get: <T>(key: string) => (entries.get(key)?.snap ?? EMPTY) as Polled<T>,
    reload: key => { void run(key) },
    prime(key, data) {
      const e = entries.get(key)
      if (e) { e.snap = { data, error: null }; for (const l of [...e.listeners]) l() }
      else entries.set(key, { snap: { data, error: null }, listeners: new Set(), fn: async () => data, everyMs: 0, stop: null, busy: false })
    },
    running: () => [...entries.values()].filter(e => e.stop).length,
  }
}

/** The page's one store. */
export const pollStore = createPollStore(() => (typeof document === 'undefined' ? undefined : document))

/**
 * Read `key` (polled every `everyMs` while the page is visible), shared with every other reader of the
 * same key. The key names what `fn` asks for: two readers with one key must ask for the same thing.
 */
export function useSharedPoll<T>(key: string, fn: () => Promise<T>, everyMs: number, store: PollStore = pollStore): Polled<T> & { reload: () => void } {
  const subscribe = useCallback((l: () => void) => store.subscribe(key, fn, everyMs, l), [key, everyMs, store])
  // The server snapshot is the store's too, so a page drawn to a string (a test) shows what was primed.
  const snap = useSyncExternalStore(subscribe, () => store.get<T>(key), () => store.get<T>(key))
  const reload = useCallback(() => store.reload(key), [key, store])
  return { ...snap, reload }
}
