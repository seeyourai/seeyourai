// What a message with attachments renders as, for real (React's server renderer on the real
// MessageBody): an album, a video player, a file bubble, and an OLD marker with no name.
// Gestures and the viewer need a browser; these are the parts that do not.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// ChatThread.tsx uses DOM types; the tests' tsc program has none, so it is loaded by a path tsc does not follow.
const CHAT_THREAD = '../src/ui/components/' + 'ChatThread.tsx'
const { MessageBody } = (await import(CHAT_THREAD)) as { MessageBody: (p: { bot: string; text: string }) => unknown }
const render = (text: string) => renderToStaticMarkup(createElement(MessageBody as never, { bot: 'helperbot', text }))

const DIR = '/h/channels/helperbot/web/attachments'
const img = (n: number) => `[attached image: ${DIR}/main-000000${n}.jpg | pic ${n}.jpg | 1000 bytes]`

describe('albums', () => {
  test('4 pictures in a row are one grid of 4 tiles, each a button that opens the viewer', () => {
    const html = render([1, 2, 3, 4].map(img).join('\n'))
    expect(html.match(/class="chat-album n4"/g)).toHaveLength(1)
    expect(html.match(/chat-album-tile/g)).toHaveLength(4)
    expect(html).not.toContain('chat-album-more')
    expect(html).not.toMatch(/class="[^"]*chat-img/)
  })
  test('7 pictures: 4 tiles and "+3" on the last', () => {
    const html = render([1, 2, 3, 4, 5, 6, 7].map(img).join('\n'))
    expect(html.match(/chat-album-tile/g)).toHaveLength(4)
    expect(html).toContain('+3')
  })
  test('3 pictures: the first tile is the wide one', () => {
    const html = render([1, 2, 3].map(img).join('\n'))
    expect(html).toContain('class="chat-album n3"')
    expect(html.match(/chat-album-tile wide/g)).toHaveLength(1)
  })
  test('a single picture is not an album', () => {
    const html = render(img(1))
    expect(html).toMatch(/class="[^"]*chat-img/)
    expect(html).not.toContain('chat-album')
  })
})

describe('video', () => {
  test('an inline <video> with controls, plays inline on a phone, loads only metadata', () => {
    const html = render(`[attached file: ${DIR}/main-1.mp4 | beach.mp4 | 9000000 bytes]`)
    expect(html).toContain('<video controls="" playsInline="" preload="metadata" src="/api/chat/helperbot/attachments/main-1.mp4"')
    expect(html).not.toContain('chat-fileb')
  })
})

describe('file bubbles', () => {
  test('a file shows its own name, its size, and downloads under that name', () => {
    const html = render(`[attached file: ${DIR}/main-1.pdf | Quarterly report.pdf | 20480 bytes]`)
    expect(html).toContain('class="chat-fileb"')
    expect(html).toContain('href="/api/chat/helperbot/attachments/main-1.pdf?name=Quarterly%20report.pdf"')
    expect(html).toContain('download="Quarterly report.pdf"')
    expect(html).toContain('>Quarterly report.pdf<')
    expect(html).toContain('20.0 KB')
    expect(html).toContain('📕')
  })
  test('an OLD message (no name in the marker) still shows, under its stored name, with no size', () => {
    const html = render(`[attached file: ${DIR}/main-ab12cd34.pdf]`)
    expect(html).toContain('>main-ab12cd34.pdf<')
    expect(html).toContain('download="main-ab12cd34.pdf"')
    expect(html).toContain('>PDF<')
  })
  test('a hostile name is text, never markup, and its download name is made safe', () => {
    const html = render(`[attached file: ${DIR}/main-1.bin | <img src=x onerror=alert(1)>../../x.html | 5 bytes]`)
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;.._.._x.html')
    expect(html).toMatch(/download="_img src=x onerror=alert\(1\)_\.\._\.\._x\.html"/)
    expect(html).not.toMatch(/download="[^"]*[\/\\]/)
  })
  test('an svg sent as a file is a download, not inline markup; sent as an image it is an <img> only', () => {
    const asFile = render(`[attached file: ${DIR}/main-1.svg | logo.svg | 5 bytes]`)
    expect(asFile).toContain('chat-fileb')
    expect(asFile).not.toContain('<svg')
    const asImg = render(`[attached image: ${DIR}/main-1.svg | logo.svg | 5 bytes]`)
    expect(asImg).toContain('<img src="/api/chat/helperbot/attachments/main-1.svg"')
    expect(asImg).not.toContain('<svg')
    expect(asImg).not.toContain('<iframe')
    expect(asImg).not.toContain('<object')
  })
  test('audio is still a player, with the sender’s name on its download link', () => {
    const html = render(`[attached file: ${DIR}/main-1.ogg | note.ogg | 5 bytes]`)
    expect(html).toContain('<audio controls=""')
    expect(html).toContain('download="note.ogg"')
  })
})
