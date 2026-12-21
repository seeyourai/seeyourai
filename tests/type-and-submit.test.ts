import { describe, expect, test } from 'bun:test'
import { isOurText, typeAndSubmit } from '../src/lib/bot/type-and-submit.ts'

const TEXT = '[scheduled-tick] Time to run the "garden" schedule.\nWater the plants.'

/** A made-up session: a paste shows after `slow` looks, and the first `swallow` Enters do nothing. */
function session(o: { slow?: number; swallow?: number; state?: 'draft' | 'absent'; shows?: string; dialogAfterPaste?: boolean } = {}) {
  let held = '', looks = 0, swallow = o.swallow ?? 0, pasted = false
  const got: string[] = []
  return {
    got,
    enters: 0,
    box: async () => {
      if (o.state) return { state: o.state, text: o.state === 'draft' ? 'a person wrote this' : '' }
      if (pasted && o.dialogAfterPaste) return { state: 'absent' as const, text: '' }
      if (pasted && held && looks++ < (o.slow ?? 0)) return { state: 'ready' as const, text: '' }
      return held ? { state: 'draft' as const, text: o.shows ?? '[Pasted text #1 +2 lines]' } : { state: 'ready' as const, text: '' }
    },
    async paste() { held += TEXT; pasted = true },
    async enter() { this.enters++; if (swallow > 0) { swallow--; return } if (held) got.push(held); held = '' },
    sleep: async () => {},
  }
}

describe('typeAndSubmit', () => {
  test('pasted, seen in the box, submitted with one Enter', async () => {
    const s = session()
    expect(await typeAndSubmit(TEXT, s)).toBe('sent')
    expect([s.got, s.enters]).toEqual([[TEXT], 1])
  })
  test('an Enter that was swallowed is pressed again', async () => {
    const s = session({ swallow: 2 })
    expect(await typeAndSubmit(TEXT, s)).toBe('sent')
    expect(s.got).toEqual([TEXT])
  })
  test('a paste that shows only after the first Enter is still submitted', async () => {
    const s = session({ slow: 17, swallow: 1 })
    expect(await typeAndSubmit(TEXT, s)).toBe('sent')
    expect(s.got).toEqual([TEXT])
  })
  test('still there after three: said, not called sent', async () => {
    const s = session({ swallow: 99 })
    expect(await typeAndSubmit(TEXT, s)).toBe('stuck')
    expect(s.enters).toBe(3)
  })
  test('someone\'s words in the box, or no box: nothing is typed', async () => {
    for (const state of ['draft', 'absent'] as const) {
      const s = session({ state })
      expect(await typeAndSubmit(TEXT, s)).toBe(state)
      expect(s.enters).toBe(0)
    }
  })
  test('a question that opens after the paste is never answered', async () => {
    const s = session({ dialogAfterPaste: true })
    expect(await typeAndSubmit(TEXT, s)).toBe('stuck')
    expect(s.enters).toBe(0)
  })
  test('two pastes in one box are not taken for ours', () => {
    expect(isOurText('[Pasted text #7 +151 lines][Pasted text #8 +10 lines]', TEXT)).toBe(false)
    expect(isOurText('[Pasted text #7 +151 lines]', TEXT)).toBe(true)
    expect(isOurText('[scheduled-tick] Time to run', TEXT)).toBe(true)
    expect(isOurText('', TEXT)).toBe(false)
  })
})
