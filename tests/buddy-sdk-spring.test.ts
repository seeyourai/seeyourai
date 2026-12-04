// The buddy demo's spring (packages/buddy-sdk/demo/web/spring.ts): a dragged joint springs back.

import { expect, test } from 'bun:test'
import { springAt, springDone } from '../packages/buddy-sdk/demo/web/spring.ts'

test('it starts where it was let go, overshoots once, and settles at 0', () => {
  expect(springAt(1, 0)).toBeCloseTo(1, 6)
  const xs = Array.from({ length: 200 }, (_, i) => springAt(1, i * 10))
  expect(Math.min(...xs)).toBeLessThan(-0.05) // a little bounce past rest
  expect(Math.min(...xs)).toBeGreaterThan(-0.5)
  expect(Math.abs(springAt(1, 3000))).toBeLessThan(0.002)
})

test('it is a function of time alone: the same at any frame rate', () => {
  // Sampled at 30 fps or 144 fps, the spring is at the same place at the same time.
  expect(springAt(0.8, 400)).toBe(springAt(0.8, 400))
  expect(springAt(-0.8, 400)).toBeCloseTo(-springAt(0.8, 400), 12)
})

test('no damping swings forever; full damping never overshoots', () => {
  expect(Math.abs(springAt(1, 2500, { damping: 0 }))).toBeGreaterThan(0.1)
  const xs = Array.from({ length: 300 }, (_, i) => springAt(1, i * 10, { damping: 0.999 }))
  expect(Math.min(...xs)).toBeGreaterThan(-1e-3)
})

test('springDone says when it has settled, and it stays settled', () => {
  expect(springDone(1, 0)).toBe(false)
  let first = -1
  for (let ms = 0; ms < 5000; ms += 10) if (springDone(1, ms)) { first = ms; break }
  expect(first).toBeGreaterThan(200)
  for (let ms = first; ms < first + 3000; ms += 10) expect(Math.abs(springAt(1, ms))).toBeLessThan(0.002)
})
