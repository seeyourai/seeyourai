// Where an outside app says a message was written: validated, stored on the line, given to the
// agent as `source_*` attributes, one thread per conversation, and never able to set the
// server-derived sender attributes.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseSource, readSource, sourceMeta, sourceThreadId, SourceError } from '../src/chat/message-source.ts'
import { listThreads, readThread } from '../src/chat/store.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { channelEnvelope } from '../channels/web/inject.ts'
import { findPeer, type RemotePeer } from '../src/computers/peers.ts'
import { createRemoteChatProxy } from '../src/computers/chat-proxy.ts'
import { mkdtemp } from './tmp'

const ok = { app: 'chatapp', place: 'channel' as const, conversation: 'C0123:general', label: 'general' }

describe('parseSource', () => {
  test('absent is no source; a good one passes with a clean label', () => {
    expect(parseSource(undefined)).toBeUndefined()
    expect(parseSource(null)).toBeUndefined()
    expect(parseSource(ok)).toEqual(ok)
    expect(parseSource({ ...ok, label: '  <b>gen"eral</b>\n ' })!.label).toBe('bgeneral/b')
  })
  test('every place in the closed set passes; anything else is refused', () => {
    for (const place of ['dm', 'channel', 'thread', 'call'] as const) expect(parseSource({ ...ok, place })!.place).toBe(place)
    for (const place of ['huddle', 'DM', '', 5, null]) expect(() => parseSource({ ...ok, place })).toThrow(SourceError)
  })
  test('odd or oversize values are refused, not trimmed', () => {
    for (const bad of [
      'chatapp', [], 7,
      { ...ok, app: 'Chatapp' }, { ...ok, app: 'a b' }, { ...ok, app: 'x'.repeat(25) }, { ...ok, app: '' }, { ...ok, app: 3 },
      { ...ok, conversation: '' }, { ...ok, conversation: 'x'.repeat(129) }, { ...ok, conversation: 'a b' }, { ...ok, conversation: 'a"b' },
      { ...ok, conversation: 'a<b>' }, { ...ok, conversation: 'a\nb' }, { ...ok, conversation: 12 },
      { ...ok, label: 5 }, { ...ok, device: 'Pixel phone' }, { ...ok, auth: 'passkey' },
    ]) expect(() => parseSource(bad)).toThrow(SourceError)
    expect(parseSource({ ...ok, conversation: 'x'.repeat(128) })).toBeTruthy()
    expect(parseSource({ ...ok, label: 'y'.repeat(500) })!.label!.length).toBe(80)
  })
  test('readSource never throws and drops a bad stored value', () => {
    expect(readSource({ ...ok, place: 'nope' })).toBeUndefined()
    expect(readSource('x')).toBeUndefined()
  })
})

describe('thread per conversation', () => {
  test('stable, valid as a thread id, different for a different conversation or app', () => {
    const a = sourceThreadId(ok)
    expect(a).toBe(sourceThreadId({ app: 'chatapp', conversation: ok.conversation }))
    expect(a).toMatch(/^chatapp-[0-9a-f]{16}$/)
    expect(sourceThreadId({ ...ok, conversation: 'C9' })).not.toBe(a)
    expect(sourceThreadId({ ...ok, app: 'other' })).not.toBe(a)
  })
})

let home = ''
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'chat-source-'))
  const botDir = join(home, 'checkouts', 'helperbot')
  await mkdir(botDir, { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\n`)
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

const route = () => webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
const post = (path: string, body: unknown) => route()(new Request(`http://h/api/chat/helperbot/${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}))

describe('the send routes', () => {
  test('the alias with a source lands in that conversation\'s own thread, and two conversations stay apart', async () => {
    const a = await (await post('send', { text: 'one', source: ok }))!.json() as { thread: string }
    const b = await (await post('send', { text: 'two', source: { ...ok, conversation: 'C9' } }))!.json() as { thread: string }
    const a2 = await (await post('send', { text: 'three', source: { ...ok, place: 'thread' } }))!.json() as { thread: string }
    expect(a.thread).toBe(sourceThreadId(ok))
    expect(b.thread).not.toBe(a.thread)
    expect(a2.thread).toBe(a.thread)
    expect((await readThread(home, 'helperbot', a.thread)).map(m => m.text)).toEqual(['one', 'three'])
    expect((await readThread(home, 'helperbot', 'main'))).toEqual([])
    expect((await listThreads(home, 'helperbot')).map(t => t.id).sort()).toEqual([a.thread, b.thread].sort())
  })
  test('without a source the alias is still main; an explicit thread is kept and still stores the source', async () => {
    expect(((await (await post('send', { text: 'hi' }))!.json()) as { thread: string }).thread).toBe('main')
    expect(((await (await post('threads/mine/send', { text: 'hi', source: ok }))!.json()) as { thread: string }).thread).toBe('mine')
    expect((await readThread(home, 'helperbot', 'mine'))[0]!.source).toEqual(ok)
  })
  test('a bad source is refused with 400 and nothing is stored', async () => {
    const res = await post('send', { text: 'hi', source: { ...ok, place: 'huddle' } })
    expect(res!.status).toBe(400)
    expect(((await res!.json()) as { error: string }).error).toContain('place')
    expect((await listThreads(home, 'helperbot')).length).toBe(0)
  })
  test('device, via, auth or device_id inside the source are refused, and stored nothing', async () => {
    for (const k of ['device', 'via', 'auth', 'device_id']) {
      expect((await post('threads/main/send', { text: 'hi', source: { ...ok, [k]: 'x' } }))!.status).toBe(400)
    }
    expect(await readThread(home, 'helperbot', 'main')).toEqual([])
  })
})

describe('what the agent gets', () => {
  test('source_* attributes, apart from the trusted ones', () => {
    const meta = { id: 'a1', ts: 't', thread: 'chatapp-x', ...sourceMeta(parseSource(ok)) }
    const env = channelEnvelope('hi', meta)
    expect(env).toContain(' source_app="chatapp"')
    expect(env).toContain(' source_place="channel"')
    expect(env).toContain(' source_conversation="C0123:general"')
    expect(env).toContain(' source_label="general"')
    expect(channelEnvelope('hi', { id: 'a1', ts: 't', thread: 'main', ...sourceMeta(undefined) })).not.toContain('source_')
  })
  test('a stored line with a dirty source gives cleaned attributes, and a broken one gives none', () => {
    const attrs = (stored: unknown) => channelEnvelope('hi', { id: 'a1', ts: 't', thread: 'x', ...sourceMeta(readSource(stored)) })
    const dirty = attrs({ ...ok, label: '  <b>gen"eral</b>\n ' })
    expect(dirty).toContain(' source_label="bgeneral/b"')
    expect(dirty).not.toContain('<b>')
    expect(attrs({ ...ok, place: 'huddle' })).not.toContain('source_')
    expect(attrs({ ...ok, conversation: 'a"b' })).not.toContain('source_')
    expect(attrs('chatapp')).not.toContain('source_')
  })
  test('the agent is told the source is claimed, not trusted', async () => {
    const src = await readFile(join(import.meta.dir, '../channels/web/server.ts'), 'utf8')
    expect(src).toContain('CLAIMED by the app that posted the message')
  })
})

needs('listen').describe('another host\'s chat (proxy)', () => {
  const run = async (path: string, body: unknown, check: (r: Response, seen: { url: string; body: unknown }[]) => Promise<void>) => {
    const seen: { url: string; body: unknown }[] = []
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) { seen.push({ url: new URL(req.url).pathname, body: JSON.parse(await req.text()) }); return Response.json({ ok: true, id: 'a1', thread: 'x' }) } })
    try {
      const peer: RemotePeer = { name: 'demo-host', ip: '127.0.0.1', port: server.port as number, reachable: true, bots: [{ name: 'helperbot', status: 'RUNNING' }] }
      const proxy = createRemoteChatProxy({ resolvePeer: async h => findPeer(h, [peer]) })
      const addr = { bot: 'helperbot', host: 'demo-host', address: 'helperbot@demo-host' }
      const url = new URL(`http://this-host/api/chat/helperbot%40demo-host/${path}`)
      const res = await proxy.handle(new Request(url.href, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), url, addr, path)
      await check(res, seen)
    } finally { server.stop(true) }
  }
  test('a clean source is forwarded; extra fields never cross', () => run('threads/mine/send', { text: 'hi', source: { ...ok, label: 'g<>' } }, async (res, seen) => {
    expect(res.status).toBe(200)
    expect(seen[0]!.url).toContain('/threads/mine/send')
    expect(seen[0]!.body).toEqual({ text: 'hi', source: { ...ok, label: 'g' } })
  }))
  test('the alias /send goes to the conversation\'s own thread on the other host', () => run('send', { text: 'hi', source: ok }, async (res, seen) => {
    expect(res.status).toBe(200)
    expect(seen[0]!.url).toContain(`/threads/${sourceThreadId(ok)}/send`)
  }))
  test('a bad source is a 400 with the real reason, and nothing is sent on', () => run('send', { text: 'hi', source: { ...ok, place: 'huddle' } }, async (res, seen) => {
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toContain('source.place')
    expect(seen).toEqual([])
  }))
})

test('the web channel tells the agent that a channel, thread or call has other readers, so nothing private goes there', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(import.meta.dir, '..', 'channels', 'web', 'server.ts'), 'utf8') as string
  expect(src).toContain('In a `channel`, a `thread` or a `call`, other people can read or hear your reply')
  expect(src).toContain('unless your owner asks for it in a `dm`')
})
