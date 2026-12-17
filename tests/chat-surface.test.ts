// Which surface of the web channel a message came from: a closed set, stated by the page,
// stored on the message line, passed to the bot as one attribute, shown as a quiet chip.
// A hint, never an access decision.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseSurface, SURFACES } from '../src/lib/channels/surface.ts'
import { currentSurface, detectSurface } from '../src/ui/surface.ts'
import { appendMessage, readThread, threadPath } from '../src/commands/chat.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { findPeer, type RemotePeer } from '../src/lib/channels/remote-bots.ts'
import { createRemoteChatProxy } from '../src/lib/channels/remote-chat-proxy.ts'
import { channelEnvelope } from '../channels/web/inject.ts'
import { mkdtemp } from './tmp'

const CHAT_THREAD = '../src/ui/components/' + 'ChatThread.tsx'
const { SurfaceBadge } = (await import(CHAT_THREAD)) as { SurfaceBadge: (p: { surface?: unknown }) => unknown }

describe('detectSurface', () => {
  test('the app says so, whatever the screen', () => {
    expect(detectSurface({ inApp: true, coarsePointer: false, narrow: false })).toBe('android-app')
  })
  test('a finger on a narrow screen is a phone browser; anything else a computer', () => {
    expect(detectSurface({ inApp: false, coarsePointer: true, narrow: true })).toBe('phone-browser')
    expect(detectSurface({ inApp: false, coarsePointer: true, narrow: false })).toBe('computer')
    expect(detectSurface({ inApp: false, coarsePointer: false, narrow: true })).toBe('computer')
  })
  test('currentSurface reads the page, and is unknown where there is no page', () => {
    expect(currentSurface(undefined)).toBeUndefined()
    const w = (app: boolean, coarse: boolean, narrow: boolean) => ({
      ...(app ? { seeyourai: {} } : {}),
      matchMedia: (q: string) => ({ matches: q.includes('coarse') ? coarse : narrow }),
    }) as never
    expect(currentSurface(w(true, false, false))).toBe('android-app')
    expect(currentSurface(w(false, true, true))).toBe('phone-browser')
  })
})

describe('parseSurface', () => {
  test('the closed set passes; anything else is dropped', () => {
    for (const s of SURFACES) expect(parseSurface(s)).toBe(s)
    for (const bad of ['tablet', '', 'Android-App', 'computer"><x', 5, null, undefined, {}]) expect(parseSurface(bad)).toBeUndefined()
  })
})

let home = ''
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'chat-surface-'))
  const botDir = join(home, 'checkouts', 'helperbot')
  await mkdir(botDir, { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\n`)
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

const route = () => webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
const post = (body: unknown) => route()(new Request('http://h/api/chat/helperbot/threads/main/send', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}))

describe('send route and thread line', () => {
  test('a known surface is stored on the line and read back', async () => {
    expect((await post({ text: 'hi', surface: 'android-app' }))!.status).toBe(200)
    const [m] = await readThread(home, 'helperbot', 'main')
    expect(m!.surface).toBe('android-app')
    expect(JSON.parse((await readFile(threadPath(home, 'helperbot', 'main'), 'utf8')).trim()).surface).toBe('android-app')
  })
  test('a bad value is dropped silently and never stored raw', async () => {
    expect((await post({ text: 'hi', surface: 'my-fridge' }))!.status).toBe(200)
    const raw = await readFile(threadPath(home, 'helperbot', 'main'), 'utf8')
    expect(raw).not.toContain('my-fridge')
    expect(raw).not.toContain('surface')
  })
  test('no surface = no field', async () => {
    await post({ text: 'hi' })
    expect((await readThread(home, 'helperbot', 'main'))[0]).not.toHaveProperty('surface')
  })
  test('attach carries it too', async () => {
    const form = new FormData()
    form.append('file', new File(['x'], 'a.txt', { type: 'text/plain' }))
    form.append('surface', 'phone-browser')
    const res = await route()(new Request('http://h/api/chat/helperbot/threads/main/attach', { method: 'POST', body: form }))
    expect(res!.status).toBe(200)
    expect((await readThread(home, 'helperbot', 'main'))[0]!.surface).toBe('phone-browser')
  })
  test('appendMessage validates on its own', async () => {
    const rec = await appendMessage(home, 'helperbot', 'main', 'in', 'x', undefined, 'bogus' as never)
    expect(rec).not.toHaveProperty('surface')
  })
})

describe('what the bot gets', () => {
  test('the envelope carries surface="…" when the meta has it, and omits it otherwise', () => {
    expect(channelEnvelope('hi', { id: 'a1', ts: 't', thread: 'main', surface: 'android-app' })).toContain(' surface="android-app"')
    expect(channelEnvelope('hi', { id: 'a1', ts: 't', thread: 'main' })).not.toContain('surface')
  })
  test('the web channel puts it in the notification meta from the stored line, and not for an unknown value', async () => {
    const src = (await readFile(join(import.meta.dir, '../channels/web/server.ts'), 'utf8')) + (await readFile(join(import.meta.dir, '../channels/web/inbound.ts'), 'utf8'))
    expect(src).toContain('...(surface ? { surface } : {})')
    expect(src).toContain('parseSurface(rec.surface)')
  })
})

describe('the chat chip', () => {
  const html = (surface?: unknown) => renderToStaticMarkup(createElement(SurfaceBadge as never, { surface }))
  test('a quiet badge on a known surface', () => {
    expect(html('android-app')).toContain('phone app')
    expect(html('android-app')).toContain('data-slot="badge"')
    expect(html('computer')).toContain('computer')
  })
  test('nothing for unknown or bad', () => {
    expect(html(undefined)).toBe('')
    expect(html('x')).toBe('')
  })
})

needs('listen').describe('another host\'s chat (proxy)', () => {
  test('carries a known surface, drops a bad one', async () => {
    const seen: string[] = []
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) { seen.push(await req.text()); return Response.json({ ok: true, id: 'a1', thread: 'main' }) } })
    try {
      const peer: RemotePeer = { name: 'demo-host', ip: '127.0.0.1', port: server.port as number, reachable: true, bots: [{ name: 'helperbot', status: 'RUNNING' }] }
      const proxy = createRemoteChatProxy({ resolvePeer: async h => findPeer(h, [peer]) })
      const ADDR = { bot: 'helperbot', host: 'demo-host', address: 'helperbot@demo-host' }
      const send = (body: unknown) => {
        const url = new URL('http://this-host/api/chat/helperbot%40demo-host/threads/main/send')
        return proxy.handle(new Request(url.href, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), url, ADDR, 'threads/main/send')
      }
      expect((await send({ text: 'hi', surface: 'android-app' })).status).toBe(200)
      expect((await send({ text: 'hi', surface: 'nope' })).status).toBe(200)
      expect(JSON.parse(seen[0]!)).toEqual({ text: 'hi', surface: 'android-app' })
      expect(JSON.parse(seen[1]!)).toEqual({ text: 'hi' })
    } finally { server.stop(true) }
  })
})
