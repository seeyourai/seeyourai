// Tests for startPolling — the dashboard's poll loop: now, then on an interval, but never while
// the tab is hidden. A fake page and fake timers stand in for the browser; no real time passes.

import { describe, expect, test } from 'bun:test'
import { startPolling, type PollPage, type PollTimers } from '../src/ui/poll.ts'

function fakePage(hidden = false) {
  const fns = new Set<() => void>()
  const page: PollPage & { hidden: boolean } = {
    hidden,
    addEventListener: (t, fn) => { if (t === 'visibilitychange') fns.add(fn) },
    removeEventListener: (t, fn) => { if (t === 'visibilitychange') fns.delete(fn) },
  }
  return { page, listeners: fns, set(h: boolean) { page.hidden = h; for (const f of [...fns]) f() } }
}

function fakeTimers() {
  const live = new Map<number, () => void>()
  let next = 1
  const timers: PollTimers = {
    setInterval: fn => { live.set(next, fn); return next++ },
    clearInterval: h => { live.delete(h as number) },
  }
  return { timers, live, tick() { for (const fn of [...live.values()]) fn() } }
}

describe('startPolling', () => {
  test('polls now and on every tick while visible', () => {
    const { page } = fakePage()
    const t = fakeTimers()
    let runs = 0
    startPolling(() => runs++, 60_000, page, t.timers)
    expect(runs).toBe(1)
    t.tick()
    t.tick()
    expect(runs).toBe(3)
  })

  test('a hidden tab polls nothing; showing it polls at once and resumes', () => {
    const p = fakePage()
    const t = fakeTimers()
    let runs = 0
    startPolling(() => runs++, 60_000, p.page, t.timers)
    p.set(true)
    expect(t.live.size).toBe(0) // interval cleared, nothing to tick
    t.tick()
    expect(runs).toBe(1)
    p.set(false)
    expect(runs).toBe(2) // refreshed on show
    t.tick()
    expect(runs).toBe(3)
    expect(t.live.size).toBe(1)
  })

  test('mounted in a hidden tab, it waits until shown', () => {
    const p = fakePage(true)
    const t = fakeTimers()
    let runs = 0
    startPolling(() => runs++, 60_000, p.page, t.timers)
    expect(runs).toBe(0)
    p.set(false)
    expect(runs).toBe(1)
  })

  test('stop clears the interval and the listener', () => {
    const p = fakePage()
    const t = fakeTimers()
    let runs = 0
    const stop = startPolling(() => runs++, 60_000, p.page, t.timers)
    stop()
    expect(t.live.size).toBe(0)
    expect(p.listeners.size).toBe(0)
    p.set(false)
    t.tick()
    expect(runs).toBe(1)
  })

  test('everyMs <= 0 runs once and sets nothing up', () => {
    const p = fakePage()
    const t = fakeTimers()
    let runs = 0
    startPolling(() => runs++, 0, p.page, t.timers)
    expect(runs).toBe(1)
    expect(t.live.size).toBe(0)
    expect(p.listeners.size).toBe(0)
  })

  test('with no page it polls as if always visible', () => {
    const t = fakeTimers()
    let runs = 0
    startPolling(() => runs++, 1000, undefined, t.timers)
    t.tick()
    expect(runs).toBe(2)
  })
  test('a slow answer is not asked for again behind itself', async () => {
    const t = fakeTimers()
    let runs = 0
    let answer: () => void = () => {}
    startPolling(() => { runs++; return new Promise<void>(r => { answer = r }) }, 3000, undefined, t.timers)
    expect(runs).toBe(1)
    // The dashboard takes 30 s to answer a 3 s poll: ten ticks pass with the first ask still open.
    for (let i = 0; i < 10; i++) t.tick()
    expect(runs).toBe(1)
    answer()
    await Promise.resolve()
    await Promise.resolve()
    t.tick()
    expect(runs).toBe(2)
  })

  test('a failed answer frees the next tick too', async () => {
    const t = fakeTimers()
    let runs = 0
    startPolling(() => { runs++; return Promise.reject(new Error('down')) }, 3000, undefined, t.timers)
    await Promise.resolve()
    await Promise.resolve()
    t.tick()
    expect(runs).toBe(2)
  })
})
