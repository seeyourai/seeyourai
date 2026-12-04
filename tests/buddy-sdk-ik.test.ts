// The buddy demo's drag maths (packages/buddy-sdk/demo/web/ik.ts): a two-bone reach, a turn
// clamp, and a dangling forearm. Plain numbers; time is passed in, never waited for.

import { expect, test } from 'bun:test'
import { clampTurn, createDangle, lookAngles, twoBone, type V3 } from '../packages/buddy-sdk/demo/web/ik.ts'

const dist = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
const v = (x: number, y: number, z: number): V3 => ({ x, y, z })

// An arm hanging straight down from a shoulder at the origin: upper 0.3, lower 0.25.
const S = v(0, 0, 0), E = v(0, -0.3, 0), H = v(0, -0.55, 0)
const BACK = v(0, 0, -1)

test('a target in reach: the hand gets there and both bones keep their length', () => {
  const T = v(0.2, -0.2, 0.25)
  const r = twoBone(S, E, H, T, BACK)
  expect(r.reached).toBe(true)
  expect(dist(r.end, T)).toBeLessThan(1e-9)
  expect(dist(r.mid, S)).toBeCloseTo(0.3, 9)
  expect(dist(r.end, r.mid)).toBeCloseTo(0.25, 9)
})

test('the elbow bends toward the pole', () => {
  const T = v(0, -0.3, 0.1) // up in front, so the arm has to fold
  const back = twoBone(S, E, H, T, BACK)
  expect(back.mid.z).toBeLessThan(0) // the elbow goes behind
  const front = twoBone(S, E, H, T, v(0, 0, 1))
  expect(front.mid.z).toBeGreaterThan(0)
  // Bent: the elbow is off the straight line from shoulder to hand.
  expect(dist(back.mid, S) + dist(back.end, back.mid)).toBeGreaterThan(dist(back.end, S) + 0.05)
})

test('out of reach, the arm points straight at the target', () => {
  const T = v(1, -1, 0)
  const r = twoBone(S, E, H, T, BACK)
  expect(r.reached).toBe(false)
  const u = { x: Math.SQRT1_2, y: -Math.SQRT1_2, z: 0 }
  expect(dist(r.end, v(u.x * 0.55, u.y * 0.55, 0))).toBeLessThan(1e-9)
  expect(dist(r.mid, v(u.x * 0.3, u.y * 0.3, 0))).toBeLessThan(1e-6)
})

test('too close to the shoulder, the arm folds as far as it can and stays finite', () => {
  const r = twoBone(S, E, H, v(0, -0.01, 0), BACK)
  expect(dist(r.end, S)).toBeCloseTo(0.05, 9)
  for (const n of [r.mid.x, r.mid.y, r.mid.z, r.end.x, r.end.y, r.end.z]) expect(Number.isFinite(n)).toBe(true)
  // A target on the pole's own line still bends somewhere sensible.
  const along = twoBone(S, E, H, v(0, 0, -0.4), BACK)
  expect(dist(along.end, v(0, 0, -0.4))).toBeLessThan(1e-9)
  expect(dist(along.mid, S)).toBeCloseTo(0.3, 9)
})

test('lookAngles and clampTurn', () => {
  expect(lookAngles(v(0, 0, 1))).toEqual({ yaw: 0, pitch: -0 })
  expect(lookAngles(v(1, 0, 1)).yaw).toBeCloseTo(Math.PI / 4, 9)
  expect(lookAngles(v(0, -1, 1)).pitch).toBeCloseTo(Math.PI / 4, 9) // below: face down
  const max = (38 * Math.PI) / 180
  const c = clampTurn(1, 1, max)
  expect(Math.hypot(c.yaw, c.pitch)).toBeCloseTo(max, 9)
  expect(c.yaw).toBeCloseTo(c.pitch, 12) // the same direction, only less
  expect(clampTurn(0.1, -0.2, max)).toEqual({ yaw: 0.1, pitch: -0.2 })
})

test('a dangle falls from level to hanging straight down, swinging past on the way', () => {
  const d = createDangle({ length: 0.25 })
  const P = v(0, 0, 0)
  d.reset(v(0.25, 0, 0))
  let past = false
  let end = d.step(P, 0)
  for (let i = 0; i < 200; i++) { end = d.step(P, 16); if (end.x < -0.02) past = true }
  expect(past).toBe(true)
  expect(dist(end, v(0, -0.25, 0))).toBeLessThan(0.005)
  expect(dist(end, P)).toBeCloseTo(0.25, 9)
})

test('a dangle moves the same at any frame rate', () => {
  const a = createDangle({ length: 0.3 }), b = createDangle({ length: 0.3 })
  a.reset(v(0.3, 0, 0)); b.reset(v(0.3, 0, 0))
  let ea = a.step(v(0, 0, 0), 0), eb = ea
  for (let i = 0; i < 25; i++) ea = a.step(v(0, 0, 0), 40) // 25 fps for a second
  for (let i = 0; i < 100; i++) eb = b.step(v(0, 0, 0), 10) // 100 fps for a second
  expect(dist(ea, eb)).toBeLessThan(1e-9)
})

test('a dangle lags a moving pivot, then hangs under it', () => {
  const d = createDangle({ length: 0.25 })
  d.reset(v(0, -0.25, 0))
  const moved = d.step(v(0.2, 0, 0), 16) // the elbow jumped sideways
  expect(moved.x).toBeLessThan(0.2) // the hand trails behind
  let end = moved
  for (let i = 0; i < 300; i++) end = d.step(v(0.2, 0, 0), 16)
  expect(dist(end, v(0.2, -0.25, 0))).toBeLessThan(0.005)
})
