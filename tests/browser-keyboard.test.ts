import { describe, expect, test } from 'bun:test'
import { isPhoneLike, keyboardWanted, typeBarWanted, sizeChanged, takeoverFullScreen, takeoverPageSize } from '../src/ui/canvas/browser-keyboard.ts'
import { createSizeReporter, type PaneSize } from '../src/ui/canvas/browser-size.ts'

describe('keyboardWanted', () => {
  test('a tap on a non-editable spot never opens it', () => {
    expect(keyboardWanted(false, { t: 'focus', editable: false })).toBe(false)
  })
  test('an editable field in focus opens it, and moving off closes it', () => {
    expect(keyboardWanted(false, { t: 'focus', editable: true })).toBe(false)
    expect(keyboardWanted(true, { t: 'focus', editable: false })).toBe(false)
  })
  test('the keyboard button toggles it', () => {
    expect(keyboardWanted(false, { t: 'button' })).toBe(true)
    expect(keyboardWanted(true, { t: 'button' })).toBe(false)
  })
  test('handing back closes it', () => {
    expect(keyboardWanted(true, { t: 'handback' })).toBe(false)
  })
})

describe('full screen on a phone', () => {
  test('only while taken over, only on a phone', () => {
    expect(isPhoneLike(390, true)).toBe(true)
    expect(isPhoneLike(1280, false)).toBe(false)
    expect(isPhoneLike(800, true)).toBe(false)
    expect(takeoverFullScreen(true, true)).toBe(true)
    expect(takeoverFullScreen(false, true)).toBe(false)
    expect(takeoverFullScreen(true, false)).toBe(false)
  })
})

describe('takeoverPageSize', () => {
  test('is the viewport less the bars', () => {
    expect(takeoverPageSize({ width: 390, height: 800 }, 96, 3)).toEqual({ width: 390, height: 704, scale: 3 })
  })
  test('rotating swaps the sides', () => {
    expect(takeoverPageSize({ width: 800, height: 390 }, 96, 3)).toEqual({ width: 800, height: 294, scale: 3 })
  })
  test('nothing to measure gives null', () => {
    expect(takeoverPageSize({ width: 0, height: 0 }, 96, 2)).toBeNull()
    expect(takeoverPageSize({ width: 390, height: 50 }, 96, 2)).toBeNull()
  })
  test('sizeChanged ignores a repeat', () => {
    const a: PaneSize = { width: 390, height: 704, scale: 3 }
    expect(sizeChanged(null, a)).toBe(true)
    expect(sizeChanged(a, { ...a })).toBe(false)
    expect(sizeChanged(a, { ...a, width: 800 })).toBe(true)
  })
  test('a rotation burst sends one size once it settles (injected clock)', () => {
    const sent: PaneSize[] = []
    let now = 0
    const timers: { at: number; fn: () => void }[] = []
    const r = createSizeReporter({
      send: s => sent.push(s),
      schedule: (fn, ms) => { const t = { at: now + ms, fn }; timers.push(t); return t },
      cancel: t => { const i = timers.indexOf(t as never); if (i >= 0) timers.splice(i, 1) },
      debounceMs: 300,
    })
    const portrait = takeoverPageSize({ width: 390, height: 800 }, 96, 3)!
    r.report(portrait)
    expect(sent).toEqual([portrait])
    r.report(takeoverPageSize({ width: 500, height: 600 }, 96, 3)!)
    const landscape = takeoverPageSize({ width: 800, height: 390 }, 96, 3)!
    r.report(landscape)
    now = 300
    for (const t of timers.splice(0)) t.fn()
    expect(sent).toEqual([portrait, landscape])
  })
})

describe('typeBarWanted', () => {
  test('only while controlling on a phone with a text field in focus', () => {
    expect(typeBarWanted(true, true, true)).toBe(true)
    expect(typeBarWanted(true, true, false)).toBe(false)
    expect(typeBarWanted(false, true, true)).toBe(false)
    expect(typeBarWanted(true, false, true)).toBe(false)
  })
})
