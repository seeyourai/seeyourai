import { describe, expect, test } from 'bun:test'
import { containRect, createSizeReporter, requestedSize, type PaneSize } from '../src/ui/canvas/browser-size.ts'

describe('requestedSize', () => {
  test('reports CSS size with the pixel ratio and ignores an empty pane', () => {
    expect(requestedSize(390, 600, 3)).toEqual({ width: 390, height: 600, scale: 3 })
    expect(requestedSize(800.4, 1100.6, 1)).toEqual({ width: 800, height: 1101, scale: 1 })
    expect(requestedSize(0, 600, 2)).toBeNull()
    expect(requestedSize(400, 300, Number.NaN)).toEqual({ width: 400, height: 300, scale: 1 })
  })
})

describe('containRect', () => {
  test('centres a wide picture in a tall pane', () => {
    expect(containRect({ width: 400, height: 800 }, { width: 960, height: 480 })).toEqual({ x: 0, y: 300, width: 400, height: 200 })
  })
  test('centres a tall picture in a wide pane', () => {
    expect(containRect({ width: 800, height: 400 }, { width: 300, height: 400 })).toEqual({ x: 250, y: 0, width: 300, height: 400 })
  })
  test('scales a small picture up to fill', () => {
    expect(containRect({ width: 800, height: 1100 }, { width: 540, height: 720 })?.width).toBe(800)
  })
  test('is null before the picture has loaded', () => {
    expect(containRect({ width: 800, height: 400 }, { width: 0, height: 0 })).toBeNull()
  })
})

describe('createSizeReporter', () => {
  const rig = () => {
    const sent: PaneSize[] = []
    const timers: { fn: () => void; ms: number }[] = []
    const r = createSizeReporter({
      send: s => sent.push(s),
      schedule: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t },
      cancel: t => { const i = timers.indexOf(t as never); if (i >= 0) timers.splice(i, 1) },
      debounceMs: 200,
    })
    return { r, sent, timers }
  }

  test('sends the first size at once and only the last of a burst after it settles', () => {
    const { r, sent, timers } = rig()
    r.report({ width: 800, height: 600, scale: 1 })
    expect(sent).toEqual([{ width: 800, height: 600, scale: 1 }])
    r.report({ width: 810, height: 600, scale: 1 })
    r.report({ width: 820, height: 600, scale: 1 })
    r.report({ width: 830, height: 600, scale: 1 })
    expect(sent).toHaveLength(1)
    expect(timers).toHaveLength(1)
    timers[0]!.fn()
    expect(sent.at(-1)).toEqual({ width: 830, height: 600, scale: 1 })
    expect(sent).toHaveLength(2)
  })

  test('does not repeat an unchanged size, and a new socket gets it again', () => {
    const { r, sent, timers } = rig()
    r.report({ width: 800, height: 600, scale: 1 })
    r.report({ width: 800, height: 600, scale: 1 })
    timers[0]!.fn()
    expect(sent).toHaveLength(1)
    r.reset()
    r.report({ width: 800, height: 600, scale: 1 })
    expect(sent).toHaveLength(2)
  })

  test('dispose drops a pending size', () => {
    const { r, sent, timers } = rig()
    r.report({ width: 800, height: 600, scale: 1 })
    r.report({ width: 900, height: 600, scale: 1 })
    r.dispose()
    expect(timers).toHaveLength(0)
    expect(sent).toHaveLength(1)
  })
})
