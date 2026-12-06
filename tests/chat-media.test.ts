// What the viewer pages through, and how an album is laid out: the rules, with no browser.

import { describe, expect, test } from 'bun:test'
import { splitMarkers } from '../src/lib/channels/chat-markers.ts'
import { albumLayout, groupParts, mediaSequence, moveIndex } from '../src/ui/chat-media.ts'

const DIR = '/h/channels/helperbot/web/attachments'
const img = (n: string) => `[attached image: ${DIR}/${n}.png]`
const url = (n: string) => `/api/chat/helperbot/attachments/${n}`

describe('albumLayout', () => {
  test('2 = side by side', () => {
    expect(albumLayout(2)).toEqual({ cols: 2, tiles: [{ index: 0, span: 1 }, { index: 1, span: 1 }], extra: 0 })
  })
  test('3 = one wide tile over two', () => {
    expect(albumLayout(3).tiles.map(t => t.span)).toEqual([2, 1, 1])
    expect(albumLayout(3).extra).toBe(0)
  })
  test('4 = a 2x2 grid', () => {
    expect(albumLayout(4).tiles).toHaveLength(4)
    expect(albumLayout(4).tiles.every(t => t.span === 1)).toBe(true)
    expect(albumLayout(4).extra).toBe(0)
  })
  test('more than 4: still 4 tiles, and "+N" for the rest', () => {
    for (const [n, extra] of [[5, 1], [9, 5], [30, 26]] as const) {
      const l = albumLayout(n)
      expect(l.tiles.map(t => t.index)).toEqual([0, 1, 2, 3])
      expect(l.extra).toBe(extra)
    }
  })
  test('nothing, or a nonsense count, is no tiles', () => {
    expect(albumLayout(0).tiles).toEqual([])
    expect(albumLayout(-3).tiles).toEqual([])
    expect(albumLayout(Number.NaN).tiles).toEqual([])
  })
})

describe('groupParts', () => {
  const kinds = (t: string) => groupParts(splitMarkers('helperbot', t)).map(b => (b.kind === 'album' ? `album${b.images.length}` : b.part.kind))
  test('one picture is a picture, not an album', () => {
    expect(kinds(img('a'))).toEqual(['image'])
  })
  test('pictures in a row are one album', () => {
    expect(kinds(`look\n${img('a')}\n${img('b')}\n${img('c')}`)).toEqual(['text', 'album3'])
  })
  test('text or another kind of file between pictures breaks the run', () => {
    expect(kinds(`${img('a')}\nand\n${img('b')}`)).toEqual(['image', 'text', 'image'])
    expect(kinds(`${img('a')}\n${img('b')}\n[attached file: ${DIR}/c.mp4]\n${img('d')}\n${img('e')}`)).toEqual(['album2', 'video', 'album2'])
  })
  test('an album keeps its pictures in order', () => {
    const [b] = groupParts(splitMarkers('helperbot', `${img('a')}\n${img('b')}`))
    expect(b!.kind === 'album' && b!.images.map(i => i.name)).toEqual(['a.png', 'b.png'])
  })
})

describe('mediaSequence', () => {
  const texts = [
    'hello',
    `${img('a')}\n${img('b')}`,
    `a clip\n[attached file: ${DIR}/c.mp4 | beach.mp4 | 900 bytes]`,
    `[attached file: ${DIR}/d.pdf]\n[attached audio: ${DIR}/e.ogg]`,
    img('f'),
  ]
  test('every picture and video, in conversation order; other files and sound are not in it', () => {
    expect(mediaSequence('helperbot', texts).map(m => m.url)).toEqual([url('a.png'), url('b.png'), url('c.mp4'), url('f.png')])
  })
  test('each item says what it is, and carries the sender’s name when known', () => {
    expect(mediaSequence('helperbot', texts).map(m => [m.kind, m.label])).toEqual([
      ['image', undefined], ['image', undefined], ['video', 'beach.mp4'], ['image', undefined],
    ])
  })
  test('one the browser could not show is left out', () => {
    expect(mediaSequence('helperbot', texts, new Set([url('b.png')])).map(m => m.name)).toEqual(['a.png', 'c.mp4', 'f.png'])
  })
  test('a marker that does not map is not media; another bot’s file is not either', () => {
    expect(mediaSequence('helperbot', ['[attached image: /etc/passwd]', `[attached image: /h/channels/otherbot/web/attachments/x.png]`])).toEqual([])
  })
  test('nothing loaded, nothing to page through', () => {
    expect(mediaSequence('helperbot', [])).toEqual([])
  })
})

describe('moveIndex', () => {
  test('steps, and stops at both ends', () => {
    expect(moveIndex(1, 1, 4)).toBe(2)
    expect(moveIndex(1, -1, 4)).toBe(0)
    expect(moveIndex(0, -1, 4)).toBe(0)
    expect(moveIndex(3, 1, 4)).toBe(3)
  })
})
