// The buddy demo's word mouth (packages/buddy-sdk/demo/web/words.ts): a speechSynthesis word
// boundary turned into a mouth timeline.

import { expect, test } from 'bun:test'
import { visemeOf, wordAt, wordMouth } from '../packages/buddy-sdk/demo/web/words.ts'
import { mouthFor } from '../packages/buddy-sdk/src/mouth.ts'

const LINE = 'Hi! I listen, I think, and my mouth follows the voice.'

test('wordAt finds the word a boundary points at, with or without charLength', () => {
  expect(wordAt(LINE, 0)).toBe('Hi')
  expect(wordAt(LINE, 6)).toBe('listen')
  expect(wordAt(LINE, 6, 7)).toBe('listen')
  expect(wordAt(LINE, LINE.indexOf('voice'))).toBe('voice')
  expect(wordAt(LINE, 999)).toBe('')
})

test('visemeOf maps spelled vowels to the five mouths', () => {
  expect(visemeOf('a')).toBe('aa')
  expect(visemeOf('o')).toBe('oh')
  expect(visemeOf('ou')).toBe('ou')
  expect(visemeOf('ee')).toBe('ee')
  expect(visemeOf('i')).toBe('ih')
  expect(visemeOf('y')).toBe('ih')
})

test('a word opens the mouth once per syllable and ends shut', () => {
  const m = wordMouth('listen')
  const e = m.envelope.envelope
  expect(m.visemes.length).toBe(e.length)
  expect(e[e.length - 1]).toBe(0)
  expect(m.visemes[m.visemes.length - 1]).toBe('rest')
  // Two syllables: two runs where the mouth is open, closed in between.
  const open = e.map((l) => mouthFor(l) > 0)
  const runs = open.filter((o, i) => o && !open[i - 1]).length
  expect(runs).toBe(2)
  expect(Math.max(...e.map(mouthFor))).toBeGreaterThan(0.5)
  expect(new Set(m.visemes.filter((v) => v !== 'rest'))).toEqual(new Set(['ih', 'ee']))
})

test('a faster voice makes a shorter word; a longer word lasts longer', () => {
  const ms = (w: string, rate = 1) => { const m = wordMouth(w, rate); return m.envelope.envelope.length * m.envelope.windowMs }
  expect(ms('hello', 2)).toBeLessThan(ms('hello', 1))
  expect(ms('everything')).toBeGreaterThan(ms('hi'))
  expect(ms('hi')).toBeGreaterThan(100)
  expect(ms('hi')).toBeLessThan(400)
})

test('a word with no vowels still moves; punctuation alone does not', () => {
  expect(wordMouth('hmm').envelope.envelope.some((l) => mouthFor(l) > 0)).toBe(true)
  expect(wordMouth('2026').envelope.envelope.length).toBeGreaterThan(1)
  expect(wordMouth('').envelope.envelope.length).toBe(0)
})

test('the same word always makes the same mouth', () => {
  expect(wordMouth('mouth')).toEqual(wordMouth('mouth'))
})
