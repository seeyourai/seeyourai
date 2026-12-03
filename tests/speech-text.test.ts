// The talk page reads bot replies aloud (browser TTS and Piper both get exactly
// speakable()'s output). A reply that carries a picture must not be read out as
// "slash Users slash you slash dot seeyourai…".

import { test, expect, describe } from 'bun:test'
import { chunkForSpeech, speakable } from '../src/lib/voice/speech-text.ts'

const DIR = '/Users/you/.seeyourai/channels/alexbot/web/attachments'

describe('speakable', () => {
  test('whole marker lines say nothing', () => {
    expect(speakable(`Here is a castle!\n[attached image: ${DIR}/voice-out-9.png]\nDo you like it?`))
      .toBe('Here is a castle!\nDo you like it?')
    expect(speakable(`[attached file: ${DIR}/a.pdf]`)).toBe('')
  })
  test('a reply that is only pictures is silent', () => {
    expect(speakable(`[attached image: ${DIR}/a.png]\n[attached image: ${DIR}/b.png]`)).toBe('')
  })
  test('a marker for a path the page would not render is still not spoken', () => {
    expect(speakable('[attached image: /etc/passwd]')).toBe('')
  })
  test('a marker mid-sentence is not read as a path', () => {
    const s = speakable(`see [attached image: ${DIR}/a.png] here`)
    expect(s).toBe('see here')
    expect(s).not.toContain('/')
  })
  test('indented / CRLF marker lines are stripped', () => {
    expect(speakable(`Done.\r\n  [attached image: ${DIR}/a.png]\r\n`)).toBe('Done.')
  })
  test('markdown noise is still cleaned', () => {
    expect(speakable('**Hi** see [the docs](https://x.y/z) or https://a.b')).toBe('Hi see the docs or a link')
    expect(speakable('run `ls`')).toBe('run ls')
  })
  test('ordinary text is untouched', () => {
    expect(speakable('It is sunny.')).toBe('It is sunny.')
  })
})

describe('chunkForSpeech', () => {
  test('short text is one piece', () => {
    expect(chunkForSpeech('Hello there. How are you?')).toEqual(['Hello there. How are you?'])
  })
  test('long text is split at sentence ends, each piece ≤ ~220 chars', () => {
    const s = Array.from({ length: 12 }, (_, i) => `Sentence number ${i} is here and it is fairly long.`).join(' ')
    const parts = chunkForSpeech(s)
    expect(parts.length).toBeGreaterThan(1)
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(260)
    expect(parts.join(' ')).toBe(s)
  })
})

describe('speakable — audio', () => {
  test('voice-sample markers are not read aloud, whole-line or inline', () => {
    expect(speakable(`Kokoro first:\n[attached file: ${DIR}/voice-out-1.ogg]\nthen Piper:\n[attached audio: ${DIR}/voice-out-2.ogg]`))
      .toBe('Kokoro first:\nthen Piper:')
    const s = speakable(`listen [attached audio: ${DIR}/a.ogg] now`)
    expect(s).toBe('listen now')
    expect(s).not.toContain('/')
  })
})
