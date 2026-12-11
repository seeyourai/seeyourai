// What a held canvas does by itself: opens, shows the bar, or stays hidden. The clock is passed in; no sleeping.

import { describe, expect, test } from 'bun:test'

const ui = (f: string) => import(`../src/ui/${f}`)
const { presence, AUTO_OPEN_MS, BAR_MAX_MS } = (await ui('canvas/presence.ts')) as typeof import('../src/ui/canvas/presence.ts')
const { createCanvasStore } = (await ui('canvas/store.ts')) as typeof import('../src/ui/canvas/store.ts')

const T0 = Date.parse('2026-12-05T10:00:00.000Z')
const ts = new Date(T0).toISOString()
const MIN = 60_000
const p = (over: Partial<Parameters<typeof presence>[0]> & { age?: number }) =>
  presence({ held: true, dismissed: false, ts, now: T0 + (over.age ?? 0), ...over })

describe('presence', () => {
  test('a fresh canvas opens by itself', () => {
    expect(p({ age: 0 })).toBe('open')
    expect(p({ age: AUTO_OPEN_MS })).toBe('open')
  })
  test('a little older: the bar only', () => {
    expect(p({ age: AUTO_OPEN_MS + 1 })).toBe('bar')
    expect(p({ age: BAR_MAX_MS })).toBe('bar')
  })
  test('days old: nothing by itself', () => {
    expect(p({ age: BAR_MAX_MS + 1 })).toBe('hidden')
    expect(p({ age: 4 * 24 * 60 * MIN })).toBe('hidden')
  })
  test('closed: hidden, fresh or not', () => {
    expect(p({ dismissed: true, age: 0 })).toBe('hidden')
    expect(p({ dismissed: true, age: 60 * MIN })).toBe('hidden')
  })
  test('nothing held, or brought back on purpose', () => {
    expect(p({ held: false })).toBe('hidden')
    expect(p({ forced: true, age: 4 * 24 * 60 * MIN })).toBe('open')
  })
  test('a time that is not one does not count as old', () => {
    expect(presence({ held: true, dismissed: false, ts: 'junk', now: T0 })).toBe('open')
  })
})

describe('the store with a clock', () => {
  const kv = () => { const m = new Map<string, string>(); return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v) } } }
  const canvas = { v: 1 as const, bot: 'helperbot', rev: 1, epoch: 1, kind: 'view' as const, path: '/activity', title: 'Your decisions', ts }
  test('an old canvas never opens; the menu brings it back; closing sticks', () => {
    let now = T0 + 4 * 24 * 60 * MIN
    const s = createCanvasStore(kv(), () => now)
    s.publish('helperbot', canvas)
    expect(s.visible('helperbot')).toBe(false)
    expect(s.closed('helperbot')).toBe(false)
    expect(s.held('helperbot')).toBe(true)
    s.reopen('helperbot')
    expect(s.visible('helperbot')).toBe(true)
    s.close('helperbot')
    expect(s.visible('helperbot')).toBe(false)
    expect(s.held('helperbot')).toBe(true)
    // something new shows again
    now = T0 + 4 * 24 * 60 * MIN + 5 * MIN
    s.publish('helperbot', { ...canvas, rev: 2, epoch: 2, ts: new Date(now).toISOString() })
    expect(s.visible('helperbot')).toBe(true)
  })
  test('a fresh canvas closed on a device stays closed after a reload', () => {
    const store = kv()
    const a = createCanvasStore(store, () => T0 + MIN)
    a.publish('helperbot', canvas)
    expect(a.visible('helperbot')).toBe(true)
    a.close('helperbot')
    const b = createCanvasStore(store, () => T0 + 2 * MIN)
    b.publish('helperbot', canvas)
    expect(b.visible('helperbot')).toBe(false)
  })
  test('a canvas a little old shows the bar', () => {
    const s = createCanvasStore(kv(), () => T0 + 60 * MIN)
    s.publish('helperbot', canvas)
    expect(s.closed('helperbot')).toBe(true)
    expect(s.visible('helperbot')).toBe(false)
  })
})
