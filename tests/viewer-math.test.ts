// The picture viewer's gesture rules: scale clamp, pan bounds, zoom about a point, pinch, wheel and
// swipe. Numbers in, numbers out: no browser, no clock (a swipe's duration is an input).

import { describe, expect, test } from 'bun:test'
import {
  DOUBLE_TAP_SCALE, HOME, MAX_SCALE, SWIPE, classifySwipe, clampScale, clampView, distance, isZoomed, midpoint, panLimit,
  pinchView, toggleZoom, transformOf, wheelScale, zoomAbout,
} from '../src/ui/viewer-math.ts'

const stage = { w: 400, h: 800 }
// A 4:3 picture fitted to the stage width.
const content = { w: 400, h: 300 }

describe('clampScale', () => {
  test('stays between 1 and the maximum; nonsense is 1', () => {
    expect(clampScale(0.2)).toBe(1)
    expect(clampScale(2)).toBe(2)
    expect(clampScale(99)).toBe(MAX_SCALE)
    expect(clampScale(Number.NaN)).toBe(1)
    expect(clampScale(Infinity)).toBe(1)
  })
})

describe('panLimit', () => {
  test('no pan on an axis the picture does not overflow', () => {
    expect(panLimit(stage, content, 1)).toEqual({ x: 0, y: 0 })
    // Doubled, it is 800 wide on a 400 stage: 200 either side; 600 tall on 800: no vertical pan.
    expect(panLimit(stage, content, 2)).toEqual({ x: 200, y: 0 })
  })
  test('grows with the scale', () => {
    expect(panLimit(stage, content, 4)).toEqual({ x: 600, y: 200 })
  })
})

describe('clampView', () => {
  test('a pan past the edge is pulled back to it', () => {
    expect(clampView({ scale: 2, x: 999, y: 50 }, stage, content)).toEqual({ scale: 2, x: 200, y: 0 })
    expect(clampView({ scale: 4, x: -999, y: -999 }, stage, content)).toEqual({ scale: 4, x: -600, y: -200 })
  })
  test('not zoomed means centred, whatever the offset', () => {
    expect(clampView({ scale: 1, x: 30, y: 30 }, stage, content)).toEqual(HOME)
    expect(clampView({ scale: 1.01, x: 30, y: 30 }, stage, content)).toEqual(HOME)
  })
  test('a scale out of range is brought in', () => {
    expect(clampView({ scale: 40, x: 0, y: 0 }, stage, content).scale).toBe(MAX_SCALE)
  })
})

describe('zoomAbout', () => {
  test('the point under the finger stays under it', () => {
    // Zoom 1 -> 2 about a point 100px right of centre: the picture shifts 100px left, so that point has not moved.
    expect(zoomAbout(HOME, 2, { x: 100, y: 0 }, stage, content)).toEqual({ scale: 2, x: -100, y: 0 })
  })
  test('about the centre it does not move', () => {
    expect(zoomAbout(HOME, 3, { x: 0, y: 0 }, stage, content)).toEqual({ scale: 3, x: 0, y: 0 })
  })
  test('near an edge it stops at the edge instead of showing a gap', () => {
    expect(zoomAbout(HOME, 2, { x: 190, y: 0 }, stage, content).x).toBe(-190)
    expect(zoomAbout(HOME, 2, { x: 199.9, y: 0 }, stage, content).x).toBeGreaterThanOrEqual(-200)
  })
  test('zooming back out to 1 recentres', () => {
    expect(zoomAbout({ scale: 3, x: 120, y: 40 }, 1, { x: 50, y: 50 }, stage, content)).toEqual(HOME)
  })
})

describe('toggleZoom (double tap)', () => {
  test('zooms in on the tapped point, then back out', () => {
    const z = toggleZoom(HOME, { x: 100, y: 0 }, stage, content)
    expect(z.scale).toBe(DOUBLE_TAP_SCALE)
    expect(isZoomed(z)).toBe(true)
    expect(toggleZoom(z, { x: 0, y: 0 }, stage, content)).toEqual(HOME)
  })
})

describe('pinchView', () => {
  const mid = { x: 0, y: 0 }
  test('fingers twice as far apart: twice the scale', () => {
    expect(pinchView(HOME, 100, mid, 200, mid, stage, content)).toEqual({ scale: 2, x: 0, y: 0 })
  })
  test('closer together than they started: zoomed out, and never below 1', () => {
    expect(pinchView({ scale: 2, x: 0, y: 0 }, 200, mid, 100, mid, stage, content)).toEqual(HOME)
    expect(pinchView(HOME, 100, mid, 10, mid, stage, content)).toEqual(HOME)
  })
  test('the picture follows the fingers’ midpoint', () => {
    const v = pinchView({ scale: 2, x: 0, y: 0 }, 100, { x: 0, y: 0 }, 100, { x: -60, y: 0 }, stage, content)
    expect(v).toEqual({ scale: 2, x: -60, y: 0 })
  })
  test('capped at the maximum', () => {
    expect(pinchView(HOME, 10, mid, 1000, mid, stage, content).scale).toBe(MAX_SCALE)
  })
  test('two fingers on the same spot (a zero start distance) change nothing', () => {
    expect(pinchView(HOME, 0, mid, 50, mid, stage, content)).toEqual(HOME)
  })
})

describe('wheelScale', () => {
  test('wheel up (negative delta) zooms in, down zooms out, and it never leaves 1..max', () => {
    expect(wheelScale(1, -100, false)).toBeGreaterThan(1)
    expect(wheelScale(2, 100, false)).toBeLessThan(2)
    expect(wheelScale(1, 500, false)).toBe(1)
    expect(wheelScale(MAX_SCALE, -5000, false)).toBe(MAX_SCALE)
  })
  test('a trackpad pinch (ctrl + small deltas) moves faster per unit than a plain wheel', () => {
    expect(wheelScale(1, -10, true)).toBeGreaterThan(wheelScale(1, -10, false))
  })
})

describe('geometry helpers', () => {
  test('distance and midpoint', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5)
    expect(midpoint({ x: 0, y: 10 }, { x: 10, y: 20 })).toEqual({ x: 5, y: 15 })
  })
  test('transformOf', () => {
    expect(transformOf({ scale: 2, x: 10, y: -5 }, { x: 1, y: 1 })).toBe('translate3d(11.00px, -4.00px, 0) scale(2.0000)')
  })
})

describe('classifySwipe', () => {
  const slow = 600 // ms
  test('a long slow drag left is next, right is previous', () => {
    expect(classifySwipe({ dx: -150, dy: 10, ms: slow }, stage)).toBe('next')
    expect(classifySwipe({ dx: 150, dy: -10, ms: slow }, stage)).toBe('prev')
  })
  test('a short slow drag does nothing; the threshold is the larger of 48px and 18% of the width', () => {
    expect(classifySwipe({ dx: -30, dy: 0, ms: slow }, stage)).toBe('none')
    expect(classifySwipe({ dx: -SWIPE.minX + 1, dy: 0, ms: slow }, { w: 100, h: 800 })).toBe('none')
    expect(classifySwipe({ dx: -SWIPE.minX, dy: 0, ms: slow }, { w: 100, h: 800 })).toBe('next')
    // On a wide stage 18% is further than 48px.
    expect(classifySwipe({ dx: -100, dy: 0, ms: slow }, { w: 1000, h: 800 })).toBe('none')
    expect(classifySwipe({ dx: -180, dy: 0, ms: slow }, { w: 1000, h: 800 })).toBe('next')
  })
  test('a short but quick flick counts', () => {
    expect(classifySwipe({ dx: -30, dy: 0, ms: 40 }, stage)).toBe('next')
    expect(classifySwipe({ dx: -10, dy: 0, ms: 5 }, stage)).toBe('none') // too short even for a flick
  })
  test('down closes; up does not', () => {
    expect(classifySwipe({ dx: 5, dy: 200, ms: slow }, stage)).toBe('close')
    expect(classifySwipe({ dx: 0, dy: -200, ms: slow }, stage)).toBe('none')
    expect(classifySwipe({ dx: 0, dy: 50, ms: slow }, stage)).toBe('none')
    expect(classifySwipe({ dx: 0, dy: 60, ms: 50 }, stage)).toBe('close')
  })
  test('a diagonal with no clear direction does nothing', () => {
    expect(classifySwipe({ dx: -150, dy: 140, ms: slow }, stage)).toBe('none')
    expect(classifySwipe({ dx: 100, dy: 100, ms: slow }, stage)).toBe('none')
  })
  test('a zero duration is not a divide by zero', () => {
    expect(classifySwipe({ dx: -30, dy: 0, ms: 0 }, stage)).toBe('next')
  })
})
