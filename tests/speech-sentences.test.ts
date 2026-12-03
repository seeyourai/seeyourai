// A reply cut into pieces for speaking (packages/talk-sdk/src/browser/sentences.ts).

import { describe, expect, test } from 'bun:test'
import { MAX_PIECE, MAX_REPLY, MIN_PIECE, splitSpeech } from '../packages/talk-sdk/src/browser/sentences.ts'

describe('splitSpeech: where it cuts', () => {
  const cases: [string, string, string[]][] = [
    ['sentences', 'The first one is here. The second one is there! Is the third one anywhere?',
      ['The first one is here.', 'The second one is there!', 'Is the third one anywhere?']],
    ['titles and initials', 'Yesterday evening I asked Dr. Smith and also old J. R. Jones about it. They were not at home today.',
      ['Yesterday evening I asked Dr. Smith and also old J. R. Jones about it.', 'They were not at home today.']],
    ['dotted abbreviations', 'It opens at 9 a.m. Eastern time, e.g. Tuesday. He lives in the U.S. Army barracks.',
      ['It opens at 9 a.m. Eastern time, e.g. Tuesday.', 'He lives in the U.S. Army barracks.']],
    ['"I." does end a sentence', 'She can swim as well as I. The others cannot swim at all.',
      ['She can swim as well as I.', 'The others cannot swim at all.']],
    ['"No." before a number, and as a word', 'You will find it at No. 5 on that street. The answer to all of that is no. I do not think it is.',
      ['You will find it at No. 5 on that street.', 'The answer to all of that is no.', 'I do not think it is.']],
    ['months before a number', 'It all began on Sept. 3 in the morning. Everyone was there by noon.',
      ['It all began on Sept. 3 in the morning.', 'Everyone was there by noon.']],
    ['decimals, versions, names with dots', 'Pi is about 3.14 and version 2.0.1 is on example.com today. Have a look at it soon.',
      ['Pi is about 3.14 and version 2.0.1 is on example.com today.', 'Have a look at it soon.']],
    ['an ellipsis that carries on, and one that does not', 'Well... let me think about that... It is a comet, I believe… Yes it really is.',
      ['Well... let me think about that...', 'It is a comet, I believe… Yes it really is.']],
    ['quotes belong to what they close', '"Is it you over there?" she asked him. "Yes, it is me over here." Then they went home.',
      ['"Is it you over there?" she asked him.', '"Yes, it is me over here."', 'Then they went home.']],
    ['lower case inside an opening quote carries on', 'He only wanted to know why. "because it is there" she said', ['He only wanted to know why. "because it is there" she said']],
    ['a bracket too', 'It is quite far away. (It really is very far.) You should take the bus.',
      ['It is quite far away.', '(It really is very far.)', 'You should take the bus.']],
    ['emoji stay with their sentence', 'You did a great job! 🎉👩‍👩‍👧 👍🏽 Now for the next question.',
      ['You did a great job! 🎉👩‍👩‍👧 👍🏽', 'Now for the next question.']],
    ['lower case carries on', 'it is a small comet. and it is cold', ['it is a small comet. and it is cold']],
    ['a new line', 'Here is the list\nApples are red and round\nPears are green and soft',
      ['Here is the list\nApples are red and round', 'Pears are green and soft']],
    ['a wrapped line carries on', 'This line was wrapped by\nthe one who wrote it', ['This line was wrapped by\nthe one who wrote it']],
    ['a blank line is a cut even in lower case', 'this is the first paragraph\n\nthis is the second paragraph',
      ['this is the first paragraph', 'this is the second paragraph']],
    ['a numbered list keeps its numbers', '1. Wash your hands with soap.\n2. Dry them with a towel.',
      ['1. Wash your hands with soap.', '2. Dry them with a towel.']],
    ['full-width stops need no space', '今日はとても良い天気ですから散歩に行きましょう。明日は雨が降るそうですから家で本を読みましょう。',
      ['今日はとても良い天気ですから散歩に行きましょう。', '明日は雨が降るそうですから家で本を読みましょう。']],
  ]
  for (const [name, text, want] of cases) test(name, () => { expect(splitSpeech(text)).toEqual(want) })
})

describe('splitSpeech: how long the pieces are', () => {
  test('a very short first piece goes with what follows', () => {
    expect(splitSpeech('Hi! That is a really good question. Let me see what I can find.'))
      .toEqual(['Hi! That is a really good question.', 'Let me see what I can find.'])
    expect(splitSpeech('OK. Yes. Sure. I can do that for you now.')).toEqual(['OK. Yes. Sure. I can do that for you now.'])
  })
  test('a very short last one goes with what went before, if it fits', () => {
    expect(splitSpeech('That is how comets get their tails. Cool!')).toEqual(['That is how comets get their tails. Cool!'])
    const full = `${'word '.repeat(27)}end.`
    expect(splitSpeech(`${full} Cool!`)).toEqual([full, 'Cool!'])
  })
  test('a run-on is cut at its last pause that fits', () => {
    const t = 'This is a very long sentence, which goes on and on, with many clauses, and it never seems to want to stop, because nobody told it to, and so it carries on until the end of time.'
    expect(splitSpeech(t)).toEqual([
      'This is a very long sentence, which goes on and on, with many clauses, and it never seems to want to stop, because nobody told it to,',
      'and so it carries on until the end of time.',
    ])
  })
  test('a pause right at the beginning is not a place to cut', () => {
    const t = `Well, ${'word '.repeat(40)}`
    expect(splitSpeech(t)[0]!.length).toBeGreaterThan(100)
    for (const p of splitSpeech(t)) expect(p.length).toBeLessThanOrEqual(MAX_PIECE)
  })
  test('numbers with commas are not pauses', () => {
    const t = `${'word '.repeat(20)}1,000,000 ${'word '.repeat(20)}`
    expect(splitSpeech(t).join('|')).toContain('1,000,000')
    expect(splitSpeech(t)[0]!.length).toBeGreaterThan(120)
  })
  test('no pause at all: between words; no spaces at all: anywhere, but never inside a character', () => {
    for (const p of splitSpeech('wordy '.repeat(100))) expect(p).toMatch(/^(wordy ?)+$/)
    const astral = splitSpeech(`x${'𠀀'.repeat(300)}`) // a letter outside the BMP
    expect(astral.length).toBeGreaterThan(1)
    for (const p of astral) expect(p.isWellFormed()).toBe(true)
  })
})

describe('splitSpeech: what may never happen', () => {
  test('empty is empty; text without a word is one piece, as it was', () => {
    expect(splitSpeech('')).toEqual([])
    expect(splitSpeech(' \n ')).toEqual([])
    expect(splitSpeech('🎉')).toEqual(['🎉'])
    expect(splitSpeech('?!')).toEqual(['?!'])
  })
  test('a piece with nothing to say is never sent alone', () => {
    for (const t of ['Here is a whole sentence. *** Here is another one of them.', '--- Here is a whole sentence for you.', 'That was the last of the sentences.\n\n🎉 🎉', `${'- '.repeat(30)}\nHere is a whole sentence.`, `Here is a whole sentence.\n${'- '.repeat(30)}`]) {
      for (const p of splitSpeech(t)) expect(p).toMatch(/\p{L}/u)
    }
  })
  test('nothing lost, repeated or reordered; lengths bounded (random text)', () => {
    let x = 12345
    const rnd = (n: number) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n) }
    const bits = ['word', 'Word', 'a', 'I', 'Dr.', 'e.g.', '3.14', '1,000', 'Hi!', 'ok?', '...', '…', '"Quoted."', '(aside)', '🎉', '👍🏽', '\n', '\n\n', ',', ';', '—', 'longerwordhere', 'End.', '。', 'x'.repeat(30)]
    for (let n = 0; n < 2000; n++) {
      const t = Array.from({ length: rnd(120) }, () => bits[rnd(bits.length)]! + (rnd(5) ? ' ' : '')).join('')
      const pieces = splitSpeech(t, Infinity)
      const said = (s: string) => s.match(/[\p{L}\p{N}]/gu)?.join('') ?? ''
      expect(said(pieces.join(''))).toBe(said(t))
      for (const p of pieces) expect(p.length).toBeLessThanOrEqual(MAX_PIECE)
      let from = 0
      for (const p of pieces) {
        expect(p).toBe(p.trim())
        expect(p.length).toBeGreaterThan(0)
        expect(/[\p{L}\p{N}]/u.test(p) || pieces.length === 1).toBe(true)
        const at = t.indexOf(p, from)
        expect(at).toBeGreaterThanOrEqual(from) // a slice of the text, in order
        from = at + p.length
      }
      for (const p of pieces.slice(0, -1)) expect(p.length >= MIN_PIECE).toBe(true)
    }
  })
  test('without symbols nothing is longer than it may be', () => {
    let x = 99
    const rnd = (n: number) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n) }
    for (let n = 0; n < 500; n++) {
      const t = Array.from({ length: rnd(150) }, () => ['word', 'Word.', 'a,', 'longerword', 'Hi!'][rnd(5)]).join(' ')
      for (const p of splitSpeech(t)) expect(p.length).toBeLessThanOrEqual(MAX_PIECE)
    }
  })
  test('the time taken grows with the text, whatever is in it, and no piece is too long', () => {
    const n = 100_000
    const hostile = ['a. '.repeat(n), 'x'.repeat(n), '!'.repeat(n), '! '.repeat(n), '!🎉'.repeat(n), '\n'.repeat(n) + 'a', '🎉 '.repeat(n), `Word one. 🎉${' 🎉'.repeat(n)}`, `! ${'🇺🇸'.repeat(n)}`, '('.repeat(n), '. ('.repeat(n), `word${'!'.repeat(n)} and the rest of it.`, 'Dr. '.repeat(n), '!\t \t '.repeat(n), `a.${' '.repeat(n)}b`, `Word one is here. ${'- '.repeat(n)}`, `${'- '.repeat(n)}Word one is here.`]
    for (const t of hostile) {
      const t0 = performance.now()
      const pieces = splitSpeech(t, Infinity)
      expect(performance.now() - t0).toBeLessThan(1000)
      for (const p of pieces) expect(p.length).toBeLessThanOrEqual(MAX_PIECE)
    }
  })
  test('a long reply is spoken as far as the host would read one text; never half a character', () => {
    const t = 'This is one sentence of it. '.repeat(200)
    expect(splitSpeech(t).join(' ')).toBe(t.slice(0, MAX_REPLY).trim())
    expect(splitSpeech('𠀀'.repeat(1001).slice(0, 2001)).join('').length).toBe(MAX_REPLY)
    expect(splitSpeech(`x${'𠀀'.repeat(2000)}`).join('')).toBe(`x${'𠀀'.repeat(999)}`)
  })
  test('marks with no room next to a word are left out; the words on both sides are not', () => {
    const pieces = splitSpeech(`This is the first sentence. ${'* '.repeat(200)}This is the second sentence.`)
    expect(pieces.join(' ')).toContain('This is the first sentence.')
    expect(pieces.join(' ')).toContain('This is the second sentence.')
    expect(splitSpeech('*'.repeat(500))).toHaveLength(1)
  })
})
