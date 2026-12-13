import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ComponentType, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { attachmentsDir } from '../src/commands/chat.ts'
import { withFrameGuard } from '../src/commands/frame-guard.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { authDir, loadAuth, saveAuth } from '../src/lib/access/auth-store.ts'
import { createGate } from '../src/lib/access/gate.ts'
import { HOST_CALL } from '../src/lib/access/host-credential.ts'
import { splitMarkers, type Attachment } from '../src/lib/channels/chat-markers.ts'
import { createRemoteChatProxy } from '../src/lib/channels/remote-chat-proxy.ts'
import { mkdtemp } from './tmp'

const BASE = 'http://demo-host/api/chat/helperbot/attachments'
const PAGE = '<!doctype html><title>Garden notes</title><h1>Garden notes</h1>'
const CSP = "sandbox allow-scripts; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'self'"
const FRAME = { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' }
const REFUSED = [
  ['a top-level navigation', { ...FRAME, 'sec-fetch-dest': 'document' }],
  ['a cross-origin iframe', { ...FRAME, 'sec-fetch-site': 'same-site' }],
  ['missing destination', { 'sec-fetch-site': 'same-origin' }],
  ['missing site', { 'sec-fetch-dest': 'iframe' }],
  ['missing both headers', {}],
] as const

const REMOTE_URL = new URL('http://demo-host/api/chat/helperbot%40demo-peer/attachments/garden.html?view=page')
const ADDRESS = { bot: 'helperbot', host: 'demo-peer', address: 'helperbot@demo-peer' }
const PEER = {
  name: 'demo-peer', ip: '100.64.0.2', port: 1234, reachable: true, self: false, version: '0.1.0', bots: [],
}

describe('HTML attachment route', () => {
  let home: string
  let dir: string
  const web = () => webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
  const get = async (id: string, headers: RequestInit['headers'] = FRAME) =>
    (await web()(new Request(`${BASE}/${id}?view=page`, { headers })))!

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'html-attachment-'))
    const bot = join(home, 'checkouts', 'helperbot')
    dir = attachmentsDir(home, 'helperbot')
    await mkdir(bot, { recursive: true })
    await mkdir(dir, { recursive: true })
    await mkdir(join(home, 'bots'))
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${bot}\n`)
  })
  afterEach(async () => { await rm(home, { recursive: true, force: true }) })

  test.each(['voice-demo.html', 'voice-demo.HTM'])('the page URL serves %s with an opaque sandbox in a same-origin iframe', async id => {
    await writeFile(join(dir, id), PAGE)
    const res = withFrameGuard(await get(id))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(res.headers.get('content-security-policy')).toBe(CSP)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.text()).toBe(PAGE)
  })

  test.each(REFUSED)('the page URL refuses %s', async (_name, headers) => {
    await writeFile(join(dir, 'garden.html'), PAGE)
    expect((await get('garden.html', headers)).status).toBe(400)
  })

  test('the host marker alone does not bypass the viewer check', async () => {
    await writeFile(join(dir, 'garden.html'), PAGE)
    expect((await get('garden.html', { ...HOST_CALL, host: PEER.ip })).status).toBe(400)
  })

  test.each([true, false])('the proxy reaches the peer without Fetch Metadata (sign-in required: %s)', async enforce => {
    await writeFile(join(dir, 'garden.html'), PAGE)
    const auth = authDir(home)
    await saveAuth(auth, { ...await loadAuth(auth), enforce })
    const caller = '100.64.0.3'
    const gate = createGate({
      authDirPath: auth, peerAccess: {}, loginOnly: { cidrs: [] },
      verifyHost: async ip => ip === caller ? { kind: 'listed', name: 'demo-host', aliases: [], chat: true } : { kind: 'unknown' },
      tokenOf: () => undefined, logRefusal: () => {},
    })
    const route = web()
    const proxy = createRemoteChatProxy({
      resolvePeer: async () => PEER,
      fetch: async (input, init) => {
        const url = new URL(String(input))
        const req = new Request(url.href, init)
        req.headers.set('host', url.host)
        expect(url.pathname).toBe('/api/chat/helperbot/attachments/garden.html')
        expect(url.search).toBe('?view=page')
        expect(req.headers.has('sec-fetch-dest')).toBe(false)
        expect(req.headers.has('sec-fetch-site')).toBe(false)
        expect(req.headers.has('range')).toBe(false)
        const access = await gate(req, url, caller)
        if ('response' in access) return access.response
        expect(access.via).toBe(enforce ? 'host' : 'perimeter')
        return (await route(req, { peerIp: caller, ...access }))!
      },
    })
    const res = await proxy.handle(new Request(REMOTE_URL.href, { headers: { ...FRAME, range: 'bytes=0-20' } }), REMOTE_URL, ADDRESS, 'attachments/garden.html')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-security-policy')).toBe(CSP)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await res.text()).toBe(PAGE)
  })

  test('refuses traversal, symlinks outside the attachment folder and other file types', async () => {
    const outside = join(dir, '..', 'outside.html')
    await writeFile(outside, PAGE)
    await symlink(outside, join(dir, 'linked.html'))
    await writeFile(join(dir, 'garden.txt'), PAGE)
    expect((await get('..%2Foutside.html')).status).toBe(400)
    expect((await get('linked.html')).status).toBe(404)
    expect((await get('garden.txt')).status).toBe(400)
    expect((await get('missing.html')).status).toBe(404)
    const moved = join(home, 'moved')
    await rename(dir, moved)
    await writeFile(join(moved, 'garden.html'), PAGE)
    await symlink(moved, dir)
    expect((await get('garden.html')).status).toBe(404)
  })
})

// Load the UI at runtime, outside this test program's DOM-free TypeScript config.
const MEDIA_PARTS = '../src/ui/components/' + 'chat-media-parts.tsx'
const CHAT_THREAD = '../src/ui/components/' + 'ChatThread.tsx'
const { ChatThread } = (await import(CHAT_THREAD)) as { ChatThread: ComponentType<Record<string, unknown>> }
const { HtmlAttachmentFrame } = (await import(MEDIA_PARTS)) as {
  HtmlAttachmentFrame: (props: { part: Attachment<'file'> }) => ReactElement<{ onLoad?: () => void }>
}
const fileMarker = (name: string) =>
  `[attached file: /demo/channels/helperbot/web/attachments/${name} | Garden notes.${name.split('.').pop()} | 2048 bytes]`
const drawMessage = (name: string, direction: 'in' | 'out') => renderToStaticMarkup(createElement(ChatThread, {
  bot: 'helperbot', thread: 'main', botLabel: 'Garden helper',
  lines: [{ direction, id: 'demo-message', ts: '2026-01-02T12:00:00Z', text: fileMarker(name) }],
}))
const drawFrame = (loads: number) => {
  const [part] = splitMarkers('helperbot', fileMarker('garden.html'))
  if (part?.kind !== 'file') throw new Error('expected a file attachment')
  // Drive the iframe's React handler while rendering, then inspect the rerender.
  const Probe = () => {
    const frame = HtmlAttachmentFrame({ part })
    if (frame.type === 'iframe') {
      while (loads > 0) {
        loads--
        frame.props.onLoad!()
      }
    }
    return frame
  }
  return renderToStaticMarkup(createElement(Probe))
}

test.each(['garden.html', 'garden.htm'])('agent-sent %s shows a card before opening the viewer or source', name => {
  const html = drawMessage(name, 'out')
  expect(html).toContain('Garden notes.' + name.split('.').pop())
  expect(html).toContain('2.0 KB')
  expect(html).toContain('Open page')
  expect(html).toContain('View source')
  expect(html).not.toContain('<iframe')
  expect(html).not.toContain('chat-textprev')
})

test.each(['garden.html', 'garden.htm'])('an owner upload of %s uses the text preview and download chip', name => {
  const html = drawMessage(name, 'in')
  expect(html).toContain('class="chat-textfile"')
  expect(html).toContain(`class="chat-fileb" href="/api/chat/helperbot/attachments/${name}?name=Garden%20notes.${name.split('.').pop()}"`)
  expect(html).not.toContain('Open page')
  expect(html).not.toContain('View source')
})

test('the viewer frame points at the dedicated URL with exactly one sandbox permission', () => {
  const html = drawFrame(1)
  expect(html).toStartWith('<iframe ')
  expect(html).toContain('src="/api/chat/helperbot/attachments/garden.html?view=page"')
  expect(html.match(/\bsandbox="([^"]*)"/g)).toEqual(['sandbox="allow-scripts"'])
})

test('the second iframe load removes the frame and leaves a source option', () => {
  const html = drawFrame(2)
  expect(html).not.toContain('<iframe')
  expect(html).toContain('This page tried to leave, so it was closed.')
  expect(html).toContain('>View source</button>')
})

test.each(REFUSED)('the remote proxy refuses %s before resolving the peer', async (_name, headers) => {
  const proxy = createRemoteChatProxy({ resolvePeer: async () => { throw new Error('unexpected peer lookup') } })
  const res = await proxy.handle(new Request(REMOTE_URL.href, { headers }), REMOTE_URL, ADDRESS, 'attachments/garden.html')
  expect(res.status).toBe(400)
})

test('the remote proxy refuses a peer response without the viewer sandbox', async () => {
  const proxy = createRemoteChatProxy({
    resolvePeer: async () => PEER,
    fetch: async () => new Response(PAGE, { headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "sandbox; default-src 'none'",
    } }),
  })
  const res = await proxy.handle(new Request(REMOTE_URL.href, { headers: FRAME }), REMOTE_URL, ADDRESS, 'attachments/garden.html')
  expect(res.status).toBe(502)
})
