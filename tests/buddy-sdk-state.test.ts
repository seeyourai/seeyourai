// The buddy SDK's state machine and its talking mouth (packages/buddy-sdk/src/state.ts, mouth.ts).

import { expect, test } from 'bun:test'
import { createBuddyState } from '../packages/buddy-sdk/src/state.ts'
import { levelAt, mouthFor, MOUTH_FLOOR } from '../packages/buddy-sdk/src/mouth.ts'

const clock = () => { let t = 0; return { now: () => t, go: (ms: number) => { t += ms } } }

test('a feeling fades in, holds, fades out, then goes back to the phase', () => {
  const c = clock()
  const b = createBuddyState({ now: c.now, fadeMs: 200, holdMs: 1000, fakeMouth: false })
  b.phase('listening')
  b.feel('love')
  b.tick()
  expect(b.state.feeling).toBe('love')
  expect(b.state.intensity).toBe(0)
  c.go(100); b.tick(); expect(b.state.intensity).toBe(0.5)
  c.go(100); b.tick(); expect(b.state.intensity).toBe(1)
  c.go(1000); b.tick(); expect(b.state.intensity).toBe(1) // the hold ends: the fade out starts here
  c.go(100); b.tick(); expect(b.state.intensity).toBe(0.5)
  c.go(150); b.tick()
  expect(b.state.feeling).toBeNull()
  expect(b.state.phase).toBe('listening')
})

test('a tick sends only what changed, and nothing when nothing did', () => {
  const c = clock()
  const b = createBuddyState({ now: c.now, fakeMouth: false })
  const got: object[] = []
  b.subscribe(u => got.push(u))
  b.phase('thinking')
  expect(b.tick()).toEqual({ phase: 'thinking' })
  expect(b.tick()).toBeNull()
  b.gaze('user')
  expect(b.tick()).toEqual({ gaze: 'user' })
  expect(got.length).toBe(2)
})

test('loudness to mouth: shut under the floor, a square-root lift above it', () => {
  expect(mouthFor(0)).toBe(0)
  expect(mouthFor(MOUTH_FLOOR)).toBe(0)
  expect(mouthFor(1)).toBe(1)
  expect(mouthFor(0.34)).toBeCloseTo(0.5, 2) // soft syllables still show
  expect(mouthFor(Number.NaN)).toBe(0)
  expect(levelAt({ windowMs: 20, envelope: [0.2, 0.9] }, 0.025)).toBe(0.9)
  expect(levelAt({ windowMs: 20, envelope: [0.2, 0.9] }, -0.01)).toBe(0)
})

test('the mouth follows the envelope window by window, then shuts', () => {
  const c = clock()
  const b = createBuddyState({ now: c.now, fakeMouth: false })
  b.phase('speaking')
  b.envelope({ windowMs: 100, envelope: [0.05, 1, 0.05] })
  b.tick(); expect(b.state.open).toBe(0) // under the floor: shut
  c.go(150); b.tick(); expect(b.state.open).toBeGreaterThan(0.85) // eased toward 1 over 50 ms
  c.go(100); b.tick(); expect(b.state.open).toBeLessThan(0.1)
  c.go(200); b.tick(); expect(b.state.open).toBe(0)
})

test('with the player\'s clock, the mouth follows the player, not the arrival time', () => {
  const c = clock()
  const b = createBuddyState({ now: c.now, fakeMouth: false })
  let played = -0.5 // the clip has not started sounding yet
  b.phase('speaking')
  b.envelope({ windowMs: 100, envelope: [1, 1, 1] }, () => played)
  c.go(200); b.tick(); expect(b.state.open).toBe(0) // a timer would have opened it by now
  played = 0.05; c.go(200); b.tick(); expect(b.state.open).toBeGreaterThan(0.9)
  played = 0.5; c.go(200); b.tick(); expect(b.state.open).toBe(0) // past its end: silent
})

test('a voice with no loudness wobbles, but never in the gaps of a turn that had an envelope', () => {
  const c = clock()
  const b = createBuddyState({ now: c.now })
  b.phase('speaking')
  const seen = new Set<number>()
  for (let i = 0; i < 40; i++) { c.go(33); b.tick(); seen.add(b.state.open) }
  expect(seen.size).toBeGreaterThan(10)
  b.envelope({ windowMs: 20, envelope: [0.5] })
  for (let i = 0; i < 20; i++) { c.go(33); b.tick() }
  expect(b.state.open).toBe(0) // the piece ended: a real gap, not a wobble
  b.phase('listening'); c.go(33); b.tick()
  expect(b.state.open).toBe(0)
})

test('a live loudness drives the mouth while it keeps arriving', () => {
  const c = clock()
  const b = createBuddyState({ now: c.now, fakeMouth: false })
  b.phase('speaking')
  b.loudness(1); b.tick(); expect(b.state.open).toBe(1)
  c.go(300); b.tick(); expect(b.state.open).toBe(0) // stopped arriving
})

test('the same emote twice is two plays (seq changes)', () => {
  const b = createBuddyState({ now: () => 0 })
  b.emote('nod'); const a = b.tick()
  b.emote('nod'); const c = b.tick()
  expect(a?.emote).not.toEqual(c?.emote)
})
