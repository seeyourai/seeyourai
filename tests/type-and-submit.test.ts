import { describe, expect, test } from 'bun:test'
import { boxHolds } from '../src/screen/inject.ts'
import { inputBox } from '../src/screen/prompt-detect.ts'
import { typeAndSubmit } from '../src/screen/type-and-submit.ts'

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
      return held ? { state: 'draft' as const, text: o.shows ?? '[Pasted text #1 +1 lines]' } : { state: 'ready' as const, text: '' }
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
  test('anything beside our text in the box is a person\'s: no Enter', async () => {
    for (const shows of ['[Pasted text #7 +1 lines][Pasted text #8 +10 lines]', `${TEXT} x`]) {
      const s = session({ shows })
      expect(await typeAndSubmit(TEXT, s)).toBe('stuck')
      expect(s.enters).toBe(0)
    }
  })
})

test('what counts as our own text in the box', () => {
  const rule = '─'.repeat(40)
  const holds = (box: string, text: string, top = rule) => boxHolds(inputBox([top, box, rule, '  ? for shortcuts'].join('\n')), text)
  expect(holds('❯ hello wor\n  ld _', 'hello world é')).toBe(true)
  expect(holds('❯ [Pasted text #3 +2 lines]', 'a\nb\nc')).toBe(true)
  expect(holds('❯ [Pasted text #3 +2 lines]', 'a\nb')).toBe(false)
  // Scrolled: only the end shows, enough of it to be sure, and nothing after it.
  const tall = 'Water the plants.\nThen write down which of them\nneed new soil before the spring.'
  const up = `── ↑ 1 more ${rule}`
  expect(holds('  Then write down which of them\n  need new soil before the spring.', tall, up)).toBe(true)
  expect(holds('  Then write down which of them\n  need new soil before the', tall, up)).toBe(false)
  expect(holds('  the spring.', tall, up)).toBe(false)
  // One character more, less or other is somebody's edit; what a screen draws its own way is not.
  for (const box of ['a  café 👍🏽 ok', 'a caf_ __ ok', 'a café\n  👍 ok', 'a ca\n  fé 👍🏽 ok']) expect([box, holds(`❯ ${box}`, 'a café 👍🏽 ok')]).toEqual([box, true])
  for (const box of ['a caf 👍🏽 ok', 'a café 👍🏽 ok 🎉', 'a café 👍🏽 ok é', 'a cafe 👍🏽 ok', 'a caf é 👍🏽 ok', 'a café 👍🏽 ok_', 'acafé 👍🏽 ok']) expect([box, holds(`❯ ${box}`, 'a café 👍🏽 ok')]).toEqual([box, false])
})
