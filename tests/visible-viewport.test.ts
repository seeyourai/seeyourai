import { describe, expect, test } from 'bun:test'
import { isSoftwareKeyboardOpen, visibleViewportBox } from '../src/ui/visible-viewport.ts'

describe('visibleViewportBox', () => {
  test('full screen when keyboard is closed', () => {
    expect(visibleViewportBox({ layoutHeight: 844, height: 844, offsetTop: 0, scale: 1 })).toEqual({
      top: 0,
      height: 844,
    })
  })

  test('falls back to layoutHeight when visualViewport is absent', () => {
    expect(visibleViewportBox({ layoutHeight: 844 })).toEqual({
      top: 0,
      height: 844,
    })
  })

  test('Android Chrome keyboard: visualViewport shrinks without offsetTop', () => {
    expect(visibleViewportBox({ layoutHeight: 844, height: 520, offsetTop: 0, scale: 1 })).toEqual({
      top: 0,
      height: 520,
    })
  })

  test('iOS Safari / standalone keyboard: visualViewport shrinks AND pans offsetTop', () => {
    expect(visibleViewportBox({ layoutHeight: 844, height: 520, offsetTop: 324, scale: 1 })).toEqual({
      top: 324,
      height: 520,
    })
  })

  test('pinch-zoomed (scale !== 1) falls back to layoutHeight at top 0', () => {
    expect(visibleViewportBox({ layoutHeight: 844, height: 422, offsetTop: 150, scale: 2 })).toEqual({
      top: 0,
      height: 844,
    })
  })

  test('clamps negative rubber-band offsetTop to 0 and rounds fractional pixels', () => {
    expect(visibleViewportBox({ layoutHeight: 844, height: 519.6, offsetTop: -12.4, scale: 1 })).toEqual({
      top: 0,
      height: 520,
    })
    expect(visibleViewportBox({ layoutHeight: 844, height: 519.6, offsetTop: 324.4, scale: 1 })).toEqual({
      top: 324,
      height: 520,
    })
  })

  test('handles zero or non-finite values safely', () => {
    expect(visibleViewportBox({ layoutHeight: 844, height: 0, offsetTop: 100 })).toEqual({
      top: 0,
      height: 844,
    })
    expect(visibleViewportBox({ layoutHeight: 844, height: Number.NaN, offsetTop: Number.NaN })).toEqual({
      top: 0,
      height: 844,
    })
  })
})

describe('isSoftwareKeyboardOpen', () => {
  test('false when visualViewport matches layoutHeight or shrinks only for browser bars', () => {
    expect(isSoftwareKeyboardOpen({ layoutHeight: 844, height: 844, offsetTop: 0, scale: 1 })).toBe(false)
    expect(isSoftwareKeyboardOpen({ layoutHeight: 844, height: 780, offsetTop: 0, scale: 1 })).toBe(false)
    expect(isSoftwareKeyboardOpen({ layoutHeight: 844 })).toBe(false)
  })

  test('true when visualViewport shrinks by at least 120px at scale 1', () => {
    expect(isSoftwareKeyboardOpen({ layoutHeight: 844, height: 520, offsetTop: 324, scale: 1 })).toBe(true)
    expect(isSoftwareKeyboardOpen({ layoutHeight: 844, height: 520, offsetTop: 0, scale: 1 })).toBe(true)
  })

  test('false when pinch-zoomed or given invalid numbers', () => {
    expect(isSoftwareKeyboardOpen({ layoutHeight: 844, height: 422, offsetTop: 150, scale: 2 })).toBe(false)
    expect(isSoftwareKeyboardOpen({ layoutHeight: 844, height: 0, offsetTop: 0, scale: 1 })).toBe(false)
    expect(isSoftwareKeyboardOpen({ layoutHeight: 844, height: Number.NaN, offsetTop: 0, scale: 1 })).toBe(false)
  })
})
