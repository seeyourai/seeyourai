// How a call's avatar follows the talk: no nods under reduced motion, and the SDK's own
// behaviour (nods on by default, the mouth shut at once when the voice is cut off) is what runs.

import { describe, expect, test } from 'bun:test'
import { createBuddyState, followTalk, type TalkEvents } from 'buddysdk'

const ui = (f: string) => import(`../src/ui/avatar/${f}`)

/** A talk conversation that can be told things. */
function fakeTalk() {
  const fns: Record<string, ((e: any) => void)[]> = {}
  const talk = { on: (n: string, f: (e: any) => void) => { (fns[n] ??= []).push(f); return () => {} } } as unknown as TalkEvents
  return { talk, emit: (n: string, e: unknown) => fns[n]?.forEach(f => f(e)) }
}

describe('followOptions', () => {
  test('reduced motion turns nods off, otherwise they are on', async () => {
    const { followOptions } = await ui('follow-options.ts')
    expect(followOptions(true).nods).toBe(false)
    expect(followOptions(false).nods).toBe(true)
    expect(followOptions(false).feelingOf?.({} as never)).toBeNull()
  })

  test('prefersReducedMotion reads the media query, and is false without one', async () => {
    const { prefersReducedMotion } = await ui('follow-options.ts')
    expect(prefersReducedMotion((q: string) => ({ matches: q.includes('reduce') }))).toBe(true)
    expect(prefersReducedMotion(() => ({ matches: false }))).toBe(false)
    expect(prefersReducedMotion(undefined)).toBe(false)
  })

  test('a person heard talking for a while nods, unless reduced motion is on', async () => {
    const { followOptions } = await ui('follow-options.ts')
    for (const reduced of [false, true]) {
      const { talk, emit } = fakeTalk()
      const brain = createBuddyState()
      let nodded = 0
      brain.subscribe(u => { if (u.emote) nodded++ })
      let t = 0
      followTalk(talk, brain, { ...followOptions(reduced), now: () => t })
      for (t = 0; t <= 3000; t += 500) { emit('level', { heard: true, level: 0.5 }); brain.tick() }
      expect(nodded > 0).toBe(!reduced)
    }
  })
})
