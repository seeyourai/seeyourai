// When the computer counts as unreachable (src/ui/reach.ts), on a clock of the test's own.

import { describe, expect, test } from 'bun:test'
import { AGAIN_MS, createReach, LAST_KEY, reachedWhen, REACH_MS } from '../src/ui/reach.ts'

function rig(stored: Record<string, string> = {}) {
  let now = 1_000_000
  let ids = 0
  let back = 0
  let hidden = false
  const timers = new Map<number, { at: number; fn: () => void }>()
  const asks: { at: number; ms: number; say: (ok: boolean) => Promise<void> }[] = []
  const tick = () => new Promise<void>(r => queueMicrotask(() => queueMicrotask(r)))
  const reach = createReach({
    probe: ms => new Promise<boolean>(resolve => {
      asks.push({ at: now, ms, say: async ok => { resolve(ok); await tick() } })
    }),
    now: () => now,
    setTimeout: (fn, ms) => { timers.set(++ids, { at: now + ms, fn }); return ids },
    clearTimeout: h => { timers.delete(h as number) },
    store: { get: k => stored[k] ?? null, set: (k, v) => { stored[k] = v } },
    hidden: () => hidden,
    onBack: () => { back++ },
  })
  const pass = (ms: number) => {
    const end = now + ms
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!next) break
      timers.delete(next[0]); now = next[1].at; next[1].fn()
    }
    now = end
  }
  return { reach, asks, pass, stored, now: () => now, back: () => back, hide: (h: boolean) => { hidden = h } }
}

/** A computer that answers nothing: both asks of a check run out at REACH_MS. */
async function goDown(r: ReturnType<typeof rig>) {
  r.reach.check()
  r.pass(REACH_MS)
  await r.asks.at(-2)!.say(false)
  await r.asks.at(-1)!.say(false)
}

describe('reach', () => {
  test('a computer that answers nothing is unreachable after ten seconds, not before', async () => {
    const r = rig()
    r.reach.check()
    r.pass(5_000)
    expect(r.asks.map(a => a.ms)).toEqual([10_000, 5_000])
    expect(r.reach.get().down).toBe(false)
    r.pass(5_000)
    await r.asks[0]!.say(false)
    expect(r.reach.get().down).toBe(false)
    await r.asks[1]!.say(false)
    expect(r.reach.get()).toMatchObject({ down: true, seen: false, lastAt: null })
  })

  test('one slow answer is not unreachable', async () => {
    const r = rig()
    r.reach.check()
    r.pass(9_000)
    await r.asks[0]!.say(true)
    await r.asks[1]!.say(false)
    expect(r.reach.get()).toMatchObject({ down: false, seen: true })
  })

  test('a read answered meanwhile ends the check', async () => {
    const r = rig()
    r.reach.check()
    r.reach.answered()
    await r.asks[0]!.say(false)
    r.pass(REACH_MS)
    expect(r.asks.length).toBe(1)
    expect(r.reach.get().down).toBe(false)
  })

  test('a network that refuses at once is asked a second time before it counts', async () => {
    const r = rig()
    r.reach.check()
    await r.asks[0]!.say(false)
    expect(r.reach.get().down).toBe(false)
    r.pass(2_000)
    expect(r.asks.length).toBe(2)
    await r.asks[1]!.say(false)
    expect(r.reach.get().down).toBe(true)
  })

  test('it goes on by itself: asked again, and back says so once', async () => {
    const r = rig()
    await goDown(r)
    r.pass(AGAIN_MS)
    expect(r.asks.length).toBe(3)
    expect(r.reach.get().trying).toBe(true)
    await r.asks[2]!.say(false)
    r.pass(AGAIN_MS)
    await r.asks[3]!.say(true)
    expect(r.reach.get()).toMatchObject({ down: false, seen: true, trying: false })
    expect(r.back()).toBe(1)
    r.pass(60_000)
    expect(r.asks.length).toBe(4)
  })

  test('Try again asks at once; a page out of sight is not asked', async () => {
    const r = rig()
    await goDown(r)
    r.hide(true)
    r.pass(60_000)
    expect(r.asks.length).toBe(2)
    r.reach.tryNow()
    r.reach.tryNow()
    expect(r.asks.length).toBe(3)
  })

  test('when it last answered is kept on the device for the next page', () => {
    const r = rig()
    r.reach.answered()
    expect(r.stored[LAST_KEY]).toBe(String(r.now()))
    expect(rig(r.stored).reach.get()).toMatchObject({ lastAt: r.now(), seen: false })
  })

  test('the time it last answered, in words', () => {
    const at = new Date(2030, 2, 10, 15, 42).getTime()
    expect(reachedWhen(at, new Date(2030, 2, 10, 18, 0).getTime())).toBe('3:42 PM')
    expect(reachedWhen(at, new Date(2030, 2, 11, 1, 0).getTime())).toBe('yesterday at 3:42 PM')
    expect(reachedWhen(at, new Date(2030, 2, 14).getTime())).toBe('Mar 10 at 3:42 PM')
  })
})
