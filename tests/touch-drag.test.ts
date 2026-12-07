// Moving a card by finger: long press, swipe or tap; where a held card lands; edge auto-scroll.

import { describe, expect, test } from 'bun:test'
import { edgeScroll, EDGE_MAX_SPEED, EDGE_PX, LONG_PRESS_MS, MOVE_SLOP, pressNext, touchTarget, type Box, type LaneBox } from '../src/ui/touch-drag.ts'

const press = { x: 100, y: 200, at: 1000 }

describe('press, swipe or tap', () => {
  test('still deciding before the time is up', () => {
    expect(pressNext(press, { type: 'time', now: 1000 + LONG_PRESS_MS - 1 })).toBe('wait')
    expect(pressNext(press, { type: 'move', x: 103, y: 202, now: 1100 })).toBe('wait')
  })
  test('held the time without wandering lifts the card', () => {
    expect(pressNext(press, { type: 'time', now: 1000 + LONG_PRESS_MS })).toBe('lift')
    expect(pressNext(press, { type: 'move', x: 100 + MOVE_SLOP, y: 200, now: 1400 })).toBe('lift')
  })
  test('moving first is a swipe, the page scrolls as usual', () => {
    expect(pressNext(press, { type: 'move', x: 100, y: 200 + MOVE_SLOP + 1, now: 1050 })).toBe('scroll')
    expect(pressNext(press, { type: 'move', x: 130, y: 200, now: 1050 })).toBe('scroll')
  })
  test('coming up first is a tap', () => {
    expect(pressNext(press, { type: 'up', now: 1120 })).toBe('tap')
  })
})

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom })
// Two lanes side by side; the first has cards A, B, C each 60 high with a gap of 8.
const lanes: LaneBox[] = [
  { lane: 'To Do', box: box(0, 0, 300, 600), cards: [
    { id: 'A', box: box(10, 10, 290, 70) }, { id: 'B', box: box(10, 78, 290, 138) }, { id: 'C', box: box(10, 146, 290, 206) },
  ] },
  { lane: 'Done', box: box(320, 0, 620, 600), cards: [] },
]

describe('where a held card lands', () => {
  test('above the middle of a card is before it, below is after it', () => {
    expect(touchTarget(lanes, 'X', 100, 20)).toEqual({ lane: 'To Do', index: 0 })
    expect(touchTarget(lanes, 'X', 100, 60)).toEqual({ lane: 'To Do', index: 1 })
    expect(touchTarget(lanes, 'X', 100, 170)).toEqual({ lane: 'To Do', index: 2 })
  })
  test('below the last card is the end', () => {
    expect(touchTarget(lanes, 'X', 100, 400)).toEqual({ lane: 'To Do', index: 3 })
  })
  test('the held card is not counted among the others', () => {
    // Among B and C only: y 100 is above B's middle (108), so first.
    expect(touchTarget(lanes, 'A', 100, 100)).toEqual({ lane: 'To Do', index: 0 })
    expect(touchTarget(lanes, 'A', 100, 400)).toEqual({ lane: 'To Do', index: 2 })
  })
  test('an empty lane takes it at 0, and a finger in the gap picks the nearer lane', () => {
    expect(touchTarget(lanes, 'X', 400, 50)).toEqual({ lane: 'Done', index: 0 })
    expect(touchTarget(lanes, 'X', 312, 50)?.lane).toBe('Done')
    expect(touchTarget(lanes, 'X', 305, 50)?.lane).toBe('To Do')
  })
  test('off the sides is the lane at that side; no lanes is no target', () => {
    expect(touchTarget(lanes, 'X', -40, 50)?.lane).toBe('To Do')
    expect(touchTarget(lanes, 'X', 900, 50)?.lane).toBe('Done')
    expect(touchTarget([], 'X', 0, 0)).toBeNull()
  })
})

describe('edge auto-scroll', () => {
  test('none in the middle', () => expect(edgeScroll(200, 0, 400, 16)).toBe(0))
  test('toward the near edge, faster the closer, none at the strip inner side', () => {
    expect(edgeScroll(EDGE_PX, 0, 400, 1000)).toBe(0)
    const slow = edgeScroll(EDGE_PX / 2, 0, 400, 1000)
    const fast = edgeScroll(0, 0, 400, 1000)
    expect(slow).toBeLessThan(0)
    expect(fast).toBe(-EDGE_MAX_SPEED)
    expect(Math.abs(fast)).toBeGreaterThan(Math.abs(slow))
    expect(edgeScroll(400, 0, 400, 1000)).toBe(EDGE_MAX_SPEED)
  })
  test('the distance goes with the time since the last frame', () => {
    expect(edgeScroll(400, 0, 400, 500)).toBe(EDGE_MAX_SPEED / 2)
  })
  test('past the edge is still the maximum, and a tiny strip never has its middle in both edges', () => {
    expect(edgeScroll(-50, 0, 400, 1000)).toBe(-EDGE_MAX_SPEED)
    expect(edgeScroll(10, 0, 20, 1000)).toBe(0)
  })
})
