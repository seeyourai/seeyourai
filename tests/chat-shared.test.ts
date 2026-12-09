import { describe, expect, test } from 'bun:test'
import { extractShared, linkHost, type SharedSourceLine } from '../src/ui/chat-shared.ts'
import { markerLine } from '../src/lib/channels/chat-markers.ts'
import { SPOKEN_SUFFIX } from '../packages/talk-sdk/src/browser/conversation.ts'

const BOT = 'helperbot'
const att = (name: string) => `/tmp/home/.seeyourai/channels/${BOT}/web/attachments/${name}`

describe('linkHost', () => {
  test('strips www. and keeps subdomains', () => {
    expect(linkHost('https://www.example.com/docs')).toBe('example.com')
    expect(linkHost('https://docs.example.com/guide')).toBe('docs.example.com')
    expect(linkHost('http://100.64.0.1:4321/status')).toBe('100.64.0.1')
    expect(linkHost('not-a-url')).toBe('')
  })
})

describe('extractShared', () => {
  test('extracts media, files, and links newest first', () => {
    const lines: SharedSourceLine[] = [
      {
        id: 'm1',
        direction: 'in',
        ts: '2026-12-01T10:00:00.000Z',
        text: `Check https://www.example.com/ferry and see attached.\n${markerLine('image', att('a1.png'), 'harbour.png', 1024)}`,
      },
      {
        id: 'm2',
        direction: 'out',
        ts: '2026-12-02T09:00:00.000Z',
        text: `Here is the timetable and a clip.\n${markerLine('file', att('b1.pdf'), 'Ferry timetable.pdf', 4096)}\n${markerLine('file', att('b2.webm'), 'harbour.webm', 8192)}`,
      },
      {
        id: 'm3',
        direction: 'out',
        ts: '2026-12-02T14:00:00.000Z',
        text: `More info at [the schedule](https://docs.example.com/times)\n${markerLine('audio', att('c1.ogg'), 'note.ogg', 2048)}`,
      },
    ]

    const res = extractShared(BOT, lines)

    // Media: newest message first (m2 video, then m1 image)
    expect(res.media.map(m => [m.lineId, m.kind, m.label])).toEqual([
      ['m2', 'video', 'harbour.webm'],
      ['m1', 'image', 'harbour.png'],
    ])

    // Files: newest message first (m3 audio, then m2 pdf)
    expect(res.files.map(f => [f.lineId, f.kind, f.label, f.size])).toEqual([
      ['m3', 'audio', 'note.ogg', 2048],
      ['m2', 'file', 'Ferry timetable.pdf', 4096],
    ])

    // Links: newest message first (m3 then m1)
    expect(res.links.map(l => [l.lineId, l.host, l.href])).toEqual([
      ['m3', 'docs.example.com', 'https://docs.example.com/times'],
      ['m1', 'example.com', 'https://www.example.com/ferry'],
    ])
    expect(res.links[1]?.snippet).toContain('Check https://www.example.com/ferry')
  })

  test('preserves in-message order for albums while ordering messages newest first', () => {
    const lines: SharedSourceLine[] = [
      {
        id: 'm1',
        direction: 'in',
        ts: '2026-12-01T10:00:00.000Z',
        text: [
          markerLine('image', att('p1.png'), 'first.png', 100),
          markerLine('image', att('p2.png'), 'second.png', 200),
        ].join('\n'),
      },
      {
        id: 'm2',
        direction: 'out',
        ts: '2026-12-02T10:00:00.000Z',
        text: markerLine('image', att('p3.png'), 'third.png', 300),
      },
    ]

    const res = extractShared(BOT, lines)
    expect(res.media.map(m => m.label)).toEqual(['third.png', 'first.png', 'second.png'])
  })

  test('skips links in code blocks and inline code, strips spoken suffix, deduplicates per message', () => {
    const lines: SharedSourceLine[] = [
      {
        id: 'm1',
        direction: 'in',
        ts: '2026-12-02T12:00:00.000Z',
        text: [
          'See https://example.com/a and https://example.com/a again.',
          'Ignore `https://ignored-inline.example.com/` in inline code.',
          '```sh',
          'curl https://ignored-fence.example.com/',
          '```',
          '$ curl https://ignored-shell.example.com/',
        ].join('\n') + SPOKEN_SUFFIX,
      },
    ]

    const res = extractShared(BOT, lines)
    expect(res.links).toHaveLength(1)
    expect(res.links[0]?.href).toBe('https://example.com/a')
    expect(res.links[0]?.snippet).not.toContain('transcribed locally')
  })

  test('excludes broken media urls and ignores markers for other bots', () => {
    const otherAtt = '/tmp/home/.seeyourai/channels/otherbot/web/attachments/x.png'
    const lines: SharedSourceLine[] = [
      {
        id: 'm1',
        direction: 'out',
        ts: '2026-12-02T12:00:00.000Z',
        text: [
          markerLine('image', att('good.png'), 'good.png', 100),
          markerLine('image', att('bad.png'), 'bad.png', 100),
          markerLine('image', otherAtt, 'other.png', 100),
        ].join('\n'),
      },
    ]

    const broken = new Set([`/api/chat/${BOT}/attachments/bad.png`])
    const res = extractShared(BOT, lines, broken)
    expect(res.media.map(m => m.label)).toEqual(['good.png'])
  })

  test('breaks timestamp ties by later thread position', () => {
    const lines: SharedSourceLine[] = [
      { id: 'm1', direction: 'in', ts: '2026-12-02T12:00:00.000Z', text: 'First https://one.example.com' },
      { id: 'm2', direction: 'out', ts: '2026-12-02T12:00:00.000Z', text: 'Second https://two.example.com' },
    ]
    const res = extractShared(BOT, lines)
    expect(res.links.map(l => l.lineId)).toEqual(['m2', 'm1'])
  })
})
