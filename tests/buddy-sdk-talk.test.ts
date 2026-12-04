// The buddy SDK's talk adapter (packages/buddy-sdk/src/talk.ts): talk SDK events in, a buddy out.

import { expect, test } from 'bun:test'
import { createBuddyState } from '../packages/buddy-sdk/src/state.ts'
import { followTalk, type TalkEvents } from '../packages/buddy-sdk/src/talk.ts'

/** A stand-in for the talk SDK: the same on(event, fn) shape. */
function fakeTalk() {
  const ls = new Map<string, Set<(d: unknown) => void>>()
  const talk = {
    on(event: string, fn: (d: never) => void) {
      const s = ls.get(event) ?? new Set()
      ls.set(event, s)
      s.add(fn as (d: unknown) => void)
      return () => { s.delete(fn as (d: unknown) => void) }
    },
  } as TalkEvents
  const emit = (event: string, d: unknown) => { for (const fn of ls.get(event) ?? []) fn(d) }
  return { talk, emit, count: () => [...ls.values()].reduce((n, s) => n + s.size, 0) }
}

test('turn steps become phases, with the orb\'s mapping', () => {
  const f = fakeTalk()
  const b = createBuddyState({ now: () => 0, fakeMouth: false })
  followTalk(f.talk, b)
  const seen: string[] = []
  for (const step of ['ready', 'hearing', 'understanding', 'thinking', 'speaking', 'interrupted', 'ended']) {
    f.emit('turn', { step, mode: 'hold', reason: step === 'ended' ? 'done' : undefined })
    b.tick(); seen.push(b.state.phase)
  }
  expect(seen).toEqual(['listening', 'hearing', 'understanding', 'thinking', 'speaking', 'listening', 'idle'])
})

test('a failed turn shows error, then idle', () => {
  const f = fakeTalk()
  const b = createBuddyState({ now: () => 0, fakeMouth: false })
  let fire: (() => void) | null = null
  followTalk(f.talk, b, { setTimeout: fn => { fire = fn; return 1 }, clearTimeout: () => { fire = null } })
  f.emit('turn', { step: 'ended', mode: 'hold', reason: 'timeout' })
  b.tick(); expect(b.state.phase).toBe('error')
  ;(fire as unknown as () => void)()
  b.tick(); expect(b.state.phase).toBe('idle')
})

test('a speaking note\'s clock reaches the mouth', () => {
  let t = 0, played = -1
  const f = fakeTalk()
  const b = createBuddyState({ now: () => t, fakeMouth: false })
  followTalk(f.talk, b)
  f.emit('turn', { step: 'speaking', mode: 'live', envelope: { windowMs: 100, envelope: [1, 1] }, clock: () => played })
  t += 100; b.tick(); expect(b.state.open).toBe(0) // not sounding yet
  played = 0.05; t += 100; b.tick(); expect(b.state.open).toBeGreaterThan(0.9)
})

test('a reply\'s feeling shows at its intensity; an unknown name or none shows nothing', () => {
  let t = 0
  const f = fakeTalk()
  const b = createBuddyState({ now: () => t, fakeMouth: false, fadeMs: 100 })
  followTalk(f.talk, b)
  f.emit('reply', { text: 'Ha, good one!', feeling: 'laughing', intensity: 0.6 })
  t += 100; b.tick()
  expect(b.state.feeling).toBe('laughing')
  expect(b.state.intensity).toBe(0.6)
  f.emit('reply', { text: 'no feeling', feeling: 'furious' })
  f.emit('reply', { text: 'plain' })
  t += 10; b.tick()
  expect(b.state.feeling).toBe('laughing')
})

test('feelingOf lets an app guess a feeling from the words', () => {
  let t = 0
  const f = fakeTalk()
  const b = createBuddyState({ now: () => t, fakeMouth: false, fadeMs: 100 })
  followTalk(f.talk, b, { feelingOf: r => (/sorry/i.test(r.text ?? '') ? { feeling: 'sad', intensity: 0.8 } : null) })
  f.emit('reply', { text: 'Oh no, I am sorry.' })
  t += 100; b.tick()
  expect(b.state.feeling).toBe('sad')
  expect(b.state.intensity).toBe(0.8)
})

test('the person\'s voice: heard follows it, a long stretch gets a nod; stop() unsubscribes everything', () => {
  let t = 0
  const f = fakeTalk()
  const b = createBuddyState({ now: () => t })
  const stop = followTalk(f.talk, b, { now: () => t })
  for (let i = 0; i < 60; i++) { f.emit('level', { level: 0.5, heard: true }); t += 33 }
  const u = b.tick()
  expect(u?.emote?.name).toBe('nod')
  expect(b.state.heard).toBe(0.5)
  f.emit('level', null); b.tick()
  expect(b.state.heard).toBe(0)
  stop()
  expect(f.count()).toBe(0)
})
