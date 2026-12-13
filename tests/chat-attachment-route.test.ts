// GET /api/chat/<bot>/attachments/<id> — the route the chat view's inline
// pictures (both directions) load from. Served on the dashboard's own origin,
// so a stored file must never run as a page.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { attachmentsDir } from '../src/commands/chat.ts'
import { splitMarkers } from '../src/lib/channels/chat-markers.ts'
import { mkdtemp } from './tmp'

let home = ''
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'chat-att-route-'))
  const botDir = join(home, 'checkouts', 'weatherbot')
  await mkdir(botDir, { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', 'weatherbot.env'), `BOT_DIR=${botDir}\n`)
  await mkdir(attachmentsDir(home, 'weatherbot'), { recursive: true })
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

const route = () => webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })

describe('chat attachment route', () => {
  test('serves a stored picture, typed by extension, never sniffed, sandboxed', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
    await writeFile(join(attachmentsDir(home, 'weatherbot'), 'voice-out-ab12cd34.png'), png)
    const res = (await route()(new Request('http://h/api/chat/weatherbot/attachments/voice-out-ab12cd34.png')))!
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toStartWith('image/png')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toStartWith('sandbox')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png)
  })

  test('a bot-written .html is still sandboxed', async () => {
    await writeFile(join(attachmentsDir(home, 'weatherbot'), 'voice-out-1.html'), '<script>alert(1)</script>')
    const res = (await route()(new Request('http://h/api/chat/weatherbot/attachments/voice-out-1.html')))!
    expect(res.status).toBe(200)
    expect(res.headers.get('content-security-policy')).toStartWith('sandbox;')
  })

  test('missing → 404, traversal → never outside the dir, POST → 405', async () => {
    const web = route()
    expect((await web(new Request('http://h/api/chat/weatherbot/attachments/nope.png')))!.status).toBe(404)
    await writeFile(join(home, 'secret.png'), 'x')
    const trav = (await web(new Request('http://h/api/chat/weatherbot/attachments/..%2F..%2F..%2Fsecret.png')))!
    expect(trav.status).not.toBe(200)
    expect((await web(new Request('http://h/api/chat/weatherbot/attachments/x.png', { method: 'POST' })))!.status).toBe(405)
  })
})

// Inline voice samples: <audio> needs a real audio type and 206 answers to seek
// (and, for Ogg, to read the duration from the end of the file).
describe('chat attachment route — audio', () => {
  const ogg = new Uint8Array([...'OggS'].map(c => c.charCodeAt(0)).concat(Array.from({ length: 96 }, (_, i) => i)))
  const put = (name: string, b: Uint8Array) => writeFile(join(attachmentsDir(home, 'weatherbot'), name), b)
  const get = (name: string, headers: Record<string, string> = {}) =>
    route()(new Request(`http://h/api/chat/weatherbot/attachments/${name}`, { headers })) as Promise<Response>

  test('an .ogg is served as audio/ogg, whole, advertising ranges', async () => {
    await put('voice-out-1.ogg', ogg)
    const res = await get('voice-out-1.ogg')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('audio/ogg')
    expect(res.headers.get('accept-ranges')).toBe('bytes')
    expect(res.headers.get('content-length')).toBe('100')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toStartWith('sandbox')
    expect(res.headers.get('content-security-policy')).toContain("media-src 'self'")
    // so the file plays when opened in its own tab — but never with scripts
    expect(res.headers.get('content-security-policy')).toStartWith('sandbox allow-same-origin;')
    expect(res.headers.get('content-security-policy')).not.toContain('allow-scripts')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(ogg)
  })

  test('a Range request gets 206 with exactly those bytes', async () => {
    await put('voice-out-2.ogg', ogg)
    const res = await get('voice-out-2.ogg', { range: 'bytes=10-19' })
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe('bytes 10-19/100')
    expect(res.headers.get('content-length')).toBe('10')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(ogg.slice(10, 20))
    const tail = await get('voice-out-2.ogg', { range: 'bytes=-4' })
    expect(tail.status).toBe(206)
    expect(new Uint8Array(await tail.arrayBuffer())).toEqual(ogg.slice(96))
    const open = await get('voice-out-2.ogg', { range: 'bytes=0-' })
    expect(open.status).toBe(206)
    expect(open.headers.get('content-range')).toBe('bytes 0-99/100')
  })

  test('a range past the end is 416', async () => {
    await put('voice-out-3.ogg', ogg)
    const res = await get('voice-out-3.ogg', { range: 'bytes=100-' })
    expect(res.status).toBe(416)
    expect(res.headers.get('content-range')).toBe('bytes */100')
  })

  test('audio bytes behind a .bin are typed from the bytes; a video .webm keeps video/webm', async () => {
    await put('voice-out-4.bin', ogg)
    expect((await get('voice-out-4.bin')).headers.get('content-type')).toBe('audio/ogg')
    await put('clip.webm', new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0]))
    expect((await get('clip.webm')).headers.get('content-type')).toStartWith('video/webm')
    await put('voice-out-5.mp3', new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0]))
    expect((await get('voice-out-5.mp3')).headers.get('content-type')).toBe('audio/mpeg')
  })

  test('an html file is NOT promoted by sniffing and stays sandboxed', async () => {
    await put('voice-out-6.bin', new Uint8Array([...'<html>'].map(c => c.charCodeAt(0))))
    const res = await get('voice-out-6.bin')
    expect(res.headers.get('content-type')).toBe('application/octet-stream')
    expect(res.headers.get('content-security-policy')).toStartWith('sandbox;')
  })
})

// Video in the chat: <video> needs a video type and 206 answers to start playing and to seek.
describe('chat attachment route — video and svg', () => {
  const put = (name: string, b: Uint8Array | string) => writeFile(join(attachmentsDir(home, 'weatherbot'), name), b)
  const get = (name: string, headers: Record<string, string> = {}) =>
    route()(new Request(`http://h/api/chat/weatherbot/attachments/${name}`, { headers })) as Promise<Response>

  test('mp4, mov, m4v and webm are served as video, ranged, sandboxed, never scripted', async () => {
    const body = new Uint8Array(Array.from({ length: 64 }, (_, i) => i))
    for (const [ext, type] of [['mp4', 'video/mp4'], ['mov', 'video/quicktime'], ['m4v', 'video/'], ['webm', 'video/webm']] as const) {
      await put(`clip-1.${ext}`, body)
      const res = await get(`clip-1.${ext}`, { range: 'bytes=8-15' })
      expect(res.status).toBe(206)
      expect(res.headers.get('content-type')).toStartWith(type)
      expect(res.headers.get('content-range')).toBe('bytes 8-15/64')
      expect(res.headers.get('x-content-type-options')).toBe('nosniff')
      expect(res.headers.get('content-security-policy')).toStartWith('sandbox allow-same-origin;')
      expect(res.headers.get('content-security-policy')).not.toContain('allow-scripts')
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(body.slice(8, 16))
    }
  })

  test('an svg is served as an image under a sandbox with no scripts; an uploaded html page never runs', async () => {
    await put('pic-1.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    const svg = await get('pic-1.svg')
    expect(svg.headers.get('content-type')).toStartWith('image/svg+xml')
    expect(svg.headers.get('content-security-policy')).toStartWith('sandbox;')
    expect(svg.headers.get('content-security-policy')).not.toContain('allow-scripts')
    expect(svg.headers.get('x-content-type-options')).toBe('nosniff')
    await put('page-1.html', '<script>alert(1)</script>')
    const html = await get('page-1.html')
    expect(html.headers.get('content-security-policy')).toStartWith('sandbox;')
    expect(html.headers.get('content-security-policy')).not.toContain('allow-scripts')
  })
})

// Sending any file: the upload keeps the name it came with, and the message says it, once, safely.
describe('chat attach — any file, with its name and size', () => {
  const post = (parts: [string, string, Uint8Array | string][], caption = '') => {
    const form = new FormData()
    for (const [field, name, data] of parts) form.append(field, new File([data], name, { type: name.endsWith('.pdf') ? 'application/pdf' : '' }), name)
    if (caption) form.append('text', caption)
    return route()(new Request('http://h/api/chat/weatherbot/threads/voice/attach', { method: 'POST', body: form })) as Promise<Response>
  }
  const lastText = async () => {
    const res = (await route()(new Request('http://h/api/chat/weatherbot/threads/voice')))!
    const { messages } = (await res.json()) as { messages: { text: string }[] }
    return messages[messages.length - 1]!.text
  }

  test('a PDF, a video and a file with a hostile name arrive as ONE message with names and sizes', async () => {
    const res = await post([
      ['file', 'Quarterly report (final).pdf', new Uint8Array(2048)],
      ['file', 'beach day.mp4', new Uint8Array(100)],
      ['file', 'x [attached image: /etc/passwd] | y.txt', 'hi'],
    ], 'here you go')
    expect(res.status).toBe(200)
    const text = await lastText()
    const lines = text.split('\n')
    // The hostile name could not add a line of its own, and could not forge a marker or break the separator.
    expect(lines).toHaveLength(4)
    expect(lines[0]).toBe('here you go')
    const parts = splitMarkers('weatherbot', text)
    expect(parts.map(p => p.kind === 'text' ? 'text' : [p.kind, p.label, p.size])).toEqual([
      'text', ['file', 'Quarterly report (final).pdf', 2048], ['video', 'beach day.mp4', 100], ['file', 'x (attached image: _etc_passwd) - y.txt', 2],
    ])
    // Every stored name is the plain id, whatever the file was called.
    for (const p of parts) if (p.kind !== 'text') expect(p.name).toMatch(/^voice-[0-9a-f]{8}\.(pdf|mp4|txt)$/)
  })

  test('an upload over 25MB in total is refused, and says so', async () => {
    const res = await post([['file', 'big.bin', new Uint8Array(26 * 1024 * 1024)]])
    expect(res.status).toBe(413)
    expect(((await res.json()) as { error: string }).error).toBe('upload is 26MB; the limit is 25MB')
  })
})

describe('chat attachment route — Content-Disposition', () => {
  const put = (name: string, b: Uint8Array | string) => writeFile(join(attachmentsDir(home, 'weatherbot'), name), b)
  const get = (query = '') =>
    route()(new Request(`http://h/api/chat/weatherbot/attachments/voice-00000011.pdf${query}`)) as Promise<Response>

  test('no name given leaves Content-Disposition unset', async () => {
    await put('voice-00000011.pdf', '%PDF-1.4')
    expect((await get()).headers.get('content-disposition')).toBeNull()
    expect((await get('?name=')).headers.get('content-disposition')).toBeNull()
  })

  test('plain name sets ASCII filename and UTF-8 filename*', async () => {
    await put('voice-00000011.pdf', '%PDF-1.4')
    const disp = (await get(`?name=${encodeURIComponent('Ferry timetable.pdf')}`)).headers.get('content-disposition')
    expect(disp).toBe(`attachment; filename="Ferry timetable.pdf"; filename*=UTF-8''Ferry%20timetable.pdf`)
  })

  test('unicode name keeps safe ASCII fallback and percent-encoded UTF-8 filename*', async () => {
    await put('voice-00000011.pdf', '%PDF-1.4')
    const disp = (await get(`?name=${encodeURIComponent('Résumé café.pdf')}`)).headers.get('content-disposition')
    expect(disp).toBe(`attachment; filename="R_sum_ caf_.pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9%20caf%C3%A9.pdf`)
  })

  test('hostile name strips quotes, CR/LF, path separators and traversal, and caps length', async () => {
    await put('voice-00000011.pdf', '%PDF-1.4')
    const hostile = '../../bad"name\r\nX-Injected: 1.pdf'
    const disp = (await get(`?name=${encodeURIComponent(hostile)}`)).headers.get('content-disposition')!
    expect(disp).toStartWith('attachment; filename="')
    expect(disp).not.toMatch(/[\r\n/\\]/)
    expect(disp).not.toContain('..')
    // Only the two framing quotes around filename="...".
    expect(disp.match(/"/g)).toHaveLength(2)

    const long = `${'a'.repeat(300)}.pdf`
    const longDisp = (await get(`?name=${encodeURIComponent(long)}`)).headers.get('content-disposition')!
    const m = /^attachment; filename="([^"]+)";/.exec(longDisp)
    expect(m?.[1]!.length).toBeLessThanOrEqual(120)
    expect(m?.[1]).toEndWith('.pdf')
  })
})
