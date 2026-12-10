// A text or Markdown attachment's preview (components/chat-media-parts.tsx TextPreviewBody): rendered with the
// chat's own safe Markdown renderer, or as code drawn as text; collapsed to a few lines, expanded on tap, and
// anything unsafe in the file is inert text.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ui = (f: string) => import(`../src/ui/${f}`)
const { TextPreviewBody, fetchText } = (await ui('components/chat-media-parts.tsx')) as {
  TextPreviewBody: (p: any) => unknown
  fetchText: (url: string, signal: AbortSignal, fetcher: typeof fetch) => Promise<{ text: string; cut: boolean; binary: boolean }>
}
const { botOfAttachmentUrl } = (await ui('components/chat-media-parts.tsx')) as { botOfAttachmentUrl: (u: string) => string | undefined }
const { Markdown } = (await ui('components/Markdown.tsx')) as { Markdown: (p: any) => unknown }
const draw = (p: { name?: string; kind: 'markdown' | 'text' | 'code'; text: string; cut?: boolean; expanded?: boolean }) =>
  renderToStaticMarkup(createElement(TextPreviewBody as never, { name: 'f.md', cut: false, expanded: true, ...p }))

const long = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n')

describe('the preview', () => {
  test('a .md file is drawn as Markdown', () => {
    const h = draw({ kind: 'markdown', text: '# Trip\n\n- **one**\n- [map](https://example.com/map)' })
    expect(h).toContain('<h1>Trip</h1>')
    expect(h).toContain('<strong>one</strong>')
    expect(h).toContain('href="https://example.com/map"')
    expect(h).toContain('rel="noopener noreferrer"')
  })
  test('a code file is a monospaced block with its language, a .txt one has none', () => {
    const c = draw({ name: 'a.ts', kind: 'code', text: 'const a = 1' })
    expect(c).toContain('chat-code')
    expect(c).toContain('typescript')
    const t = draw({ name: 'a.txt', kind: 'text', text: 'plain words' })
    expect(t).toContain('plain words')
    expect(t).not.toContain('chat-code-lang')
  })
  test('collapsed it shows a few lines and "Show more"; expanded, all of it and "Show less"', () => {
    const closed = draw({ kind: 'text', text: long, expanded: false })
    expect(closed).toContain('line 0')
    expect(closed).not.toContain('line 20')
    expect(closed).toContain('Show more')
    expect(closed).toContain('aria-expanded="false"')
    const open = draw({ kind: 'text', text: long, expanded: true })
    expect(open).toContain('line 29')
    expect(open).toContain('Show less')
    expect(open).toContain('aria-expanded="true"')
  })
  test('a short file has no toggle', () => {
    expect(draw({ kind: 'text', text: 'two\nlines', expanded: false })).not.toContain('chat-textprev-toggle')
  })
  test('a file that was cut at the cap says so when expanded', () => {
    expect(draw({ kind: 'text', text: long, cut: true, expanded: true })).toContain('Only the first 64 KB is shown')
    expect(draw({ kind: 'text', text: long, cut: false, expanded: true })).not.toContain('Only the first')
  })
})

describe('anything unsafe in the file is inert text', () => {
  const evil = [
    '<script>alert(1)</script>',
    '',
    '<img src=x onerror="alert(2)">',
    '',
    '<a href="javascript:alert(3)">raw</a>',
    '',
    '[bad](javascript:alert(4))',
    '',
    '[data](data:text/html;base64,AAAA)',
    '',
    '<iframe src="https://evil.example"></iframe>',
  ].join('\n')
  test('in a .md file', () => {
    const h = draw({ kind: 'markdown', text: evil })
    expect(h).not.toMatch(/<script/i)
    expect(h).not.toMatch(/<img[^>]*onerror/i)
    expect(h).not.toMatch(/<iframe/i)
    expect(h).not.toMatch(/href="(?:javascript|data)/i)
    expect(h).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(h).toContain('&lt;img src=x onerror=&quot;alert(2)&quot;&gt;')
  })
  test('in a .txt and a .html file (shown as text, never run)', () => {
    for (const [name, kind] of [['a.txt', 'text'], ['a.html', 'code']] as const) {
      const h = draw({ name, kind, text: evil })
      expect(h).not.toMatch(/<script/i)
      expect(h).not.toMatch(/<img/i)
      expect(h).not.toMatch(/<iframe/i)
      expect(h).not.toMatch(/<a /i)
      expect(h).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    }
  })
})

describe('pictures in a previewed file', () => {
  test('another site\'s picture is not loaded: a placeholder with its host, loaded only on tap', () => {
    const h = draw({ kind: 'markdown', text: '![beacon](https://x.example/a?id=1)' })
    expect(h).not.toContain('<img')
    expect(h).toContain('Image from x.example')
    expect(h).toContain('tap to load')
  })
  test('http and javascript pictures are dropped; one of the chat\'s own attachments loads', () => {
    expect(draw({ kind: 'markdown', text: '![a](http://x.example/a)' })).not.toContain('<img')
    expect(draw({ kind: 'markdown', text: '![a](javascript:alert(1))' })).not.toContain('<img')
    const own = draw({ kind: 'markdown', text: '![a](/api/chat/helperbot/attachments/voice-1.png)' })
    expect(own).toContain('<img src="/api/chat/helperbot/attachments/voice-1.png"')
    expect(draw({ kind: 'markdown', text: '![a](/api/other/thing.png)' })).not.toContain('<img')
  })
  test('in a bot bubble an https picture loads lazily with no referrer, an http one is dropped', () => {
    const bubble = (text: string) => renderToStaticMarkup(createElement(Markdown as never, { text, compact: true }))
    const https = bubble('![a](https://x.example/a.png)')
    expect(https).toContain('<img')
    expect(https.toLowerCase()).toContain('referrerpolicy="no-referrer"')
    expect(https).toContain('loading="lazy"')
    expect(bubble('![a](http://x.example/a.png)')).not.toContain('<img')
  })
})

describe('tidy-ups (SYA-390)', () => {
  const bubble = (text: string, p: object = {}) => renderToStaticMarkup(createElement(Markdown as never, { text, compact: true, ...p }))
  test('own attachment addresses: plain names only, and only the chat\'s own bot when known', () => {
    for (const bad of ['/api/chat/helperbot/attachments/%2e%2e', '/api/chat/%2e%2e/attachments/a.png', '/api/chat/helperbot/attachments/..', '/api/chat/../attachments/a.png', '/api/chat/helperbot/attachments/a%2fb.png'])
      expect(draw({ kind: 'markdown', text: `![a](${bad})` })).not.toContain('<img')
    const mine = '![a](/api/chat/helperbot/attachments/a.png)'
    expect(bubble(mine, { ownBot: 'helperbot' })).toContain('<img src="/api/chat/helperbot/attachments/a.png"')
    expect(bubble(mine, { ownBot: 'otherbot' })).not.toContain('<img')
    expect(bubble(mine, { bot: 'otherbot' })).not.toContain('<img')
    expect(bubble(mine, { ownBot: '' })).not.toContain('<img')
  })
  test('the preview takes the bot from the file address, percent-decoded', () => {
    expect(botOfAttachmentUrl('/api/chat/helperbot%40demo-host/attachments/a.md')).toBe('helperbot@demo-host')
    expect(botOfAttachmentUrl('/api/chat/helperbot/attachments/a.md')).toBe('helperbot')
    expect(botOfAttachmentUrl('/elsewhere/a.md')).toBeUndefined()
    expect(bubble('![a](/api/chat/helperbot@demo-host/attachments/a.png)', { ownBot: botOfAttachmentUrl('/api/chat/helperbot%40demo-host/attachments/a.md') })).toContain('<img')
  })
  test('a remote picture inside a link is a plain span, not a button in the anchor', () => {
    const h = bubble('[![x](https://img.example/a.png)](https://site.example)', { remoteImages: 'tap' })
    expect(h).toContain('tap to load')
    expect(h).not.toContain('<button')
    expect(h).toContain('<a ')
  })
  test('the placeholder shows the punycode host, so a look-alike name is revealed', () => {
    const h = bubble('![x](https://exаmple.com/a.png)', { remoteImages: 'tap' })
    expect(h).toContain('Image from xn--')
    expect(h).not.toContain('exаmple')
  })
})

describe('plain text wraps, code does not', () => {
  test('a .txt block is the wrapping kind', () => {
    expect(draw({ name: 'a.txt', kind: 'text', text: 'words' })).toContain('chat-code-wrap')
    expect(draw({ name: 'a.ts', kind: 'code', text: 'const a = 1' })).not.toContain('chat-code-wrap')
  })
})

describe('fetchText', () => {
  /** A server that ignores Range and streams `total` bytes in 16 KB chunks; counts what was read. */
  function stream(total: number, fill = 0x61) {
    const state = { sent: 0, cancelled: false }
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (state.sent >= total) { c.close(); return }
        const n = Math.min(16384, total - state.sent)
        state.sent += n
        c.enqueue(new Uint8Array(n).fill(fill))
      },
      cancel() { state.cancelled = true },
    }, { highWaterMark: 0 })
    return { state, fetcher: (async () => new Response(body, { status: 200 })) as unknown as typeof fetch }
  }
  test('a 1 MB file from a server that ignores Range is read to at most 64 KB plus a chunk, and cut', async () => {
    const { state, fetcher } = stream(1024 * 1024)
    const r = await fetchText('/x', new AbortController().signal, fetcher)
    expect(r.cut).toBe(true)
    expect(r.text.length).toBe(64 * 1024)
    expect(state.sent).toBeLessThanOrEqual(64 * 1024 + 16384)
    expect(state.cancelled).toBe(true)
    expect(r.binary).toBe(false)
  })
  test('a small file is whole and not cut', async () => {
    const { fetcher } = stream(100)
    const r = await fetchText('/x', new AbortController().signal, fetcher)
    expect(r).toEqual({ text: 'a'.repeat(100), cut: false, binary: false })
  })
  test('a 206 that reports a bigger whole file is cut', async () => {
    const f = (async () => new Response('abc', { status: 206, headers: { 'content-range': 'bytes 0-2/900000' } })) as unknown as typeof fetch
    expect((await fetchText('/x', new AbortController().signal, f)).cut).toBe(true)
  })
  test('a file with NUL bytes is binary', async () => {
    const f = (async () => new Response(new Uint8Array([80, 75, 3, 4, 0, 0, 1]), { status: 200 })) as unknown as typeof fetch
    expect((await fetchText('/x', new AbortController().signal, f)).binary).toBe(true)
  })
})
