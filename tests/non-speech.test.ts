// lib/voice/non-speech: what whisper writes for a cough, a breath or silence is never sent.

import { describe, expect, test } from 'bun:test'
import { isNonSpeech, stripAnnotations } from '../src/lib/voice/non-speech.ts'

const dropped = (list: string[]) => {
  for (const t of list) expect({ t, nonSpeech: isNonSpeech(t) }).toEqual({ t, nonSpeech: true })
}
const kept = (list: string[]) => {
  for (const t of list) expect({ t, nonSpeech: isNonSpeech(t) }).toEqual({ t, nonSpeech: false })
}

describe('isNonSpeech', () => {
  test('annotations alone', () => {
    dropped(['[BLANK_AUDIO]', '(coughs)', '[Music]', '*cough*', '(music)', '[ Coughing ]', '♪♪♪', '(coughs) [BLANK_AUDIO]'])
  })

  test('empty or punctuation only', () => {
    dropped(['', '   ', '.', '…', '...', '-', '?!', ' . . '])
  })

  test('known hallucination phrases, as the whole utterance', () => {
    dropped(['you', 'You.', 'Thank you.', 'THANK YOU!', 'Thanks.', 'Thanks for watching!', 'Thank you for watching.',
      'Please subscribe.', 'Okay.', 'ok', 'Bye.', 'So.', 'You know.'])
  })

  test('filler words, alone or only fillers', () => {
    dropped(['Ahem.', 'ahem', 'Hmm.', 'Hmmm...', 'Mm.', 'Uh.', 'Um.', 'Ummm', 'Huh?', 'Ah.', 'Oh.', 'Ohh!', 'Um, uh.', 'Ahem, ahem.'])
  })

  test('too short to be a word', () => {
    dropped(['x', 'Q.'])
  })

  test('near-misses with real words go through', () => {
    kept([
      'Hmm, let me think',
      'thank you for the reminder',
      "thank you, that's great",
      'oh no the build failed',
      'Ahem, can you hear me?',
      'You know what, never mind.',
      'Okay, send it.',
      'So what is next?',
      'What is on the shopping list?',
    ])
  })

  test('short real answers go through', () => {
    kept(['No.', 'Yes.', 'Yeah.', "I don't know.", '56.', '7', 'B.', 'Hi!'])
  })

  test('words next to an annotation go through', () => {
    kept(['(coughs) What time is it?', 'Turn it up [Music]', '*cough* sorry, go on'])
  })
})

describe('stripAnnotations', () => {
  test('removes the notes and keeps the words', () => {
    expect(stripAnnotations('(coughs) What time is it? [BLANK_AUDIO]')).toBe('What time is it?')
    expect(stripAnnotations('*cough* sorry,  go on ♪')).toBe('sorry, go on')
    expect(stripAnnotations('[Music]')).toBe('')
  })

  test('leaves plain text alone, and an unclosed bracket too', () => {
    expect(stripAnnotations('Hello there.')).toBe('Hello there.')
    expect(stripAnnotations('Hello there [31m')).toBe('Hello there [31m')
  })
})
