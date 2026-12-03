// How many times a PIN may be guessed (lib/access/pin-guard).

import { describe, expect, test } from 'bun:test'
import { createPinGuard, PIN_GLOBAL_FAILURES } from '../src/lib/access/pin-guard.ts'

const MIN = 60_000
const DAY = 24 * 60 * MIN
const rig = () => {
  const clock = { t: 1_000_000_000_000 }
  const logs: string[] = []
  let checked = 0
  const g = createPinGuard({ now: () => clock.t, log: l => { logs.push(l) } })
  const tryIt = async (ip: string | null, right = false) => {
    const r = await g.attempt(ip, async () => { checked++; return right })
    return r.ok ? 'ok' : r.kind === 'locked' ? `locked ${r.scope}` : r.kind
  }
  return { clock, logs, tryIt, checked: () => checked, guard: g }
}

describe('the PIN throttle', () => {
  test('per address: five wrong, then locked, and the right PIN is not even checked', async () => {
    const r = rig()
    for (let i = 0; i < 4; i++) expect(await r.tryIt('192.0.2.1')).toBe('wrong')
    expect(await r.tryIt('192.0.2.1')).toBe('locked address')
    const n = r.checked()
    expect(await r.tryIt('192.0.2.1', true)).toBe('locked address')
    expect(r.checked()).toBe(n)
    expect(await r.tryIt('192.0.2.2', true)).toBe('ok')
    r.clock.t += 15 * MIN + 1
    expect(await r.tryIt('192.0.2.1', true)).toBe('ok')
  })

  test('everyone together: ten wrong from ten addresses close it for all, longer each time', async () => {
    const r = rig()
    const burst = async (n: number) => { for (let i = 0; i < PIN_GLOBAL_FAILURES; i++) await r.tryIt(`192.0.2.${n * 20 + i}`) }
    await burst(0)
    expect(await r.tryIt('198.51.100.1', true)).toBe('locked everyone')
    r.clock.t += 15 * MIN + 1
    expect(await r.tryIt('198.51.100.1', true)).toBe('ok')
    await burst(1)
    r.clock.t += 15 * MIN + 1
    expect(await r.tryIt('198.51.100.1', true)).toBe('locked everyone')
    r.clock.t += 15 * MIN
    expect(await r.tryIt('198.51.100.1', true)).toBe('ok')
    for (let k = 2; k < 12; k++) { await burst(k); r.clock.t += DAY }
    expect(r.logs.some(l => l.includes('for 1440 min'))).toBe(true)
    expect(r.logs.every(l => !/192\.0\.2.*PIN LOCKED/.test(l))).toBe(true)
    // A week without a wrong one, and it starts over.
    r.clock.t += 9 * DAY
    r.logs.length = 0
    await burst(12)
    expect(r.logs.some(l => l.includes('PIN LOCKED for everyone for 15 min'))).toBe(true)
  })

  test('a right PIN in between clears nothing for everyone', async () => {
    const r = rig()
    for (let i = 0; i < PIN_GLOBAL_FAILURES; i++) {
      await r.tryIt(`192.0.2.${i}`)
      if (i < PIN_GLOBAL_FAILURES - 1) expect(await r.tryIt('198.51.100.1', true)).toBe('ok')
    }
    expect(await r.tryIt('198.51.100.1', true)).toBe('locked everyone')
  })

  test('a guesser who never stops: 70 on the first day, then ten a day', async () => {
    const r = rig()
    const perDay: number[] = []
    for (let day = 0, n = 0; day < 10; day++) {
      const before = r.checked()
      for (let m = 0; m < 24 * 60; m += 5, r.clock.t += 5 * MIN) {
        while ((await r.tryIt(`198.51.${(n >> 8) & 255}.${n++ & 255}`)) === 'wrong');
      }
      perDay.push(r.checked() - before)
    }
    expect(perDay[0]).toBe(70)
    expect(Math.max(...perDay.slice(1))).toBeLessThanOrEqual(10)
  })

  test('wrong ones more than a day old do not count', async () => {
    const r = rig()
    for (let i = 0; i < 30; i++) { expect(await r.tryIt(`192.0.2.${i}`)).toBe('wrong'); r.clock.t += DAY / 8 }
  })

  test('at once: they queue, so a burst cannot pass the limit, and the queue is short', async () => {
    const r = rig()
    let running = 0, most = 0
    const rs = await Promise.all(Array.from({ length: 60 }, (_, i) => r.guard.attempt(`192.0.2.${i}`, async () => {
      running++; most = Math.max(most, running)
      await new Promise(done => setTimeout(done, 1))
      running--
      return false
    })))
    expect(most).toBe(1)
    const kinds = rs.map(x => (x.ok ? 'ok' : x.kind))
    expect(kinds.filter(k => k === 'busy').length).toBe(40)
    expect(kinds.filter(k => k === 'wrong').length).toBe(PIN_GLOBAL_FAILURES - 1)
    expect(kinds.filter(k => k === 'locked').length).toBe(20 - PIN_GLOBAL_FAILURES + 1)
  })

  test('a check that throws does not stop the next one', async () => {
    const r = rig()
    await expect(r.guard.attempt('192.0.2.1', async () => { throw new Error('x') })).rejects.toThrow('x')
    expect(await r.tryIt('192.0.2.1', true)).toBe('ok')
  })
})
