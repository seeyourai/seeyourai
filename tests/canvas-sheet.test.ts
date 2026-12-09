// Where the canvas sheet rests on a phone (ui/canvas/sheet.ts), and how the canvas store keeps it: a new canvas opens
// at half, one that arrives while the sheet is a strip leaves it a strip and marks it New, a Close forgets the place.

import { describe, expect, test } from 'bun:test'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { applyShow, emptyCanvas, type CanvasState } from '../src/lib/channels/canvas.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const S = (await ui('canvas/sheet.ts')) as typeof import('../src/ui/canvas/sheet.ts')
const { createCanvasStore } = (await ui('canvas/store.ts')) as typeof import('../src/ui/canvas/store.ts')

const T0 = new Date('2026-12-05T10:00:00.000Z')
const show = (title: string, prev?: CanvasState, at = T0): CanvasState => {
  const r = applyShow(prev ?? emptyCanvas('helperbot'), { title, view: '/schedules' }, at)
  if (!r.ok) throw new Error(r.error)
  return r.state
}
const later = (n: number) => new Date(T0.getTime() + n * 1000)

describe('the three places', () => {
  test('the handle toggles peek and half, and full comes down to half', () => {
    expect(S.tapHandle('peek')).toBe('half')
    expect(S.tapHandle('half')).toBe('peek')
    expect(S.tapHandle('full')).toBe('half')
  })
  test('the chevron collapses to the strip from anywhere and opens from it', () => {
    expect(S.tapChevron('peek')).toBe('half')
    expect(S.tapChevron('half')).toBe('peek')
    expect(S.tapChevron('full')).toBe('peek')
  })
  test('Escape comes down one step', () => {
    expect(S.stepDown('full')).toBe('half')
    expect(S.stepDown('half')).toBe('peek')
    expect(S.stepDown('peek')).toBe('peek')
  })
  test('the labels say what a tap does', () => {
    expect(S.handleLabel('peek')).toBe('Open the canvas')
    expect(S.handleLabel('half')).toBe('Collapse the canvas')
  })
})

describe('the snap points', () => {
  test('lowest first, in pixels; the strip is lifted clear of the message box', () => {
    expect(S.snapPoints(0, 844)).toEqual(['60px', '591px', '780px'])
    expect(S.snapPoints(65, 844)).toEqual(['125px', '591px', '780px'])
    expect(S.snapPoints(65, 844, 59)).toEqual(['125px', '591px', '721px'])
  })
  test('a short window keeps them in order and apart', () => {
    const [p, h, f] = S.snapPoints(300, 400).map(x => parseInt(x))
    expect(p!).toBeLessThan(h!)
    expect(h!).toBeLessThan(f!)
  })
  test('a snap point maps to its place and back; one that is none of them is half', () => {
    for (const s of ['peek', 'half', 'full'] as const) expect(S.snapOf(S.pointOf(s, 65, 844), 65, 844)).toBe(s)
    expect(S.snapOf('333px', 65, 844)).toBe('half')
    expect(S.snapOf(null, 65, 844)).toBe('half')
  })
  test('the dock is how far the message box top is above the window foot, and 0 without one', () => {
    expect(S.dockFrom(779, 844)).toBe(65)
    expect(S.dockFrom(null, 844)).toBe(0)
    expect(S.dockFrom(900, 844)).toBe(0)
    expect(S.dockFrom(10, 844)).toBe(422)
  })
})

describe('a new canvas', () => {
  test('after none, it opens at half', () => {
    expect(S.onPublish(undefined, false, true, 1)).toEqual({ snap: 'half', seen: 1 })
  })
  test('while the sheet is held, its place is kept and a strip is marked New once the rev moves on', () => {
    const peek = S.moved('peek', 1)
    expect(S.hasNew(peek, 1)).toBe(false)
    const after = S.onPublish(peek, true, true, 2)
    expect(after).toEqual(peek)
    expect(S.hasNew(after, 2)).toBe(true)
    // at half or full there is no mark: the person is looking at it
    expect(S.hasNew(S.moved('half', 1), 2)).toBe(false)
    expect(S.hasNew(undefined, 2)).toBe(false)
  })
  test('nothing shown keeps nothing', () => {
    expect(S.onPublish(S.moved('full', 3), true, false, 4)).toBeUndefined()
  })
})

describe('in the store', () => {
  test('a canvas the store learns of opens at half; the person moves it; a newer canvas leaves it, marked New at peek', () => {
    const store = createCanvasStore(memoryKV())
    expect(store.sheet('helperbot')).toBeUndefined()
    const s1 = show('One')
    store.publish('helperbot', s1)
    expect(store.sheet('helperbot')?.snap).toBe('half')
    store.setSheet('helperbot', 'peek')
    expect(store.sheet('helperbot')).toEqual({ snap: 'peek', seen: s1.rev })
    const s2 = show('Two', s1, later(60))
    store.publish('helperbot', s2)
    expect(store.sheet('helperbot')?.snap).toBe('peek')
    expect(S.hasNew(store.sheet('helperbot'), s2.rev)).toBe(true)
    // opening it is seeing it
    store.setSheet('helperbot', 'half')
    store.setSheet('helperbot', 'peek')
    expect(S.hasNew(store.sheet('helperbot'), s2.rev)).toBe(false)
  })
  test('at full, a newer canvas keeps the sheet at full', () => {
    const store = createCanvasStore(memoryKV())
    const s1 = show('One')
    store.publish('helperbot', s1)
    store.setSheet('helperbot', 'full')
    store.publish('helperbot', show('Two', s1, later(60)))
    expect(store.sheet('helperbot')?.snap).toBe('full')
  })
  test('Close forgets the place: the next canvas opens at half, even from a strip', () => {
    const store = createCanvasStore(memoryKV())
    const s1 = show('One')
    store.publish('helperbot', s1)
    store.setSheet('helperbot', 'peek')
    store.close('helperbot')
    expect(store.sheet('helperbot')).toBeUndefined()
    store.publish('helperbot', show('Two', s1, later(60)))
    expect(store.sheet('helperbot')?.snap).toBe('half')
  })
  test('the bot clearing the canvas forgets the place too', () => {
    const store = createCanvasStore(memoryKV())
    const s1 = show('One')
    store.publish('helperbot', s1)
    store.setSheet('helperbot', 'peek')
    store.publish('helperbot', { ...emptyCanvas('helperbot'), rev: s1.rev + 1, ts: later(30).toISOString() })
    expect(store.sheet('helperbot')).toBeUndefined()
    store.publish('helperbot', show('Two', s1, later(60)))
    expect(store.sheet('helperbot')?.snap).toBe('half')
  })
  test('one bot at peek does not move another', () => {
    const store = createCanvasStore(memoryKV())
    store.publish('helperbot', show('One'))
    store.publish('otherbot', { ...show('Other'), bot: 'otherbot' })
    store.setSheet('helperbot', 'peek')
    expect(store.sheet('otherbot')?.snap).toBe('half')
  })
})
