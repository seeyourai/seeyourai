// The Chat tab's other channels for a bot on another host: GET /api/bot/<bot>@<host>/activity
// (remote-chat-proxy.ts activity()), forwarded to that host's own /api/bot/<bot>/activity, and
// that route letting in a host listed with --chat. The "peer" is an injected fetch: nothing
// leaves this process, and a timeout is a thrown TimeoutError, not a wait.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findPeer, type Fetch, type RemotePeer } from '../src/lib/channels/remote-bots.ts'
import { createRemoteChatProxy, PROXY_LIMITS, remoteActivityItems } from '../src/lib/channels/remote-chat-proxy.ts'
import { hostRoute } from '../src/lib/access/host-credential.ts'
import { authDir, loadAuth, saveAuth } from '../src/lib/access/auth-store.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { channelsView } from '../src/ui/chat-timeline.ts'
import { mkdtemp } from './tmp'

type Seen = { url: string; method: string; headers: Headers }

const PEER: RemotePeer = { name: 'demo-host', ip: '127.0.0.1', port: 4300, reachable: true, self: false }
const ADDR = { bot: 'helperbot', host: 'demo-host', address: 'helperbot@demo-host' }
const ITEMS = [
  { key: 't1', ts: '2026-01-02T10:00:00.000Z', source: 'telegram', direction: 'in', from: 'Alex', text: 'hello there', operator: true, chat: '12345' },
  { key: 'm1', ts: '2026-01-02T10:01:00.000Z', source: 'mail', direction: 'out', to: 'otherbot', subject: 'status', text: 'all fine', files: ['report.txt'] },
  { key: 's1', ts: '2026-01-02T10:02:00.000Z', source: 'schedule', direction: 'in', from: 'plant-check', text: 'tick' },
]

/** A peer that answers with `answer` and records what it was asked. */
function peer(answer: (url: URL) => Response | Promise<Response>): { fetch: Fetch; seen: Seen[] } {
  const seen: Seen[] = []
  return {
    seen,
    fetch: async (u, init) => {
      seen.push({ url: u, method: init?.method ?? 'GET', headers: new Headers(init?.headers) })
      return answer(new URL(u))
    },
  }
}
const ok = () => peer(() => Response.json({ bot: 'helperbot', items: ITEMS }))

const proxyWith = (fetch: Fetch, peers: RemotePeer[] = [PEER]) => createRemoteChatProxy({ resolvePeer: async h => findPeer(h, peers), fetch })
const ask = (p: ReturnType<typeof proxyWith>, qs = '', init?: RequestInit, addr = ADDR) => {
  const url = new URL(`http://this-host/api/bot/${encodeURIComponent(addr.address)}/activity${qs}`)
  return p.activity(new Request(url.href, init), url, addr)
}

describe('remote activity proxy', () => {
  test('read from the peer\'s own route for the bare bot, relabelled with the address, only known fields', async () => {
    const pe = ok()
    const res = await ask(proxyWith(pe.fetch), '?limit=50', { headers: { cookie: 'sya_session=SECRET', authorization: 'Bearer SECRET' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await res.json()) as { bot: string; host: string; items: Record<string, unknown>[] }
    expect(body.bot).toBe('helperbot@demo-host')
    expect(body.host).toBe('demo-host')
    expect(body.items.map(i => i.key)).toEqual(['t1', 'm1', 's1'])
    // The same labels as locally: who, the operator mark, mail's subject and file names.
    expect(body.items[0]).toEqual({ key: 't1', ts: ITEMS[0]!.ts, source: 'telegram', direction: 'in', from: 'Alex', text: 'hello there', operator: true })
    expect(body.items[1]).toMatchObject({ to: 'otherbot', subject: 'status', files: ['report.txt'] })
    expect(pe.seen.length).toBe(1)
    const s = pe.seen[0]!
    expect(new URL(s.url).pathname).toBe('/api/bot/helperbot/activity')
    expect(new URL(s.url).searchParams.get('limit')).toBe('50')
    expect(new URL(s.url).host).toBe('127.0.0.1:4300')
    expect(s.method).toBe('GET')
    expect(s.headers.get('x-seeyourai-call')).toBe('host')
    expect(s.headers.get('cookie')).toBeNull()
    expect(s.headers.get('authorization')).toBeNull()
  })

  test('no limit: none forwarded (the peer\'s default); a large one is capped', async () => {
    const pe = ok()
    const p = proxyWith(pe.fetch)
    expect((await ask(p)).status).toBe(200)
    expect(new URL(pe.seen[0]!.url).search).toBe('')
    expect((await ask(p, '?limit=5000')).status).toBe(200)
    expect(new URL(pe.seen[1]!.url).searchParams.get('limit')).toBe(String(PROXY_LIMITS.activityItems))
  })

  test('a bad limit, a non-GET or an unknown host never reaches any peer', async () => {
    const pe = ok()
    const p = proxyWith(pe.fetch)
    for (const bad of ['abc', '0', '-1', '1.5', '1e3', '', '10&x=1', '9999999']) {
      const r = await ask(p, `?limit=${encodeURIComponent(bad)}`)
      expect([bad, r.status]).toEqual([bad, 400])
    }
    for (const method of ['POST', 'PUT', 'DELETE']) expect((await ask(p, '', { method })).status).toBe(405)
    const unknown = await ask(p, '', undefined, { bot: 'helperbot', host: 'nobody', address: 'helperbot@nobody' })
    expect(unknown.status).toBe(404)
    expect(((await unknown.json()) as { error: string }).error).toContain("no reachable seeyourai host named 'nobody'")
    // Not a peer that is offline or is this very machine either.
    const offline = proxyWith(pe.fetch, [{ ...PEER, reachable: false }, { ...PEER, name: 'demo-mac', self: true }])
    expect((await ask(offline)).status).toBe(404)
    expect((await ask(offline, '', undefined, { bot: 'helperbot', host: 'demo-mac', address: 'helperbot@demo-mac' })).status).toBe(404)
    expect(pe.seen.length).toBe(0)
  })

  test('peer failures: refused 502, broken 502, older (no route) 404 kept, unreachable 502, timeout 504, redirect 502, not JSON 502', async () => {
    const status = async (answer: (u: URL) => Response | Promise<Response>) => {
      const r = await ask(proxyWith(peer(answer).fetch))
      return { status: r.status, error: ((await r.json()) as { error: string }).error }
    }
    const refused = await status(() => Response.json({ error: 'sign-in is required' }, { status: 401 }))
    expect(refused.status).toBe(502)
    expect(refused.error).toContain('refused this computer (HTTP 401)')
    expect((await status(() => Response.json({ error: 'not allowed from this device' }, { status: 403 }))).status).toBe(502)
    expect((await status(() => new Response('boom', { status: 500 }))).status).toBe(502)
    // An older peer with no such route: the 404 passes through, and the page shows only the web chat.
    expect((await status(() => Response.json({ error: 'not found' }, { status: 404 }))).status).toBe(404)
    expect((await status(() => { throw new TypeError('connection refused') })).status).toBe(502)
    expect((await status(() => { throw new DOMException('timed out', 'TimeoutError') })).status).toBe(504)
    expect((await status(() => new Response(null, { status: 302, headers: { location: 'http://elsewhere.example.com/' } }))).status).toBe(502)
    // An old peer that answers unknown paths with its page.
    expect((await status(() => new Response('<!doctype html><title>x</title>', { headers: { 'content-type': 'text/html' } }))).status).toBe(502)
  })

  test('an oversized answer is refused, declared or not', async () => {
    const big = 'x'.repeat(PROXY_LIMITS.activityBytes + 1)
    const declared = await ask(proxyWith(peer(() => new Response('{}', { headers: { 'content-length': String(PROXY_LIMITS.activityBytes + 1) } })).fetch))
    expect(declared.status).toBe(502)
    const streamed = await ask(proxyWith(peer(() => new Response(new Blob([big]).stream())).fetch))
    expect(streamed.status).toBe(502)
    expect(((await streamed.json()) as { error: string }).error).toContain('more activity than this computer relays')
  })

  test('items are checked: wrong shapes dropped, sizes cut, at most `max`, newest kept', () => {
    const junk = [null, 5, 'x', { key: 'a' }, { key: 'b', ts: 't', source: 'web', direction: 'in', text: 'x' }, { key: 'c', ts: 't', source: 'mail', direction: 'sideways', text: 'x' }]
    expect(remoteActivityItems(junk, 10)).toEqual([])
    expect(remoteActivityItems({ items: ITEMS }, 10)).toEqual([])
    const long = remoteActivityItems([{ key: 'k', ts: 't', source: 'mail', direction: 'in', text: 'y'.repeat(9000), from: 'z'.repeat(900), files: Array(50).fill('f.txt'), operator: 'yes', extra: 1 }], 10)
    expect(long[0]!.text.length).toBe(4000)
    expect(long[0]!.from!.length).toBe(300)
    expect(long[0]!.files!.length).toBe(20)
    expect(long[0]).not.toHaveProperty('operator')
    expect(long[0]).not.toHaveProperty('extra')
    expect(remoteActivityItems(ITEMS, 2).map(i => i.key)).toEqual(['m1', 's1'])
  })
})

describe('dashboard route', () => {
  let home = ''
  afterEach(async () => { if (home) await rm(home, { recursive: true, force: true }) })
  const setup = async (fetch: Fetch) => {
    home = await mkdtemp(join(tmpdir(), 'remote-activity-'))
    await mkdir(join(home, 'bots'), { recursive: true })
    return webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, remotePeers: async () => [PEER], remoteFetch: fetch })
  }
  const FULL: RouteCtx = { access: 'full', via: 'session', signIn: true }

  test('GET /api/bot/<bot>@<host>/activity is proxied for a full-access caller', async () => {
    const pe = ok()
    const web = await setup(pe.fetch)
    const r = (await web(new Request('http://h/api/bot/helperbot%40demo-host/activity?limit=20'), FULL))!
    expect(r.status).toBe(200)
    const body = (await r.json()) as { bot: string; items: unknown[] }
    expect(body.bot).toBe('helperbot@demo-host')
    expect(body.items.length).toBe(3)
    expect(new URL(pe.seen[0]!.url).pathname).toBe('/api/bot/helperbot/activity')
    // A raw `@` in the path is the same address.
    expect((await web(new Request('http://h/api/bot/helperbot@demo-host/activity'), FULL))!.status).toBe(200)
  })

  test('a signed-out device, a login-only one and another HOST are refused: no relaying to a third', async () => {
    const pe = ok()
    const web = await setup(pe.fetch)
    const path = 'http://h/api/bot/helperbot%40demo-host/activity'
    expect((await web(new Request(path), { access: 'login', via: 'login', signIn: true }))!.status).toBe(403)
    expect((await web(new Request(path), { access: 'host', via: 'host', host: { name: 'demo-mac', aliases: [], chat: true }, signIn: true }))!.status).toBe(403)
    // Used without the daemon's gate, sign-in on and no session: refused before any route.
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), enforce: true, pinHash: 'x' })
    const signedOut = (await web(new Request(path)))!
    expect(signedOut.status).toBe(401)
    expect(pe.seen.length).toBe(0)
  })

  test('a malformed address is a 400 and asks no one', async () => {
    const pe = ok()
    const web = await setup(pe.fetch)
    for (const bad of ['helperbot%4010.0.0.1', 'helperbot%40demo-host.example.com', 'bad%20bot%40demo-host', 'a%40b%40c', 'helper%25bot']) {
      const r = (await web(new Request(`http://h/api/bot/${bad}/activity`), FULL))!
      expect([bad, r.status]).toEqual([bad, 400])
    }
    expect(pe.seen.length).toBe(0)
  })

  test('the peer side: its own activity route lets in a host listed with --chat, not one listed for mail only', async () => {
    const web = await setup(ok().fetch)
    const dir = join(home, 'brains', 'helperbot')
    await mkdir(dir, { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\n`)
    const path = 'http://h/api/bot/helperbot/activity?limit=10'
    const chatHost = (await web(new Request(path), { access: 'host', via: 'host', host: { name: 'demo-mac', aliases: [], chat: true }, signIn: true }))!
    expect(chatHost.status).toBe(200)
    expect(((await chatHost.json()) as { bot: string; items: unknown[] })).toEqual({ bot: 'helperbot', items: [] })
    expect((await web(new Request(path), { access: 'host', via: 'host', host: { name: 'demo-mac', aliases: [] }, signIn: true }))!.status).toBe(403)
    expect((await web(new Request(path), { access: 'login', via: 'login', signIn: true }))!.status).toBe(403)
    expect((await web(new Request(path, { method: 'POST' }), { access: 'host', via: 'host', host: { name: 'demo-mac', aliases: [], chat: true }, signIn: true }))!.status).toBe(405)
  })
})

describe('host credential', () => {
  test('a host may GET a local bot\'s activity as a chat route, and nothing more', () => {
    const r = (m: string, p: string) => hostRoute(m, new URL(`http://100.64.0.1:4300${p}`))
    expect(r('GET', '/api/bot/helperbot/activity')).toBe('chat')
    expect(r('GET', '/api/bot/helperbot/activity?limit=10')).toBe('chat')
    for (const [m, p] of [['POST', '/api/bot/helperbot/activity'], ['GET', '/api/bot/helperbot%40demo-host/activity'], ['GET', '/api/bot/helperbot@demo-host/activity'],
      ['GET', '/api/bot/helperbot/model'], ['GET', '/api/bot/helperbot/config'], ['GET', '/api/bot/helperbot/activity/x']] as const) {
      expect([m, p, r(m, p)]).toEqual([m, p, null])
    }
  })
})

describe('the Chat tab\'s decision (channelsView)', () => {
  const data = (bot: string) => ({ bot, items: [{ key: 'k' }] })
  test('a local bot: chips always, items once read, a failure said', () => {
    expect(channelsView('helperbot', null, null)).toEqual({ can: true, others: undefined, error: null, note: null })
    expect(channelsView('helperbot', data('helperbot'), null)).toEqual({ can: true, others: [{ key: 'k' }], error: null, note: null })
    expect(channelsView('helperbot', null, 'HTTP 500')).toEqual({ can: true, others: undefined, error: 'HTTP 500', note: null })
  })
  test('a remote bot: nothing until its host answers; an older or refusing host is just the web chat, quietly', () => {
    expect(channelsView('helperbot@demo-host', null, null)).toEqual({ can: false, others: undefined, error: null, note: null })
    expect(channelsView('helperbot@demo-host', null, 'not found')).toEqual({ can: false, others: undefined, error: null, note: null })
    expect(channelsView('helperbot@demo-host', data('helperbot@demo-host'), null)).toEqual({ can: true, others: [{ key: 'k' }], error: null, note: null })
    // Once it has answered, a later failure is said, as for a local bot.
    expect(channelsView('helperbot@demo-host', data('helperbot@demo-host'), 'timed out').error).toBe('timed out')
  })
  test('another bot\'s answer (the page moved on) counts as nothing read', () => {
    expect(channelsView('helperbot@demo-host', data('helperbot'), null)).toEqual({ can: false, others: undefined, error: null, note: null })
    expect(channelsView('helperbot', data('helperbot@demo-host'), null).others).toBeUndefined()
    expect(channelsView(null, data('helperbot'), 'x')).toEqual({ can: false, others: undefined, error: null, note: null })
  })
  test('a remote host that refused or is too old: just the web chat, and one plain line saying why', () => {
    const failed = (status: number, error: string) => channelsView('helperbot@demo-host', { bot: 'helperbot@demo-host', failed: status, error }, error)
    expect(failed(404, "remote host 'demo-host': unknown route")).toEqual({ can: false, others: undefined, error: null, note: "demo-host needs an update to show helperbot's Telegram, mail and schedules here." })
    expect(failed(404, "no reachable seeyourai host named 'demo-host' on the tailnet").note).toBe('demo-host is not answering.')
    expect(failed(504, "remote host 'demo-host' did not answer in time").note).toBe('demo-host is not answering.')
    expect(failed(502, "remote host 'demo-host' is unreachable: connection refused").note).toBe('demo-host is not answering.')
    expect(failed(502, "remote host 'demo-host' sent a response that is not JSON").note).toContain('needs an update')
    expect(failed(502, "remote host 'demo-host' refused this computer (HTTP 401) — sign-in is required").note).toBe("demo-host needs an update, or has to let this computer read its chats, to show helperbot's Telegram, mail and schedules here.")
    // This device itself may not read them: nothing to say about the other computer.
    expect(failed(403, 'not allowed from this device').note).toBeNull()
    // Another bot's failure (the page moved on) says nothing.
    expect(channelsView('helperbot@demo-host', { bot: 'otherbot@demo-host', failed: 404, error: 'x' }, null).note).toBeNull()
  })
})
