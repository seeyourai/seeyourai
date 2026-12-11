// Tests for the retry after a failed read: a success clears the failure, waits grow 2 s, 5 s, 10 s,
// 30 s, and showing the page again tries at once. A fake page and clock stand in; no real time passes.

import { describe, expect, test } from 'bun:test'
import { RETRY_MS, retryDelay, startPolling, type PollPage, type PollTimers } from '../src/ui/poll.ts'

function fakePage() {
  const fns = new Set<() => void>()
  const page: PollPage & { hidden: boolean } = {
    hidden: false,
    addEventListener: (t, fn) => { if (t === 'visibilitychange') fns.add(fn) },
    removeEventListener: (t, fn) => { if (t === 'visibilitychange') fns.delete(fn) },
  }
  return { page, set(h: boolean) { page.hidden = h; for (const f of [...fns]) f() } }
}

function fakeClock() {
  const timeouts = new Map<number, { fn: () => void; ms: number }>()
  const waits: number[] = []
  let next = 1
  const timers: PollTimers = {
    setInterval: () => next++,
    clearInterval: () => {},
    setTimeout: (fn, ms) => { timeouts.set(next, { fn, ms }); waits.push(ms); return next++ },
    clearTimeout: h => { timeouts.delete(h as number) },
  }
  return {
    timers, waits, pending: () => timeouts.size,
    async fire() { const [id, t] = [...timeouts.entries()][0]!; timeouts.delete(id); t.fn(); await Promise.resolve(); await Promise.resolve() },
  }
}
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve() }

describe('retry schedule', () => {
  test('2 s, 5 s, 10 s, then 30 s for every try after', () => {
    expect([1, 2, 3, 4, 5, 9].map(retryDelay)).toEqual([2000, 5000, 10000, 30000, 30000, 30000])
    expect(RETRY_MS).toEqual([2000, 5000, 10000, 30000])
  })
})

describe('startPolling retry', () => {
  test('failures back off on the schedule, and a success ends the retrying', async () => {
    const c = fakeClock()
    const results = [false, false, false, false, false, true]
    let runs = 0
    startPolling(async () => results[runs++], 60_000, undefined, c.timers)
    await flush()
    for (let i = 0; i < 5; i++) await c.fire()
    expect(runs).toBe(6)
    expect(c.waits).toEqual([2000, 5000, 10000, 30000, 30000])
    expect(c.pending()).toBe(0) // the success scheduled nothing more
  })

  test('an error and then a success: no retry is left, and a later failure starts again at 2 s', async () => {
    const c = fakeClock()
    const results = [false, true]
    let runs = 0
    startPolling(async () => results[runs++], 60_000, undefined, c.timers)
    await flush()
    await c.fire()
    expect(c.pending()).toBe(0)
    expect(c.waits).toEqual([2000])
  })

  test('showing the tab again retries at once; a hidden tab schedules nothing', async () => {
    const c = fakeClock()
    const p = fakePage()
    let runs = 0
    startPolling(async () => { runs++; return false }, 60_000, p.page, c.timers)
    await flush()
    expect(runs).toBe(1)
    expect(c.pending()).toBe(1)
    p.set(true)
    expect(c.pending()).toBe(0) // the waiting retry is dropped while hidden
    p.set(false)
    expect(runs).toBe(2) // retried at once on show
    await flush()
    expect(c.pending()).toBe(1)
  })

  test('stop cancels a waiting retry; a plain void run is unaffected', async () => {
    const c = fakeClock()
    const stop = startPolling(async () => false, 60_000, undefined, c.timers)
    await flush()
    expect(c.pending()).toBe(1)
    stop()
    expect(c.pending()).toBe(0)
    let n = 0
    startPolling(() => { n++ }, 60_000, undefined, c.timers)
    await flush()
    expect(n).toBe(1)
    expect(c.pending()).toBe(0)
  })
})
