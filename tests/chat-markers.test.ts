// The chat view renders `[attached image: /abs/path]` lines as inline pictures.
// The mapping from a host path to a URL is the part that can go quietly wrong:
// too loose and the page offers up paths outside the attachments dir, too strict
// and every picture a bot sends shows as a raw path. Hence a test.

import { test, expect, describe } from 'bun:test'
import {
  MARKER_NAME_MAX, attachmentUrl, isVideoName, markerLine, markerName, parseMarkerBody, splitMarkers, stripMarkers,
} from '../src/lib/channels/chat-markers.ts'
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
      { kind: 'image', path: `${DIR}/voice-1.jpg`, url: '/api/chat/alexbot/attachments/voice-1.jpg', name: 'voice-1.jpg', label: 'p.jpg', size: 1 },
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
    for (const ext of ['ogg', 'opus', 'mp3', 'm4a', 'wav', 'weba', 'OGG']) {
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

// .webm is a video here; a voice note recorded in the browser is stored as .weba (attachmentExt).
describe('video attachments', () => {
  test('a file marker with a video extension becomes a video part', () => {
    for (const ext of ['mp4', 'webm', 'mov', 'm4v', 'MP4', 'MoV']) {
      expect(splitMarkers('alexbot', `[attached file: ${DIR}/voice-ab12cd34.${ext}]`)).toEqual([
        { kind: 'video', path: `${DIR}/voice-ab12cd34.${ext}`, url: `/api/chat/alexbot/attachments/voice-ab12cd34.${ext}`, name: `voice-ab12cd34.${ext}` },
      ])
    }
  })
  test('an image marker stays an image whatever the extension; an audio extension stays audio', () => {
    expect(splitMarkers('alexbot', `[attached image: ${DIR}/a.mp4]`)[0]!.kind).toBe('image')
    expect(splitMarkers('alexbot', `[attached file: ${DIR}/a.m4a]`)[0]!.kind).toBe('audio')
    expect(splitMarkers('alexbot', `[attached file: ${DIR}/a.mkv]`)[0]!.kind).toBe('file')
  })
  test('isVideoName', () => {
    expect(isVideoName('clip.MOV')).toBe(true)
    expect(isVideoName('clip.weba')).toBe(false)
    expect(isVideoName('clip')).toBe(false)
  })
  test('a video marker outside the attachments dir is plain text', () => {
    expect(splitMarkers('alexbot', '[attached file: /etc/x.mp4]')).toEqual([{ kind: 'text', text: '[attached file: /etc/x.mp4]' }])
  })
})

describe('the original name and size in a marker', () => {
  test('a marker with a name and size gives label and size; the stored name stays the id', () => {
    const line = `[attached file: ${DIR}/voice-ab12cd34.pdf | Quarterly report (final).pdf | 20480 bytes]`
    expect(splitMarkers('alexbot', line)).toEqual([
      { kind: 'file', path: `${DIR}/voice-ab12cd34.pdf`, url: '/api/chat/alexbot/attachments/voice-ab12cd34.pdf', name: 'voice-ab12cd34.pdf', label: 'Quarterly report (final).pdf', size: 20480 },
    ])
  })
  test('an OLD marker (just the path) has no label and no size: the page falls back to the stored name', () => {
    const [p] = splitMarkers('alexbot', `[attached file: ${DIR}/voice-ab12cd34.pdf]`)
    expect(p).toEqual({ kind: 'file', path: `${DIR}/voice-ab12cd34.pdf`, url: '/api/chat/alexbot/attachments/voice-ab12cd34.pdf', name: 'voice-ab12cd34.pdf' })
    expect('label' in p!).toBe(false)
    expect('size' in p!).toBe(false)
  })
  test('works for every kind, and a home with spaces in its path', () => {
    const dir = '/srv/alex example/.seeyourai/channels/alexbot/web/attachments'
    const parts = splitMarkers('alexbot', [
      `[attached image: ${dir}/a-1.jpg | IMG_0042.JPG | 3000 bytes]`,
      `[attached file: ${dir}/a-2.mp4 | beach day.mp4 | 9000000 bytes]`,
      `[attached audio: ${dir}/a-3.ogg | note.ogg | 500 bytes]`,
    ].join('\n'))
    expect(parts.map(p => p.kind === 'text' ? 'text' : [p.kind, p.label, p.size])).toEqual([
      ['image', 'IMG_0042.JPG', 3000], ['video', 'beach day.mp4', 9000000], ['audio', 'note.ogg', 500],
    ])
  })
  test('a name only (hand-written) is a label with no size; a name that looks like a size is still a name', () => {
    expect(parseMarkerBody('/p/a.pdf | notes.pdf')).toEqual({ path: '/p/a.pdf', label: 'notes.pdf' })
    expect(parseMarkerBody('/p/a.pdf | 12 bytes')).toEqual({ path: '/p/a.pdf', label: '12 bytes' })
  })
  test('a name containing the separator survives as text', () => {
    expect(parseMarkerBody('/p/a.pdf | a | b.pdf | 10 bytes')).toEqual({ path: '/p/a.pdf', label: 'a - b.pdf', size: 10 })
  })
  test('a marker whose path does not map stays text, name or not', () => {
    const t = '[attached file: /etc/passwd | passwd | 10 bytes]'
    expect(splitMarkers('alexbot', t)).toEqual([{ kind: 'text', text: t }])
  })
  test('a hostile name in a hand-written marker comes out as one safe line', () => {
    const [p] = splitMarkers('alexbot', `[attached file: ${DIR}/a.pdf | <img src=x onerror=alert(1)>\u202Egnp.exe | 1 bytes]`)
    expect(p).toMatchObject({ kind: 'file' })
    const label = (p as { label: string }).label
    expect(label).not.toMatch(/[\u202e\n]/)
    // Kept as text: the page renders it as a React text child, never as HTML.
    expect(label).toContain('<img src=x onerror=alert(1)>')
  })
  test('stripMarkers and the speech helpers still drop a marker that carries a name', () => {
    expect(stripMarkers(`Here.\n[attached file: ${DIR}/a.pdf | a.pdf | 1 bytes]`)).toBe('Here.')
  })
})

describe('markerName', () => {
  test('control, bidi, path and marker characters are neutralised', () => {
    expect(markerName('a\nb\tc')).toBe('a b c')
    expect(markerName('\u202eexe.txt')).toBe('exe.txt')
    expect(markerName('../../etc/passwd')).toBe('.._.._etc_passwd')
    expect(markerName('C:\\Users\\x.txt')).toBe('C:_Users_x.txt')
    expect(markerName('a [1] | b.png')).toBe('a (1) - b.png')
    expect(markerName('   ')).toBe('')
    expect(markerName(undefined)).toBe('')
  })
  test('a long name is cut in the middle and keeps its extension', () => {
    const n = markerName(`${'x'.repeat(300)}.pdf`)
    expect(n.length).toBe(MARKER_NAME_MAX)
    expect(n).toEndWith('….pdf')
  })
})

describe('markerLine', () => {
  test('with a name, the size always goes too, and the line round-trips', () => {
    const line = markerLine('file', `${DIR}/a-1.pdf`, 'Q3 report.pdf', 2048)
    expect(line).toBe(`[attached file: ${DIR}/a-1.pdf | Q3 report.pdf | 2048 bytes]`)
    expect(splitMarkers('alexbot', line)[0]).toMatchObject({ kind: 'file', label: 'Q3 report.pdf', size: 2048 })
  })
  test('with no usable name it is the old, path-only line', () => {
    expect(markerLine('image', `${DIR}/a-1.png`)).toBe(`[attached image: ${DIR}/a-1.png]`)
    expect(markerLine('image', `${DIR}/a-1.png`, ' / ', 5)).toBe(`[attached image: ${DIR}/a-1.png | _ | 5 bytes]`)
    expect(markerLine('image', `${DIR}/a-1.png`, '', 5)).toBe(`[attached image: ${DIR}/a-1.png]`)
  })
  test('an odd size is written as 0, never as text', () => {
    expect(markerLine('file', '/p/a.pdf', 'a.pdf', Number.NaN)).toBe('[attached file: /p/a.pdf | a.pdf | 0 bytes]')
    expect(markerLine('file', '/p/a.pdf', 'a.pdf', -4)).toBe('[attached file: /p/a.pdf | a.pdf | 0 bytes]')
  })
})
