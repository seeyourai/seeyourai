// Sharing a photo from a phone into a bot's chat thread.
//
// The chat wire format is a single `text` string, so an attachment can only
// reach the model as a PATH it then Reads. Everything that can go wrong here is
// silent: a filename that escapes the attachments dir, an id that traverses out
// of it on the way back, or a message that stores the bytes but never tells the
// model where they are. None of those raise — they just produce a bot that says
// "I can't see images". Hence a test.

import { test, expect, describe } from 'bun:test'
import { rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseRange } from '../src/lib/core/http-file.ts'
import { attachmentExt, attachmentMessage, attachmentPath, attachmentsDir, saveAttachment, sniffAudioType } from '../src/chat/attachments.ts'
import { mkdtemp } from './tmp'

describe('attachmentExt', () => {
  test('prefers the client filename extension', () => {
    expect(attachmentExt('holiday.JPEG', 'image/png')).toBe('.jpeg')
  })
  test('falls back to the content type when the name has none', () => {
    expect(attachmentExt('screenshot', 'image/png')).toBe('.png')
    expect(attachmentExt(undefined, 'image/jpeg; charset=binary')).toBe('.jpg')
  })
  test('never returns a path separator, however hostile the name', () => {
    // A share sheet hands us whatever the source app called the file.
    for (const name of ['../../../../etc/passwd', 'a/b/c.png', '..\\win.png', '']) {
      const ext = attachmentExt(name, 'application/octet-stream')
      expect(ext.includes('/')).toBe(false)
      expect(ext.includes('\\')).toBe(false)
    }
  })
  test('unknown type degrades to .bin rather than throwing', () => {
    expect(attachmentExt(undefined, 'application/x-nonsense')).toBe('.bin')
    expect(attachmentExt(undefined, undefined)).toBe('.bin')
  })
})

describe('saveAttachment', () => {
  test('writes the bytes inside the bot’s own attachments dir', async () => {
    const home = await mkdtemp(join(tmpdir(), 'chat-attach-'))
    try {
      const bytes = new Uint8Array([1, 2, 3, 4, 5])
      const a = await saveAttachment(home, 'devbot', 'mobile-mia-ab12cd', bytes, {
        filename: 'photo.jpg',
        contentType: 'image/jpeg',
      })
      expect(a.path.startsWith(attachmentsDir(home, 'devbot') + '/')).toBe(true)
      expect(a.size).toBe(5)
      expect(a.contentType).toBe('image/jpeg')
      expect(new Uint8Array(await readFile(a.path))).toEqual(bytes)
      // The id names the thread, so a stray file on disk says who sent it.
      expect(a.id.startsWith('mobile-mia-ab12cd-')).toBe(true)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  test('a traversing filename cannot escape the dir', async () => {
    const home = await mkdtemp(join(tmpdir(), 'chat-attach-'))
    try {
      const a = await saveAttachment(home, 'bot', 'main', new Uint8Array([0]), {
        filename: '../../../../tmp/pwned.png',
        contentType: 'image/png',
      })
      expect(a.path.startsWith(attachmentsDir(home, 'bot') + '/')).toBe(true)
      expect(a.path.includes('..')).toBe(false)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  test('two shares in the same thread do not collide', async () => {
    const home = await mkdtemp(join(tmpdir(), 'chat-attach-'))
    try {
      const one = await saveAttachment(home, 'bot', 'main', new Uint8Array([1]), { filename: 'a.png' })
      const two = await saveAttachment(home, 'bot', 'main', new Uint8Array([2]), { filename: 'a.png' })
      expect(one.path).not.toBe(two.path)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})

describe('attachmentPath', () => {
  test('resolves a stored id back to the same file', async () => {
    const home = await mkdtemp(join(tmpdir(), 'chat-attach-'))
    try {
      const a = await saveAttachment(home, 'bot', 'main', new Uint8Array([7]), { filename: 'x.png' })
      expect(attachmentPath(home, 'bot', a.id)).toBe(a.path)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  test('refuses traversal in the URL segment', () => {
    const home = '/tmp/nowhere'
    for (const bad of ['../../etc/passwd', '..%2Fetc', '.', '..', '', '/etc/passwd']) {
      const got = attachmentPath(home, 'bot', bad)
      if (got !== null) expect(got.startsWith(attachmentsDir(home, 'bot') + '/')).toBe(true)
      expect(got?.includes('..')).not.toBe(true)
    }
  })
})

describe('attachmentMessage', () => {
  test('names the absolute path on its own line so the model can Read it', () => {
    const text = attachmentMessage('[Mia · Phone] look at this', [
      { id: 'x', path: '/home/.seeyourai/channels/b/web/attachments/x.jpg', name: 'x.jpg', size: 1, contentType: 'image/jpeg' },
    ])
    // …and the name it came with and its size, for the file bubble.
    expect(text).toBe(
      '[Mia · Phone] look at this\n[attached image: /home/.seeyourai/channels/b/web/attachments/x.jpg | x.jpg | 1 bytes]',
    )
  })

  test('a caption-less share is still a valid message', () => {
    const text = attachmentMessage('  ', [
      { id: 'x', path: '/p/x.pdf', name: 'x.pdf', size: 1, contentType: 'application/pdf' },
    ])
    // No leading blank line — an empty caption must not produce one, or the
    // model sees a message that starts with whitespace and reads as truncated.
    expect(text).toBe('[attached file: /p/x.pdf | x.pdf | 1 bytes]')
  })

  test('non-images are labelled as files, not images', () => {
    const text = attachmentMessage('', [
      { id: 'a', path: '/p/a.png', name: 'a.png', size: 1, contentType: 'image/png' },
      { id: 'b', path: '/p/b.pdf', name: 'b.pdf', size: 1, contentType: 'application/pdf' },
    ])
    expect(text.split('\n')).toEqual(['[attached image: /p/a.png | a.png | 1 bytes]', '[attached file: /p/b.pdf | b.pdf | 1 bytes]'])
  })
})

describe('attachmentMessage carries the original name and size', () => {
  test('a stored file with a hostile name is written as one safe marker line', () => {
    const text = attachmentMessage('', [
      { id: 'main-ab12cd34.pdf', path: '/h/channels/b/web/attachments/main-ab12cd34.pdf', name: 'Q3 [draft]\n| x.pdf', size: 20480, contentType: 'application/pdf' },
    ])
    expect(text).toBe('[attached file: /h/channels/b/web/attachments/main-ab12cd34.pdf | Q3 (draft) - x.pdf | 20480 bytes]')
    expect(text.split('\n')).toHaveLength(1)
  })
  test('a file with no name of its own (name = its id) adds nothing: the old line', () => {
    expect(attachmentMessage('', [
      { id: 'main-1.ogg', path: '/h/channels/b/web/attachments/main-1.ogg', name: 'main-1.ogg', size: 9, contentType: 'audio/ogg' },
    ])).toBe('[attached file: /h/channels/b/web/attachments/main-1.ogg]')
  })
})

describe('a video or voice note named .webm', () => {
  test('video/webm keeps .webm (a video); audio/webm named .webm is stored as .weba (a voice note)', () => {
    expect(attachmentExt('clip.webm', 'video/webm')).toBe('.webm')
    expect(attachmentExt('clip.webm', 'audio/webm;codecs=opus')).toBe('.weba')
    expect(attachmentExt('clip.mov', 'video/quicktime')).toBe('.mov')
    expect(attachmentExt('clip.m4v', undefined)).toBe('.m4v')
  })
})

const bytes = (...xs: (number | string)[]) =>
  new Uint8Array(xs.flatMap(x => (typeof x === 'string' ? [...x].map(c => c.charCodeAt(0)) : [x])))

describe('audio types', () => {
  test('attachmentExt maps audio content types when the name has no extension', () => {
    expect(attachmentExt('voice note', 'audio/ogg; codecs=opus')).toBe('.ogg')
    expect(attachmentExt(undefined, 'audio/mpeg')).toBe('.mp3')
    expect(attachmentExt(undefined, 'audio/mp4')).toBe('.m4a')
    expect(attachmentExt(undefined, 'audio/x-wav')).toBe('.wav')
    expect(attachmentExt(undefined, 'audio/webm')).toBe('.weba')
    expect(attachmentExt('kokoro.OPUS', 'application/octet-stream')).toBe('.opus')
  })
  test('sniffAudioType recognises each container by its magic number', () => {
    expect(sniffAudioType(bytes('OggS', 0, 2))).toBe('audio/ogg')
    expect(sniffAudioType(bytes('ID3', 4, 0))).toBe('audio/mpeg')
    expect(sniffAudioType(bytes(0xff, 0xfb, 0x90, 0x64))).toBe('audio/mpeg') // MPEG-1 layer III
    expect(sniffAudioType(bytes(0xff, 0xf1, 0x50, 0x80))).toBe('audio/aac') // ADTS
    expect(sniffAudioType(bytes('RIFF', 1, 2, 3, 4, 'WAVE'))).toBe('audio/wav')
    expect(sniffAudioType(bytes('fLaC'))).toBe('audio/flac')
    expect(sniffAudioType(bytes(0, 0, 0, 0x20, 'ftyp', 'M4A '))).toBe('audio/mp4')
    expect(sniffAudioType(bytes(0x1a, 0x45, 0xdf, 0xa3))).toBe('audio/webm')
  })
  test('sniffAudioType refuses everything else (never names html, images or generic mp4)', () => {
    expect(sniffAudioType(bytes('<html><script>'))).toBeNull()
    expect(sniffAudioType(bytes(0x89, 'PNG', 0x0d, 0x0a))).toBeNull()
    expect(sniffAudioType(bytes(0, 0, 0, 0x20, 'ftyp', 'isom'))).toBeNull()
    expect(sniffAudioType(bytes('RIFF', 1, 2, 3, 4, 'AVI '))).toBeNull()
    expect(sniffAudioType(bytes('Ogg'))).toBeNull()
    expect(sniffAudioType(new Uint8Array())).toBeNull()
  })
  test('an extension-less audio upload is named from its bytes', async () => {
    const home = await mkdtemp(join(tmpdir(), 'chat-att-sniff-'))
    try {
      const a = await saveAttachment(home, 'b', 'main', bytes('OggS', 0, 2, 0, 0), { filename: 'voice', contentType: 'application/octet-stream' })
      expect(a.id).toEndWith('.ogg')
      const b = await saveAttachment(home, 'b', 'main', bytes('hello'), { filename: 'notes' })
      expect(b.id).toEndWith('.bin')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})

describe('parseRange', () => {
  test('the shapes Chrome sends', () => {
    expect(parseRange('bytes=0-', 1000)).toEqual({ start: 0, end: 999 })
    expect(parseRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 })
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 })
    expect(parseRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999 })
  })
  test('unsatisfiable → 416', () => {
    expect(parseRange('bytes=1000-', 1000)).toBe('unsatisfiable')
    expect(parseRange('bytes=-0', 1000)).toBe('unsatisfiable')
    expect(parseRange('bytes=0-', 0)).toBe('unsatisfiable')
  })
  test('absent, malformed or multi-range → serve the whole file', () => {
    for (const h of [null, undefined, '', 'bytes=', 'bytes=-', 'items=0-1', 'bytes=0-1,5-9', 'bytes=9-1', 'bytes=a-b'])
      expect(parseRange(h, 1000)).toBeNull()
  })
})
