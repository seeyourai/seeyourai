// Searching inside one chat: the shared rules (lib/channels/chat-search.ts), the server scan
// (searchThread and GET …/threads/<tid>/search), the remote proxy, and the page's rules
// (ui/chat-search.ts).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { searchThread, SEARCH_CHUNK_BYTES, SEARCH_LINE_MAX_BYTES, threadPath } from '../src/commands/chat.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { markerLine } from '../src/lib/channels/chat-markers.ts'
import {
  matchIndex, normalizeQuery, SEARCH_LIMIT, SEARCH_Q_MAX, searchableText, snippetOf, splitSnippet, worthSearching,
} from '../src/lib/channels/chat-search.ts'
import { findPeer, type RemotePeer } from '../src/lib/channels/remote-bots.ts'
import { createRemoteChatProxy } from '../src/lib/channels/remote-chat-proxy.ts'
import { debounce, hitLabel, queryToSend, reachHit, stepIndex, type Timers } from '../src/ui/chat-search.ts'
import { mkdtemp } from './tmp'

const BOT = 'helperbot'
let home = ''
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'chat-search-'))
  const botDir = join(home, 'checkouts', BOT)
  await mkdir(botDir, { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', `${BOT}.env`), `BOT_DIR=${botDir}\n`)
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

const id = (n: number) => `m${String(n).padStart(5, '0')}`
const msg = (n: number, text: string, direction: 'in' | 'out' = n % 2 ? 'in' : 'out') =>
  JSON.stringify({ id: id(n), direction, text, ts: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString() })
async function write(lines: string[], tid = 'main'): Promise<void> {
  await mkdir(join(home, 'channels', BOT, 'web', 'threads'), { recursive: true })
  await writeFile(threadPath(home, BOT, tid), lines.join('\n') + '\n')
}

describe('query and snippet rules', () => {
  test('normalizeQuery: trimmed, one space, lower case, cut long, never a pattern', () => {
    expect(normalizeQuery('  Hello   WORLD ')).toBe('hello world')
    expect(normalizeQuery('a'.repeat(500)).length).toBe(SEARCH_Q_MAX)
    expect(normalizeQuery(null)).toBe('')
    expect(normalizeQuery('.*')).toBe('.*')
    expect(matchIndex('a plain a.b line', '.*')).toBe(-1) // taken literally
    expect(matchIndex('look for a.*b here', '.*')).toBeGreaterThan(-1)
  })
  test('worthSearching: two letters at least', () => {
    expect(worthSearching(' a ')).toBe(false)
    expect(worthSearching('ab')).toBe(true)
  })
  test('a file marker is searched by the name given, never the stored path', () => {
    const t = `look\n${markerLine('file', '/h/channels/helperbot/web/attachments/abc123.pdf', 'Quarterly report.pdf', 20480)}`
    expect(searchableText(t)).toBe('look\nQuarterly report.pdf')
    expect(matchIndex(t, 'quarterly')).toBeGreaterThan(-1)
    expect(matchIndex(t, 'channels')).toBe(-1)
    expect(matchIndex(t, 'abc123')).toBe(-1)
  })
  test('snippetOf: short text whole; long text cut around the match with ellipses; whitespace folded', () => {
    expect(snippetOf('one\n two   three', 'two')).toBe('one two three')
    const long = `${'x '.repeat(200)}NEEDLE${' y'.repeat(200)}`
    const s = snippetOf(long, 'needle', 60)
    expect(s.toLowerCase()).toContain('needle')
    expect(s.startsWith('…')).toBe(true)
    expect(s.endsWith('…')).toBe(true)
    expect(s.length).toBeLessThanOrEqual(64)
    expect(snippetOf(`needle ${'z '.repeat(200)}`, 'needle', 60).startsWith('needle')).toBe(true)
  })
  test('splitSnippet keeps the original letters of the match', () => {
    expect(splitSnippet('Say Hello there', 'hello')).toEqual({ before: 'Say ', match: 'Hello', after: ' there' })
    expect(splitSnippet('nothing', 'zz')).toEqual({ before: 'nothing', match: '', after: '' })
  })
})

describe('searchThread', () => {
  test('finds messages case-insensitively, newest first, with direction, ts and a snippet', async () => {
    await write([msg(1, 'Pasta for dinner?'), msg(2, 'Yes, PASTA it is'), msg(3, 'unrelated')])
    const r = await searchThread(home, BOT, 'main', { q: 'pasta' })
    expect(r.hits.map(h => h.id)).toEqual([id(2), id(1)])
    expect(r.hits[0]).toMatchObject({ direction: 'out', snippet: 'Yes, PASTA it is' })
    expect(r.hits[0]!.ts).toBe('2026-11-01T00:02:00.000Z')
    expect(r.more).toBe(false)
  })
  test('an empty or blank query, and a missing thread, have no hits', async () => {
    await write([msg(1, 'hello')])
    expect(await searchThread(home, BOT, 'main', { q: '   ' })).toEqual({ hits: [], more: false })
    expect(await searchThread(home, BOT, 'absent', { q: 'hello' })).toEqual({ hits: [], more: false })
  })
  test('reaction lines and other non-message lines are ignored; bad lines are skipped', async () => {
    await write([
      msg(1, 'the word is banana'),
      JSON.stringify({ kind: 'reaction', target: id(1), emoji: '👍', by: 'human', ts: '2026-11-01T00:05:00.000Z', text: 'banana' }),
      JSON.stringify({ kind: 'note', direction: 'in', id: 'x1', text: 'banana', ts: 't' }),
      '{"not json',
      JSON.stringify({ direction: 'in', text: 'banana but no id', ts: 't' }),
    ])
    expect((await searchThread(home, BOT, 'main', { q: 'banana' })).hits.map(h => h.id)).toEqual([id(1)])
  })
  test('an attachment-only line matches by the file name, not its path', async () => {
    const path = '/h/channels/helperbot/web/attachments/f00d.jpg'
    await write([msg(1, markerLine('image', path, 'sunset.jpg', 1234)), msg(2, markerLine('image', path))])
    expect((await searchThread(home, BOT, 'main', { q: 'sunset' })).hits.map(h => h.id)).toEqual([id(1)])
    expect((await searchThread(home, BOT, 'main', { q: 'attachments' })).hits).toEqual([])
    expect((await searchThread(home, BOT, 'main', { q: 'f00d' })).hits.map(h => h.id)).toEqual([id(2)]) // no name: its stored name
  })
  test('the page of hits is capped, and `more` says there were others', async () => {
    await write(Array.from({ length: 70 }, (_, i) => msg(i + 1, `tick ${i + 1}`)))
    const r = await searchThread(home, BOT, 'main', { q: 'tick' })
    expect(r.hits.length).toBe(SEARCH_LIMIT)
    expect(r.hits[0]!.id).toBe(id(70))
    expect(r.more).toBe(true)
    const few = await searchThread(home, BOT, 'main', { q: 'tick', limit: 3 })
    expect(few.hits.map(h => h.id)).toEqual([id(70), id(69), id(68)])
    expect(few.more).toBe(true)
    // exactly as many as the limit: nothing more
    await write(Array.from({ length: 3 }, (_, i) => msg(i + 1, 'tick')))
    expect((await searchThread(home, BOT, 'main', { q: 'tick', limit: 3 })).more).toBe(false)
  })
  test('a large thread: a match in the oldest part is found by reading back in pieces; a bounded read finds newer ones first', async () => {
    const pad = 'filler '.repeat(60)
    const lines = [msg(1, 'the rare ORCHID is here')]
    for (let i = 2; i <= 3000; i++) lines.push(msg(i, `${pad}${i}`))
    lines.push(msg(3001, 'orchid again at the end'))
    await write(lines)
    // the file is many pieces long
    expect(lines.join('\n').length).toBeGreaterThan(SEARCH_CHUNK_BYTES * 4)
    const all = await searchThread(home, BOT, 'main', { q: 'orchid' })
    expect(all.hits.map(h => h.id)).toEqual([id(3001), id(1)])
    // the first line of the file, whose start is the file start, is found too
    expect((await searchThread(home, BOT, 'main', { q: 'rare orchid' })).hits.map(h => h.id)).toEqual([id(1)])
    // a hit in the middle, so lines cut across pieces are put back together
    expect((await searchThread(home, BOT, 'main', { q: `filler ${id(0) && 1500}` })).hits.map(h => h.id)).toContain(id(1500))
  })
  test('multi-byte text is not cut where a piece ends', async () => {
    const lines: string[] = []
    for (let i = 1; i <= 2500; i++) lines.push(msg(i, `héllo wörld ✓ 日本語 ${i} ${'ü'.repeat(60)}`))
    await write(lines)
    const r = await searchThread(home, BOT, 'main', { q: '日本語 1234 ', limit: 5 })
    expect(r.hits.map(h => h.id)).toEqual([id(1234)])
  })
  test('a single line far longer than the cap is skipped, its neighbours are still found', async () => {
    const huge = msg(2, `needle ${'x'.repeat(SEARCH_LINE_MAX_BYTES + SEARCH_CHUNK_BYTES * 2)}`)
    await write([msg(1, 'needle first'), huge, msg(3, 'needle last')])
    expect((await searchThread(home, BOT, 'main', { q: 'needle' })).hits.map(h => h.id)).toEqual([id(3), id(1)])
  })
  test('a thread whose last line has no newline is still searched', async () => {
    await mkdir(join(home, 'channels', BOT, 'web', 'threads'), { recursive: true })
    await writeFile(threadPath(home, BOT, 'main'), `${msg(1, 'first needle')}\n${msg(2, 'last needle')}`)
    expect((await searchThread(home, BOT, 'main', { q: 'needle' })).hits.map(h => h.id)).toEqual([id(2), id(1)])
  })
})

describe('GET /api/chat/<bot>/threads/<tid>/search', () => {
  const get = async (qs: string, method = 'GET') => {
    const web = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
    return (await web(new Request(`http://h/api/chat/${BOT}/threads/main/search${qs}`, { method })))!
  }
  test('answers hits and more, not stored', async () => {
    await write([msg(1, 'alpha beta'), msg(2, 'beta gamma')])
    const res = await get('?q=BETA')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(await res.json()).toMatchObject({ bot: BOT, thread: 'main', more: false, hits: [{ id: id(2) }, { id: id(1) }] })
  })
  test('a long query is cut, a bad limit is capped, no q gives no hits, POST is refused', async () => {
    await write([msg(1, 'alpha')])
    expect(((await (await get(`?q=${'a'.repeat(5000)}`)).json()) as { hits: unknown[] }).hits).toEqual([])
    expect(((await (await get('?q=alpha&limit=99999')).json()) as { hits: unknown[] }).hits.length).toBe(1)
    expect(((await (await get('')).json()) as { hits: unknown[] }).hits).toEqual([])
    expect((await get('?q=alpha', 'POST')).status).toBe(405)
  })
  test('an unknown bot is a 404', async () => {
    const web = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
    expect((await web(new Request('http://h/api/chat/nobody/threads/main/search?q=x')))!.status).toBe(404)
  })
})

needs('listen').describe('the remote proxy', () => {
  const servers: Array<{ stop(force?: boolean): void }> = []
  afterEach(() => { for (const s of servers.splice(0)) s.stop(true) })
  function peerWith(handler: (url: URL) => Response) {
    const seen: string[] = []
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) { const u = new URL(req.url); seen.push(`${u.pathname}${u.search}`); return handler(u) } })
    servers.push(server)
    const peer: RemotePeer = { name: 'otherhost', ip: '127.0.0.1', port: server.port as number, reachable: true, bots: [{ name: 'weatherbot', status: 'RUNNING' }] }
    const proxy = createRemoteChatProxy({ resolvePeer: async h => findPeer(h, [peer]) })
    const ADDR = { bot: 'weatherbot', host: 'otherhost', address: 'weatherbot@otherhost' }
    const call = (path: string, init?: RequestInit) => {
      const url = new URL(`http://this-host/api/chat/weatherbot%40otherhost/${path}`)
      return proxy.handle(new Request(url.href, init), url, ADDR, path.split('?')[0]!)
    }
    return { seen, call }
  }
  test('forwards only q and limit, and hands back clean hits', async () => {
    const p = peerWith(() => Response.json({ hits: [
      { id: 'a1', direction: 'in', ts: 't1', snippet: 'hello', extra: 'x' },
      { id: '../bad', direction: 'in', ts: 't', snippet: 'no' },
      { id: 'a2', direction: 'sideways', ts: 't', snippet: 'no' },
    ], more: true }))
    const r = await p.call('threads/voice/search?q=Hello%20There&limit=500&evil=1')
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ bot: 'weatherbot@otherhost', host: 'otherhost', thread: 'voice', hits: [{ id: 'a1', direction: 'in', ts: 't1', snippet: 'hello' }], more: true })
    expect(p.seen).toEqual(['/api/chat/weatherbot/threads/voice/search?q=hello+there&limit=50'])
  })
  test('an older peer without the route: the 404 comes through', async () => {
    const p = peerWith(() => Response.json({ error: "unknown chat path 'threads/voice/search'" }, { status: 404 }))
    expect((await p.call('threads/voice/search?q=hello')).status).toBe(404)
  })
  test('POST is refused before the peer is asked', async () => {
    const p = peerWith(() => Response.json({}))
    expect((await p.call('threads/voice/search?q=hi', { method: 'POST' })).status).toBe(405)
    expect(p.seen.length).toBe(0)
  })
})

describe('the page rules (ui/chat-search.ts)', () => {
  function fakeTimers() {
    let now = 0
    let next = 1
    const pending = new Map<number, { at: number; fn: () => void }>()
    const timers: Timers = {
      set: (fn, ms) => { const h = next++; pending.set(h, { at: now + ms, fn }); return h },
      clear: h => { pending.delete(h as number) },
    }
    const advance = (ms: number) => {
      now += ms
      for (const [h, t] of [...pending]) if (t.at <= now) { pending.delete(h); t.fn() }
    }
    return { timers, advance, waiting: () => pending.size }
  }
  test('debounce: fires once, after the pause, with the last words', () => {
    const t = fakeTimers()
    const got: string[] = []
    const d = debounce((q: string) => got.push(q), 300, t.timers)
    d.call('ha'); t.advance(200); d.call('hal'); t.advance(200); d.call('hall')
    expect(got).toEqual([])
    t.advance(299); expect(got).toEqual([])
    t.advance(1); expect(got).toEqual(['hall'])
    t.advance(1000); expect(got).toEqual(['hall'])
  })
  test('debounce: cancel drops the waiting search', () => {
    const t = fakeTimers()
    const got: string[] = []
    const d = debounce((q: string) => got.push(q), 300, t.timers)
    d.call('abc'); d.cancel()
    expect(t.waiting()).toBe(0)
    t.advance(1000)
    expect(got).toEqual([])
  })
  test('queryToSend: nothing under two letters, else the normalised words', () => {
    expect(queryToSend(' a')).toBeNull()
    expect(queryToSend('  Pasta ')).toBe('pasta')
  })
  test('stepIndex: up goes older, down newer, both wrap; no hits is -1', () => {
    expect(stepIndex(3, 0, true)).toBe(1)
    expect(stepIndex(3, 2, true)).toBe(0)
    expect(stepIndex(3, 0, false)).toBe(2)
    expect(stepIndex(3, 1, false)).toBe(0)
    expect(stepIndex(0, 0, true)).toBe(-1)
    expect(stepIndex(1, 0, true)).toBe(0)
    expect(stepIndex(3, -1, true)).toBe(0)
    expect(stepIndex(3, -1, false)).toBe(0)
  })
  test('hitLabel', () => {
    expect(hitLabel(0, -1, false)).toBe('No matches')
    expect(hitLabel(12, 2, false)).toBe('3 of 12')
    expect(hitLabel(50, 0, true)).toBe('1 of 50+')
  })
  test('reachHit: held, read older pages, or cannot be had', () => {
    expect(reachHit(['a', 'b'], 'b', false)).toBe('here')
    expect(reachHit(['b'], 'a', false)).toBe('load')
    expect(reachHit(['b'], 'a', true)).toBe('missing')
    expect(reachHit(['a'], 'a', true)).toBe('here')
  })
})
