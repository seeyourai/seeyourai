// GET /api/chat/<bot>/attachments/<id> — the route the chat view's inline
// pictures (both directions) load from. Served on the dashboard's own origin,
// so a stored file must never run as a page.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { attachmentsDir } from '../src/commands/chat.ts'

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
