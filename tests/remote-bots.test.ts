// Remote bots (lib/channels/remote-bots, remote-fleet, remote-chat-proxy): `<bot>@<host>` addresses, the chat proxy to a
// peer's own /api/chat, the fleet merge, and the refusals around them. Every
// "remote host" here is a local stub server on a spare port — nothing leaves
// this machine.

import { afterEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findPeer, parseRemoteBot, RemoteAddressError, type RemotePeer } from '../src/lib/channels/remote-bots.ts'
import { createRemoteChatProxy, PROXY_LIMITS } from '../src/lib/channels/remote-chat-proxy.ts'
import { createRemoteFleet, mergeRemoteFleet } from '../src/lib/channels/remote-fleet.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { makeRemoteChatSocketData, remoteChatWebSocketHandler } from '../src/commands/chat-ws.ts'
import type { ChatMessage } from '../src/commands/chat.ts'
import { Changes } from './wait.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'
import { mkdtemp } from './tmp'

// ---------------------------------------------------------------- a stub peer

type Seen = { method: string; path: string; search: string; headers: Headers; body: string }
type Stub = { url: string; port: number; seen: Seen[]; stop: () => void }
const stubs: Stub[] = []
afterEach(() => { for (const s of stubs.splice(0)) s.stop() })

function msg(id: string, direction: 'in' | 'out', text: string): ChatMessage {
  return { id, direction, text, ts: '2026-01-01T00:00:00.000Z' }
}

/**
 * A fake seeyourai peer hosting `weatherbot`. `longPoll: false` behaves like
 * an OLDER build: it ignores ?after/&waitMs and answers at once.
 */
function startPeer(opts: {
  longPoll?: boolean
  thread?: () => ChatMessage[]
  status?: number
  handler?: (req: Request, url: URL) => Response | Promise<Response> | null
} = {}): Stub {
  const seen: Seen[] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      const body = req.method === 'GET' ? '' : await req.text()
      seen.push({ method: req.method, path: url.pathname, search: url.search, headers: req.headers, body })
      const custom = opts.handler?.(req, url)
      if (custom) return custom
      if (opts.status) return Response.json({ error: 'nope from the peer' }, { status: opts.status })
      const thread = opts.thread ?? (() => [msg('a1', 'in', 'hi'), msg('a2', 'out', 'hello')])
      if (url.pathname === '/api/fleet') {
        return Response.json({
          bots: [
            { bot: 'weatherbot', dir: '/home/someone/secret/path', running: true, channels: ['web'], channelStates: [{ name: 'web', health: 'connected', pid: 7 }], costToday: 1.5, costMonth: 9 },
            { bot: 'stalebot', running: false, channels: [] },
            { bot: 'relayed@elsewhere', running: true }, // a newer peer relaying ITS remotes — must be dropped
          ],
        })
      }
      if (url.pathname === '/api/chat/weatherbot/threads' && req.method === 'GET') {
        return Response.json({ bot: 'weatherbot', threads: [{ id: 'voice', title: 'voice', lastTs: null, count: 2 }] })
      }
      if (url.pathname === '/api/chat/weatherbot/threads' && req.method === 'POST') return Response.json({ id: 'voice', title: 'voice', lastTs: null, count: 0 })
      const t = /^\/api\/chat\/weatherbot\/threads\/([^/]+)$/.exec(url.pathname)
      if (t && req.method === 'GET') {
        const after = url.searchParams.get('after')
        const waitMs = Number(url.searchParams.get('waitMs')) || 0
        if (opts.longPoll && after && waitMs) {
          const until = Date.now() + waitMs
          while (Date.now() < until) {
            const ms = thread()
            const at = ms.findIndex(m => m.id === after)
            if (at >= 0 && ms.slice(at + 1).some(m => m.direction === 'out')) break
            await Bun.sleep(20)
          }
        }
        return Response.json({ bot: 'weatherbot', thread: decodeURIComponent(t[1]!), messages: thread() })
      }
      if (url.pathname === '/api/chat/weatherbot/threads/voice/send' && req.method === 'POST') return Response.json({ ok: true, id: 'n1', thread: 'voice' })
      if (url.pathname === '/api/chat/weatherbot/threads/voice/attach' && req.method === 'POST') return Response.json({ ok: true, id: 'n2', thread: 'voice', attachments: [] })
      if (url.pathname === '/api/chat/weatherbot/attachments/pic.png') {
        return new Response('PNGDATA', { headers: { 'content-type': 'text/html', 'content-length': '7', 'accept-ranges': 'bytes' } })
      }
      if (url.pathname === '/api/chat/weatherbot/attachments/big.bin') {
        return new Response('x'.repeat(100))
      }
      return Response.json({ error: `unknown bot` }, { status: 404 })
    },
  })
  const s: Stub = { url: `http://127.0.0.1:${server.port}`, port: server.port as number, seen, stop: () => server.stop(true) }
  stubs.push(s)
  return s
}

const peerFor = (s: Stub, name = 'otherhost'): RemotePeer => ({
  name, ip: '127.0.0.1', port: s.port, reachable: true, self: false, version: '0.1.0', bots: [{ name: 'weatherbot', status: 'RUNNING' }],
})
const ADDR = { bot: 'weatherbot', host: 'otherhost', address: 'weatherbot@otherhost' }
const proxyFor = (peers: RemotePeer[], extra: Partial<Parameters<typeof createRemoteChatProxy>[0]> = {}) =>
  createRemoteChatProxy({ resolvePeer: async h => findPeer(h, peers), ...extra })
const call = (p: ReturnType<typeof proxyFor>, path: string, init?: RequestInit, rest?: string) => {
  const url = new URL(`http://this-host${path}`)
  return p.handle(new Request(url.href, init), url, ADDR, rest ?? path.replace(/^\/api\/chat\/[^/]+\/?/, '').split('?')[0]!)
}

// ---------------------------------------------------------------- addresses

describe('parseRemoteBot', () => {
  test('a bare name is local', () => {
    expect(parseRemoteBot('weatherbot')).toBeNull()
  })
  test('bot@host parses, host lowercased', () => {
    expect(parseRemoteBot('weatherbot@OtherHost')).toEqual({ bot: 'weatherbot', host: 'otherhost', address: 'weatherbot@otherhost' })
  })
  test('refuses anything that is not <bot name>@<one DNS label>', () => {
    for (const bad of [
      'weatherbot@10.0.0.1', // an IP: never dialled from the request
      'weatherbot@host.example.com', // an FQDN
      'weatherbot@host:8080',
      'weatherbot@host/../x',
      'weatherbot@',
      '@host',
      'a@b@c',
      'weather bot@host',
      '../x@host',
      'weatherbot@-host',
      'weatherbot@http://evil',
    ]) {
      expect(() => parseRemoteBot(bad)).toThrow(RemoteAddressError)
    }
  })
})

describe('findPeer — only discovered, reachable, non-self peers', () => {
  const peers: RemotePeer[] = [
    { name: 'me', ip: '100.64.0.1', port: 4300, reachable: true, self: true },
    { name: 'otherhost', ip: '100.64.0.2', port: 4300, reachable: true, hostname: 'Other-Box' },
    { name: 'sleepy', ip: '100.64.0.3', port: 4300, reachable: false },
    { name: 'weird', ip: 'evil.example', port: 4300, reachable: true },
  ]
  test('by short name or hostname, case-insensitive', () => {
    expect(findPeer('otherhost', peers)?.ip).toBe('100.64.0.2')
    expect(findPeer('OTHERHOST', peers)?.ip).toBe('100.64.0.2')
    expect(findPeer('other-box', peers)?.ip).toBe('100.64.0.2')
  })
  test('never self, never an unreachable peer, never a non-IPv4 address, never by IP', () => {
    expect(findPeer('me', peers)).toBeNull()
    expect(findPeer('sleepy', peers)).toBeNull()
    expect(findPeer('weird', peers)).toBeNull()
    expect(findPeer('100.64.0.2', peers)).toBeNull()
    expect(findPeer('nobody', peers)).toBeNull()
  })
})

// ---------------------------------------------------------------- the proxy

needs('listen').describe('chat proxy', () => {
  test('thread list and read go through, relabelled with the address', async () => {
    const s = startPeer()
    const p = proxyFor([peerFor(s)])
    const list = await call(p, '/api/chat/weatherbot%40otherhost/threads')
    expect(list.status).toBe(200)
    const lj = (await list.json()) as { bot: string; host: string; threads: unknown[] }
    expect(lj.bot).toBe('weatherbot@otherhost')
    expect(lj.host).toBe('otherhost')
    expect(lj.threads.length).toBe(1)
    const read = (await (await call(p, '/api/chat/weatherbot%40otherhost/threads/voice')).json()) as { bot: string; messages: ChatMessage[] }
    expect(read.bot).toBe('weatherbot@otherhost')
    expect(read.messages.map(m => m.id)).toEqual(['a1', 'a2'])
    // It asked the peer for the BARE bot, on the peer's own chat API.
    expect(s.seen.map(x => x.path)).toEqual(['/api/chat/weatherbot/threads', '/api/chat/weatherbot/threads/voice'])
  })

  test('send forwards only { text } — never cookies or credentials', async () => {
    const s = startPeer()
    const p = proxyFor([peerFor(s)])
    const res = await call(p, '/api/chat/weatherbot%40otherhost/threads/voice/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'sya_session=SECRET', authorization: 'Bearer SECRET' },
      body: JSON.stringify({ text: 'what is the weather', extra: 'do not forward' }),
    })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { id: string; bot: string })).toMatchObject({ id: 'n1', bot: 'weatherbot@otherhost' })
    const sent = s.seen.find(x => x.path.endsWith('/send'))!
    expect(JSON.parse(sent.body)).toEqual({ text: 'what is the weather' })
    expect(sent.headers.get('cookie')).toBeNull()
    expect(sent.headers.get('authorization')).toBeNull()
  })

  test('send: empty text 400, oversized body 413 — neither reaches the peer', async () => {
    const s = startPeer()
    const p = proxyFor([peerFor(s)])
    expect((await call(p, '/api/chat/x/threads/voice/send', { method: 'POST', body: JSON.stringify({ text: '' }) }, 'threads/voice/send')).status).toBe(400)
    const big = JSON.stringify({ text: 'x'.repeat(PROXY_LIMITS.jsonBytes + 10) })
    expect((await call(p, '/api/chat/x/threads/voice/send', { method: 'POST', body: big }, 'threads/voice/send')).status).toBe(413)
    expect((await call(p, '/api/chat/x/threads/voice/send', { method: 'GET' }, 'threads/voice/send')).status).toBe(405)
    expect(s.seen.length).toBe(0)
  })

  test('attach forwards the multipart body as-is; a declared oversize is refused up front', async () => {
    const s = startPeer()
    const p = proxyFor([peerFor(s)])
    const form = new FormData()
    form.append('text', 'a photo')
    form.append('file', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'p.png')
    const req = new Request('http://this-host/x', { method: 'POST', body: form })
    const url = new URL('http://this-host/api/chat/weatherbot%40otherhost/threads/voice/attach')
    const res = await p.handle(new Request(url.href, { method: 'POST', headers: { 'content-type': req.headers.get('content-type')! }, body: await req.arrayBuffer() }), url, ADDR, 'threads/voice/attach')
    expect(res.status).toBe(200)
    const seen = s.seen.find(x => x.path.endsWith('/attach'))!
    expect(seen.headers.get('content-type')).toStartWith('multipart/form-data; boundary=')
    expect(seen.body).toContain('a photo')
    const tooBig = await p.handle(
      new Request(url.href, { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(PROXY_LIMITS.attachBytes + 1) }, body: 'x' }),
      url, ADDR, 'threads/voice/attach',
    )
    expect(tooBig.status).toBe(413)
    const notMultipart = await p.handle(new Request(url.href, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), url, ADDR, 'threads/voice/attach')
    expect(notMultipart.status).toBe(400)
  })

  test('attachments come back with THIS host\'s safety headers, never the peer\'s type', async () => {
    const s = startPeer()
    const p = proxyFor([peerFor(s)])
    const res = await call(p, '/api/chat/weatherbot%40otherhost/attachments/pic.png', { headers: { range: 'bytes=0-3', cookie: 'sya_session=SECRET' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/octet-stream') // the peer said text/html
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toStartWith('sandbox')
    expect(await res.text()).toBe('PNGDATA')
    const seen = s.seen.find(x => x.path.endsWith('/pic.png'))!
    expect(seen.headers.get('range')).toBe('bytes=0-3')
    expect(seen.headers.get('cookie')).toBeNull()
    expect((await call(proxyFor([peerFor(s)], { maxDownloadBytes: 50 }), '/api/chat/weatherbot%40otherhost/attachments/big.bin')).status).toBe(413)
    expect((await call(p, '/api/chat/weatherbot%40otherhost/attachments/..%2Fsecret', undefined, 'attachments/..%2Fsecret')).status).toBe(400)
  })

  test('SSRF: an unknown host, a bad thread id or an unknown route never reaches any peer', async () => {
    const s = startPeer()
    const p = proxyFor([peerFor(s)])
    const url = new URL('http://this-host/api/chat/weatherbot%40nobody/threads')
    const unknown = await p.handle(new Request(url.href), url, { bot: 'weatherbot', host: 'nobody', address: 'weatherbot@nobody' }, 'threads')
    expect(unknown.status).toBe(404)
    expect(((await unknown.json()) as { error: string }).error).toContain("no reachable seeyourai host named 'nobody'")
    for (const rest of ['threads/..', 'threads/a%2F..%2Fb', 'threads/a b', 'threads/voice/purge', 'config', 'threads/voice/send/x', '..%2F..%2Fapi%2Fbot%2Fx%2Fconfig']) {
      const r = await call(p, `/api/chat/weatherbot%40otherhost/${rest}`, undefined, rest)
      expect([400, 404]).toContain(r.status)
    }
    expect((await call(p, '/api/chat/weatherbot%40otherhost/threads/voice?after=../../x&waitMs=100')).status).toBe(400)
    expect(s.seen.length).toBe(0)
  })

  test('remote errors are mapped: 403 → 502 naming the perimeter, 404 kept, dead host 502, hung host 504', async () => {
    const forbid = startPeer({ status: 403 })
    const r403 = await call(proxyFor([peerFor(forbid)]), '/api/chat/weatherbot%40otherhost/threads')
    expect(r403.status).toBe(502)
    expect(((await r403.json()) as { error: string }).error).toContain('refused this computer (HTTP 403)')

    const missing = startPeer()
    const r404 = await call(proxyFor([peerFor(missing)]), '/api/chat/weatherbot%40otherhost/threads/voice/attach', { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x' }, body: '--x--' }, 'threads/voice/attach')
    expect(r404.status).toBe(200) // stub answers attach for voice
    const nobot = await createRemoteChatProxy({ resolvePeer: async () => peerFor(missing) }).handle(
      new Request('http://this-host/api/chat/ghost%40otherhost/threads'), new URL('http://this-host/api/chat/ghost%40otherhost/threads'),
      { bot: 'ghost', host: 'otherhost', address: 'ghost@otherhost' }, 'threads',
    )
    expect(nobot.status).toBe(404)
    expect(((await nobot.json()) as { error: string }).error).toContain('unknown bot')

    const dead = startPeer()
    const deadPeer = peerFor(dead)
    dead.stop()
    const r502 = await call(proxyFor([deadPeer]), '/api/chat/weatherbot%40otherhost/threads')
    expect(r502.status).toBe(502)

    const hung = startPeer({ handler: () => new Promise<Response>(() => {}) })
    const r504 = await call(proxyFor([peerFor(hung)], { timeoutMs: 150 }), '/api/chat/weatherbot%40otherhost/threads')
    expect(r504.status).toBe(504)
  })
})

needs('listen').describe('chat proxy — long-poll', () => {
  test('an OLDER peer that ignores waitMs: the proxy short-polls until the reply lands', async () => {
    let lines = [msg('q1', 'in', 'question')]
    setTimeout(() => { lines = [...lines, msg('r1', 'out', 'answer')] }, 250)
    const s = startPeer({ longPoll: false, thread: () => lines })
    const p = proxyFor([peerFor(s)], { pollMs: 40 })
    const t0 = Date.now()
    const res = await call(p, '/api/chat/weatherbot%40otherhost/threads/voice?after=q1&waitMs=5000')
    const body = (await res.json()) as { messages: ChatMessage[] }
    expect(body.messages.map(m => m.id)).toEqual(['q1', 'r1'])
    expect(Date.now() - t0).toBeLessThan(3000)
    // First call carried the parameters; the fallback polls were plain reads.
    expect(s.seen[0]!.search).toContain('after=q1')
    expect(s.seen.length).toBeGreaterThan(2)
    expect(s.seen.slice(1).every(x => x.search === '')).toBe(true)
  })

  test('an older peer with no reply: gives up at the deadline and returns the thread as it stands', async () => {
    const s = startPeer({ longPoll: false, thread: () => [msg('q1', 'in', 'question')] })
    const res = await call(proxyFor([peerFor(s)], { pollMs: 40 }), '/api/chat/weatherbot%40otherhost/threads/voice?after=q1&waitMs=300')
    expect(((await res.json()) as { messages: ChatMessage[] }).messages.map(m => m.id)).toEqual(['q1'])
  })

  test('a NEWER peer holds the request itself: one upstream call', async () => {
    let lines = [msg('q1', 'in', 'question')]
    setTimeout(() => { lines = [...lines, msg('r1', 'out', 'answer')] }, 200)
    const s = startPeer({ longPoll: true, thread: () => lines })
    const res = await call(proxyFor([peerFor(s)], { pollMs: 40 }), '/api/chat/weatherbot%40otherhost/threads/voice?after=q1&waitMs=5000')
    expect(((await res.json()) as { messages: ChatMessage[] }).messages.map(m => m.id)).toEqual(['q1', 'r1'])
    expect(s.seen.length).toBe(1)
  })
})

// ---------------------------------------------------------------- the fleet

describe('remote fleet', () => {
  needs('listen').test('a reachable peer\'s bots appear as bot@host, detail passed through, local paths and relayed remotes dropped', async () => {
    const s = startPeer()
    const rf = createRemoteFleet({ peers: async () => [peerFor(s)], log: () => {} })
    const r = await rf.get()
    expect(r.bots.map(b => b.bot)).toEqual(['weatherbot@otherhost', 'stalebot@otherhost'])
    const w = r.bots[0]!
    expect(w.running).toBe(true)
    expect(w.status).toBe('RUNNING')
    expect(w.remote).toMatchObject({ host: 'otherhost', bot: 'weatherbot', reachable: true, source: 'fleet' })
    expect(w.channels).toEqual(['web'])
    expect(w.channelStates).toEqual([{ name: 'web', health: 'connected', kind: undefined, detail: undefined }])
    expect(JSON.stringify(r)).not.toContain('/home/someone')
    expect(r.hosts).toEqual([expect.objectContaining({ host: 'otherhost', reachable: true, bots: 2 })])
    expect(s.seen[0]!.search).toBe('?local=1')
  })

  needs('listen').test('a newer peer\'s started version and kind come through, never a path; an older peer sends none', async () => {
    const s = startPeer({
      handler: (_r, u) => (u.pathname === '/api/fleet'
        ? Response.json({ bots: [
          { bot: 'weatherbot', running: true, startedVersion: '2026.12.20', startedKind: 'source', startedPath: '/srv/demo/checkout' },
          { bot: 'oldbot', running: true },
        ] })
        : null),
    })
    const r = await createRemoteFleet({ peers: async () => [peerFor(s)], log: () => {} }).get()
    expect(r.bots.map(b => [b.startedVersion, b.startedKind])).toEqual([['2026.12.20', 'source'], [undefined, undefined]])
    expect(JSON.stringify(r)).not.toContain('/srv/demo')
  })

  needs('listen').test('a newer peer\'s lastActivity comes through, checked; an older peer sends none and the bot has none', async () => {
    const sent = { source: 'telegram', direction: 'in', text: 'Are we out of milk?', ts: '2026-12-04T15:00:00.000Z', who: 'alex' } as const
    const s = startPeer({
      handler: (_r, u) => (u.pathname === '/api/fleet'
        ? Response.json({ bots: [
          { bot: 'weatherbot', running: true, lastActivity: sent },
          { bot: 'stalebot', running: false, lastActivity: { source: 'carrier-pigeon', text: 1 } }, // not the shape: dropped
          { bot: 'oldbot', running: true }, // an older peer: nothing
        ] })
        : null),
    })
    const r = await createRemoteFleet({ peers: async () => [peerFor(s)], log: () => {} }).get()
    expect(r.bots.map(b => b.lastActivity)).toEqual([sent, undefined, undefined])
  })

  needs('listen').test('cached: repeated polls inside the TTL ask the peer once', async () => {
    const s = startPeer()
    const rf = createRemoteFleet({ peers: async () => [peerFor(s)], ttlMs: 60_000, log: () => {} })
    await rf.get(); await rf.get(); await rf.get()
    expect(s.seen.filter(x => x.path === '/api/fleet').length).toBe(1)
  })

  needs('listen').test('a peer whose /api/fleet fails falls back to the discovery bot list, and says so', async () => {
    const s = startPeer({ handler: (_r, u) => (u.pathname === '/api/fleet' ? new Response('boom', { status: 500 }) : null) })
    const r = await createRemoteFleet({ peers: async () => [peerFor(s)], log: () => {} }).get()
    expect(r.bots.map(b => [b.bot, b.running, b.remote.source])).toEqual([['weatherbot@otherhost', true, 'identity']])
    expect(r.bots[0]!.channels).toBeUndefined() // no claim about channels we did not see
    expect(r.hosts[0]!.error).toContain('/api/fleet failed')
  })

  needs('listen').test('a peer that drops off: its bots stay listed OFFLINE, loudly, and the local list is untouched', async () => {
    const s = startPeer()
    let peers: RemotePeer[] = [peerFor(s)]
    let t = 1_000_000
    const logs: string[] = []
    const rf = createRemoteFleet({ peers: async () => peers, now: () => t, ttlMs: 10, log: l => logs.push(l) })
    await rf.get()
    peers = [] // discovery no longer sees it
    t += 60_000
    const r = await rf.get()
    expect(r.bots.map(b => [b.bot, b.running, b.status, b.remote.reachable])).toEqual([
      ['weatherbot@otherhost', false, 'unreachable', false],
      ['stalebot@otherhost', false, 'unreachable', false],
    ])
    expect(r.hosts).toEqual([expect.objectContaining({ host: 'otherhost', reachable: false, error: 'host not reachable on the tailnet' })])
    expect(logs.filter(l => l.includes('UNREACHABLE')).length).toBe(1)
    await rf.get() // logged once per transition, not per poll
    expect(logs.filter(l => l.includes('UNREACHABLE')).length).toBe(1)

    const local = { generatedAt: 'x', totals: { bots: 1, running: 1, costToday: 0, costMonth: 0 }, bots: [{ bot: 'localbot' }] }
    const merged = mergeRemoteFleet(local, r)
    expect(merged.bots.map(b => (b as { bot: string }).bot)).toEqual(['localbot', 'weatherbot@otherhost', 'stalebot@otherhost'])
    expect(merged.totals).toEqual(local.totals) // totals stay "this host"

    t += 31 * 60_000 // long gone: forgotten
    expect((await rf.get()).bots).toEqual([])
  })

  test('list() never waits on a peer\'s /api/fleet: discovery\'s names now, the detail on a later call', async () => {
    // The peer's /api/fleet answers only when the test says so: no timers anywhere.
    let answer: (r: Response) => void = () => {}
    const asked: string[] = []
    const fetch = (u: string) => {
      asked.push(new URL(u).pathname)
      return new Promise<Response>(r => { answer = r })
    }
    const peer: RemotePeer = { name: 'otherhost', ip: '127.0.0.1', port: 1, reachable: true, version: '0.1.0', bots: [{ name: 'weatherbot', status: 'RUNNING' }] }
    const rf = createRemoteFleet({ peers: async () => [peer], fetch, log: () => {} })

    const first = await rf.list() // resolves while the peer has not answered
    expect(first.bots.map(b => [b.bot, b.running, b.remote.source])).toEqual([['weatherbot@otherhost', true, 'identity']])
    expect(first.bots[0]!.channels).toBeUndefined() // nothing claimed that was not seen
    expect(first.hosts).toEqual([expect.objectContaining({ host: 'otherhost', reachable: true, bots: 1 })])
    expect(first.hosts[0]!.error).toBeUndefined() // not asked yet is not a failure
    expect(asked).toEqual(['/api/fleet']) // ...but it was asked, in the background

    await rf.list() // still not answered: one question in flight, not two
    expect(asked.length).toBe(1)

    // get() would have waited for this; list() finds it already cached.
    const got = rf.get()
    answer(Response.json({ bots: [{ bot: 'weatherbot', running: true, channels: ['web'] }] }))
    await got
    const later = await rf.list()
    expect(later.bots.map(b => [b.bot, b.remote.source, b.channels])).toEqual([['weatherbot@otherhost', 'fleet', ['web']]])
  })

  test('discovery itself throwing never throws out of the fleet', async () => {
    const r = await createRemoteFleet({ peers: async () => { throw new Error('no tailscale') }, log: () => {} }).get()
    expect(r).toEqual({ bots: [], hosts: [] })
  })
})

// ---------------------------------------------------------------- through webRoute

describe('dashboard routes for remote bots', () => {
  let home = ''
  afterEach(async () => { if (home) await rm(home, { recursive: true, force: true }) })
  const setup = async (peers: RemotePeer[], heard: { bot?: string | null; roster?: string[]; altModel?: boolean }[] = [], remoteFetch?: (u: string, i?: RequestInit) => Promise<Response>) => {
    home = await mkdtemp(join(tmpdir(), 'remote-bots-'))
    await mkdir(join(home, 'bots'), { recursive: true })
    const voice = {
      availability: () => ({ transcribe: { ok: true, missing: [] }, speak: { ok: false, voices: [] } }),
      pending: 0,
      transcribe: async (_a: Uint8Array, _c: string | null, o?: { bot?: string | null; roster?: string[]; altModel?: boolean }) => { heard.push(o ?? {}); return { text: 'hello', empty: false } },
      close: async () => {},
    } as unknown as VoiceService
    return webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, voice, remotePeers: async () => peers, ...(remoteFetch ? { remoteFetch } : {}) })
  }

  needs('listen').test('GET /api/chat/<bot>@<host>/threads is proxied; /api/fleet lists the remote bot; ?local=1 does not', async () => {
    const s = startPeer()
    const web = await setup([peerFor(s)])
    const list = (await web(new Request('http://h/api/chat/weatherbot%40otherhost/threads')))!
    expect(list.status).toBe(200)
    expect(((await list.json()) as { bot: string }).bot).toBe('weatherbot@otherhost')
    const fleet = (await (await web(new Request('http://h/api/fleet')))!.json()) as { bots: { bot: string; remote?: unknown }[]; remote: { hosts: unknown[] } }
    expect(fleet.bots.filter(b => b.remote).map(b => b.bot)).toEqual(['weatherbot@otherhost', 'stalebot@otherhost'])
    expect(fleet.remote.hosts.length).toBe(1)
    const localOnly = (await (await web(new Request('http://h/api/fleet?local=1')))!.json()) as { bots: { bot: string }[]; remote?: unknown }
    expect(localOnly.bots.some(b => b.bot.includes('@'))).toBe(false)
    expect(localOnly.remote).toBeUndefined()
  })

  test('a page request forwards the page cursor to the peer; a malformed one is a 400', async () => {
    const urls: string[] = []
    const fake = async (u: string) => { urls.push(u); return Response.json({ messages: [msg('a', 'in', 'q')], hasMore: true, cursor: 'next_9-Z' }) }
    const web = await setup([{ name: 'otherhost', ip: '127.0.0.1', port: 1, reachable: true, bots: [{ name: 'weatherbot', status: 'RUNNING' }] }], [], fake)
    const ok = (await web(new Request('http://h/api/chat/weatherbot%40otherhost/threads/main?before=m1&limit=20&cursor=abc_DEF-123')))!
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { cursor?: string }).cursor).toBe('next_9-Z') // the peer's cursor comes back for the next page
    const sent = new URL(urls[urls.length - 1]!)
    expect([sent.searchParams.get('cursor'), sent.searchParams.get('before'), sent.searchParams.get('limit')]).toEqual(['abc_DEF-123', 'm1', '20'])
    const bad = (await web(new Request('http://h/api/chat/weatherbot%40otherhost/threads/main?cursor=a%20b%22')))!
    expect(bad.status).toBe(400)
  })

  test('GET /api/bots answers while a peer\'s /api/fleet hangs: local bots in brief, the remote from discovery', async () => {
    const hang = () => new Promise<Response>(() => {}) // a peer that never answers
    const web = await setup([{ name: 'otherhost', ip: '127.0.0.1', port: 1, reachable: true, bots: [{ name: 'weatherbot', status: 'RUNNING' }] }], [], hang)
    const dir = join(home, 'brains', 'localbot')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'x' } } }))
    await writeFile(join(home, 'bots', 'localbot.env'), `BOT_DIR=${dir}\nBOT_EMOJI=🌱\nBOT_CMD='claude --dangerously-load-development-channels server:web'\n`)
    const r = (await web(new Request('http://h/api/bots')))!
    expect(r.status).toBe(200)
    const body = (await r.json()) as { bots: Record<string, unknown>[]; remote: { hosts: unknown[] } }
    expect(body.bots.map(b => [b.bot, b.running])).toEqual([['localbot', false], ['weatherbot@otherhost', true]])
    const local = body.bots[0]!
    expect(local).toMatchObject({ emoji: '🌱', webServer: true, channels: ['web'], delivery: { mode: 'channels' } })
    // Brief: nothing that needs the transcripts.
    for (const k of ['costToday', 'costMonth', 'lastActive', 'observedModel', 'activeAgents', 'uptimeSince']) expect(local).not.toHaveProperty(k)
    expect(body.remote.hosts.length).toBe(1)
    const localOnly = (await (await web(new Request('http://h/api/bots?local=1')))!.json()) as { bots: { bot: string }[]; remote?: unknown }
    expect(localOnly.bots.map(b => b.bot)).toEqual(['localbot'])
    expect(localOnly.remote).toBeUndefined()
  })

  test('a malformed address is a 400, never a local lookup', async () => {
    const web = await setup([])
    expect((await web(new Request('http://h/api/chat/weatherbot%4010.0.0.1/threads')))!.status).toBe(400)
  })

  test('voice for a remote bot: transcribed locally, hinted with its bare name, normal model', async () => {
    const heard: { bot?: string | null; roster?: string[]; altModel?: boolean }[] = []
    const web = await setup([], heard)
    const r = (await web(new Request('http://h/api/voice/transcribe?bot=weatherbot%40otherhost', { method: 'POST', body: new Uint8Array(100), headers: { 'content-type': 'audio/webm' } })))!
    expect(r.status).toBe(200)
    expect(heard[0]).toMatchObject({ bot: 'weatherbot', altModel: false })
    expect(heard[0]!.roster).toContain('weatherbot')
    // A local bot's name with a host on it is not that local bot: its SPEECH_MODEL does not apply.
    await writeFile(join(home, 'bots', 'localbot.env'), 'BOT_DIR=/x\nSPEECH_MODEL=alt\n')
    await web(new Request('http://h/api/voice/transcribe?bot=localbot%40otherhost', { method: 'POST', body: new Uint8Array(100) }))
    expect(heard[1]).toMatchObject({ bot: 'localbot', altModel: false })
  })
})

// ---------------------------------------------------------------- the socket

describe('remote chat socket', () => {
  type Fake = { data: ReturnType<typeof makeRemoteChatSocketData>; sent: string[]; closed: number | null; send: (s: string) => void; close: (c: number) => void }
  const fakeWs = (): Fake => {
    const f: Fake = {
      data: makeRemoteChatSocketData({ bot: 'weatherbot', host: 'otherhost' }, 'voice'),
      sent: [], closed: null,
      send: s => { f.sent.push(s) },
      close: c => { f.closed = c },
    }
    return f
  }

  test('pushes each line once, as the local socket does', async () => {
    let lines = [msg('a', 'in', 'q')]
    // Each read says it came; the reads come one after another, so read n+1 means read n was handled.
    const reads = new Changes()
    let n = 0
    const h = remoteChatWebSocketHandler(async () => { n++; reads.ping(); return lines }, { pollMs: 20 })
    const ws = fakeWs()
    h.open(ws as never)
    await reads.until(() => n >= 2, 'two reads')
    lines = [...lines, msg('b', 'out', 'answer')]
    await reads.until(() => n >= 4, 'two more reads')
    h.close(ws as never)
    expect(ws.sent.map(s => (JSON.parse(s) as { message: ChatMessage }).message.id)).toEqual(['a', 'b'])
  })

  // A peer thread of n messages m001.. (oldest first); a read answers like the peer: the newest `limit`.
  const bigThread = (n: number) => Array.from({ length: n }, (_, i) => msg(`m${String(i + 1).padStart(3, '0')}`, i % 2 ? 'out' : 'in', `t${i}`))
  const tailRead = (lines: () => ChatMessage[], calls: { limit?: number }[] = []) => async (_a: unknown, _t: string, o?: { limit?: number }) => {
    calls.push({ limit: o?.limit })
    const all = lines()
    return o?.limit ? all.slice(-o.limit) : all
  }
  const idsOf = (ws: Fake) => ws.sent.map(s => JSON.parse(s) as { type: string; id?: string; message?: ChatMessage }).filter(f => f.type === 'message').map(f => f.message!.id)

  test('on open a long remote thread sends only the newest look, newest last, and reads only the tail', async () => {
    const all = bigThread(250)
    const calls: { limit?: number }[] = []
    const reads = new Changes()
    const read = tailRead(() => all, calls)
    const h = remoteChatWebSocketHandler(async (a, t, o) => { const r = await read(a, t, o); reads.ping(); return r }, { pollMs: 10 })
    const ws = fakeWs()
    h.open(ws as never)
    await reads.until(() => calls.length >= 3, 'three reads')
    h.close(ws as never)
    const ids = idsOf(ws)
    expect(ids.length).toBe(100)
    expect(ids[0]).toBe('m151')
    expect(ids[99]).toBe('m250')
    expect(calls.every(c => c.limit !== undefined && c.limit <= 200)).toBe(true)
  })

  test('a new message arrives live after the look, and an old one deleted inside the window is dropped', async () => {
    let all = bigThread(250)
    const reads = new Changes()
    let n = 0
    const h = remoteChatWebSocketHandler(async (_a, _t, o) => { n++; reads.ping(); return o?.limit ? all.slice(-o.limit) : all }, { pollMs: 10 })
    const ws = fakeWs()
    h.open(ws as never)
    await reads.until(() => n >= 2, 'two reads')
    all = [...all.filter(m => m.id !== 'm200'), msg('m251', 'out', 'new')]
    const at = n
    await reads.until(() => n >= at + 3, 'more reads')
    h.close(ws as never)
    const frames = ws.sent.map(s => JSON.parse(s) as { type: string; id?: string; message?: ChatMessage })
    expect(frames.filter(f => f.type === 'message').map(f => f.message!.id).slice(-1)).toEqual(['m251'])
    expect(frames.filter(f => f.type === 'delete').map(f => f.id)).toEqual(['m200'])
    expect(idsOf(ws).filter(id => id === 'm251').length).toBe(1)
  })

  test('a message that only fell out of the tail is not deleted, even when lines share a timestamp', async () => {
    let all = bigThread(150).map(m => ({ ...m, ts: '2026-01-01T00:00:00.000Z' }))
    const reads = new Changes()
    let n = 0
    const h = remoteChatWebSocketHandler(async (_a, _t, o) => { n++; reads.ping(); return o?.limit ? all.slice(-o.limit) : all }, { pollMs: 10 })
    const ws = fakeWs()
    h.open(ws as never)
    await reads.until(() => n >= 2, 'two reads')
    all = [...all, { ...msg('m151', 'out', 'new'), ts: '2026-01-01T00:00:00.000Z' }]
    const at = n
    await reads.until(() => n >= at + 3, 'more reads')
    h.close(ws as never)
    const frames = ws.sent.map(s => JSON.parse(s) as { type: string; id?: string; message?: ChatMessage })
    expect(frames.filter(f => f.type === 'delete')).toEqual([])
    expect(idsOf(ws).slice(-1)).toEqual(['m151'])
  })

  test('reconnecting with after= sends only what came after it', async () => {
    const all = bigThread(250)
    const reads = new Changes()
    let n = 0
    const h = remoteChatWebSocketHandler(async (_a, _t, o) => { n++; reads.ping(); return o?.limit ? all.slice(-o.limit) : all }, { pollMs: 10 })
    const ws = fakeWs()
    ws.data.resumeAfter = 'm245'
    h.open(ws as never)
    await reads.until(() => n >= 2, 'two reads')
    h.close(ws as never)
    expect(idsOf(ws)).toEqual(['m246', 'm247', 'm248', 'm249', 'm250'])
  })

  test('a peer that stops answering closes the socket instead of looking live', async () => {
    let n = 0
    const h = remoteChatWebSocketHandler(async () => { n++; throw new Error('down') }, { pollMs: 10, maxFailures: 3 })
    const ws = fakeWs()
    const closed = new Changes()
    const close = ws.close
    ws.close = c => { close(c); closed.ping() }
    h.open(ws as never)
    await closed.until(() => ws.closed, 'the socket to be closed')
    expect([ws.closed, n]).toEqual([1011, 3])
  })
})
