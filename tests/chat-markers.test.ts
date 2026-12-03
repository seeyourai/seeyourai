// The chat view renders `[attached image: /abs/path]` lines as inline pictures.
// The mapping from a host path to a URL is the part that can go quietly wrong:
// too loose and the page offers up paths outside the attachments dir, too strict
// and every picture a bot sends shows as a raw path. Hence a test.

import { test, expect, describe } from 'bun:test'
import { attachmentUrl, splitMarkers, stripMarkers } from '../src/lib/channels/chat-markers.ts'
import { attachmentMessage } from '../src/commands/chat.ts'

const DIR = '/Users/you/.seeyourai/channels/alexbot/web/attachments'

describe('attachmentUrl', () => {
  test('a file in the bot’s own attachments dir maps to the serving route', () => {
    expect(attachmentUrl('alexbot', `${DIR}/voice-ab12cd34.png`)).toBe('/api/chat/alexbot/attachments/voice-ab12cd34.png')
  })
  test('works for any home (the page does not know SEEYOURAI_HOME)', () => {
    expect(attachmentUrl('b', '/srv/h/channels/b/web/attachments/x.jpg')).toBe('/api/chat/b/attachments/x.jpg')
  })
  test('a remote bot (bot@host): a file in ITS dir on that host maps through this host\'s proxy', () => {
    expect(attachmentUrl('weatherbot@otherhost', '/home/x/.seeyourai/channels/weatherbot/web/attachments/out-1.png'))
      .toBe('/api/chat/weatherbot%40otherhost/attachments/out-1.png')
    expect(attachmentUrl('weatherbot@otherhost', '/home/x/.seeyourai/channels/otherbot/web/attachments/out-1.png')).toBeNull()
    expect(attachmentUrl('weatherbot@other.host.example', '/h/channels/weatherbot/web/attachments/out-1.png')).toBeNull()
    expect(attachmentUrl('weatherbot@', '/h/channels/weatherbot/web/attachments/out-1.png')).toBeNull()
  })
  test('another bot’s dir is refused', () => {
    expect(attachmentUrl('rileybot', `${DIR}/voice-1.png`)).toBeNull()
  })
  test('outside the attachments dir is refused', () => {
    for (const p of [
      '/etc/passwd',
      '/Users/you/.seeyourai/channels/alexbot/web/threads/voice.jsonl',
      '/Users/you/Development/my-bots/alexbot/memory/pictures/castle.png',
      `${DIR}`,
      `${DIR}/sub/x.png`,
      'channels/alexbot/web/attachments/x.png', // relative
    ]) expect(attachmentUrl('alexbot', p)).toBeNull()
  })
  test('traversal and odd shapes are refused', () => {
    for (const p of [
      `${DIR}/../../../../etc/passwd`,
      `${DIR}/..`,
      `${DIR}/.`,
      `${DIR}/.hidden.png`,
      `/a/../channels/alexbot/web/attachments/x.png`,
      `/a/./channels/alexbot/web/attachments/x.png`,
      `/a//channels/alexbot/web/attachments/x.png`,
      `${DIR}/x\\..\\y.png`,
      `${DIR}/x%2F..png`,
      `${DIR}/x y.png`,
      `${DIR}/x.png\0`,
    ]) expect(attachmentUrl('alexbot', p)).toBeNull()
  })
  test('a bot name that is not a plain name is refused', () => {
    expect(attachmentUrl('../x', '/h/channels/../x/web/attachments/a.png')).toBeNull()
  })
})

describe('splitMarkers', () => {
  test('caption then image, in an "in" line written by attachmentMessage', () => {
    const text = attachmentMessage('look at this', [
      { id: 'voice-1.jpg', path: `${DIR}/voice-1.jpg`, name: 'p.jpg', size: 1, contentType: 'image/jpeg' },
    ])
    expect(splitMarkers('alexbot', text)).toEqual([
      { kind: 'text', text: 'look at this' },
      { kind: 'image', path: `${DIR}/voice-1.jpg`, url: '/api/chat/alexbot/attachments/voice-1.jpg', name: 'voice-1.jpg' },
    ])
  })
  test('an "out" reply with text around an image keeps both runs, in order', () => {
    const parts = splitMarkers('alexbot', `Here is a castle!\n[attached image: ${DIR}/voice-out-9.png]\nDo you like it?`)
    expect(parts.map(p => p.kind)).toEqual(['text', 'image', 'text'])
  })
  test('files are links, not images', () => {
    expect(splitMarkers('alexbot', `[attached file: ${DIR}/a.pdf]`)[0]!.kind).toBe('file')
  })
  test('a marker that does not map stays as visible text', () => {
    const parts = splitMarkers('alexbot', '[attached image: /etc/passwd]')
    expect(parts).toEqual([{ kind: 'text', text: '[attached image: /etc/passwd]' }])
  })
  test('a marker mid-sentence is not a marker', () => {
    const t = `see [attached image: ${DIR}/a.png] here`
    expect(splitMarkers('alexbot', t)).toEqual([{ kind: 'text', text: t }])
  })
  test('plain text is one run', () => {
    expect(splitMarkers('alexbot', 'hi')).toEqual([{ kind: 'text', text: 'hi' }])
  })
})

describe('stripMarkers', () => {
  test('drops marker lines so a reply is not read aloud as a path', () => {
    expect(stripMarkers(`A castle!\n[attached image: ${DIR}/a.png]`)).toBe('A castle!')
    expect(stripMarkers(`[attached image: ${DIR}/a.png]`)).toBe('')
  })
})

// Bots send TTS samples as `[attached file: …/x.ogg]` (reply { files } keeps the
// extension). The page must play those inline without the bot changing anything.
describe('audio attachments', () => {
  test('a file marker with an audio extension becomes an audio part', () => {
    for (const ext of ['ogg', 'opus', 'mp3', 'm4a', 'wav', 'webm', 'OGG']) {
      const parts = splitMarkers('alexbot', `Kokoro:\n[attached file: ${DIR}/voice-out-1.${ext}]`)
      expect(parts[1]).toMatchObject({ kind: 'audio', name: `voice-out-1.${ext}`, url: `/api/chat/alexbot/attachments/voice-out-1.${ext}` })
    }
  })
  test('an explicit [attached audio: …] marker is accepted too', () => {
    expect(splitMarkers('alexbot', `[attached audio: ${DIR}/a.bin]`)).toEqual([
      { kind: 'audio', path: `${DIR}/a.bin`, url: '/api/chat/alexbot/attachments/a.bin', name: 'a.bin' },
    ])
  })
  test('non-audio files stay links; images stay images', () => {
    expect(splitMarkers('alexbot', `[attached file: ${DIR}/a.pdf]`)[0]!.kind).toBe('file')
    expect(splitMarkers('alexbot', `[attached file: ${DIR}/a.bin]`)[0]!.kind).toBe('file')
    expect(splitMarkers('alexbot', `[attached image: ${DIR}/a.png]`)[0]!.kind).toBe('image')
  })
  test('an audio marker outside the attachments dir is still plain text', () => {
    expect(splitMarkers('alexbot', '[attached audio: /etc/x.ogg]')).toEqual([{ kind: 'text', text: '[attached audio: /etc/x.ogg]' }])
  })
  test('stripMarkers drops audio marker lines', () => {
    expect(stripMarkers(`Piper:\n[attached audio: ${DIR}/a.ogg]\n[attached file: ${DIR}/b.mp3]`)).toBe('Piper:')
  })
})
