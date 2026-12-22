// Search across every agent on this computer: searchEveryAgent (order, pages, budget, abort) and
// GET /api/chat/search through the real gate and routes, for each kind of reader. The rule tested is that
// a reader gets exactly what each agent's own search (/api/chat/<agent>/search) gives that same reader.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SESSION_COOKIE } from '../src/access/cookie.ts'
import { createAppToken } from '../src/access/app-tokens.ts'
import { authDir, createSession, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { createDeviceRequestStore, mintPersonSession } from '../src/access/device-requests.ts'
import { createGate } from '../src/access/gate.ts'
import { addPerson } from '../src/access/people.ts'
import { searchEveryAgent } from '../src/chat/search-agents.ts'
import { SearchCursorError } from '../src/chat/search-threads.ts'
import { threadPath } from '../src/chat/store.ts'
import { peopleOf, sessionsOf, webRoute } from '../src/commands/web-routes.ts'
import { createPush } from '../src/notifications/push.ts'
import { MAINTAINER_ROLE, ROLE_KEY } from '../src/host/view.ts'
import type { VoiceService } from '../src/voice/voice.ts'
import { mkdtemp } from './tmp'

const id32 = (c: string): string => `agt_${c.repeat(26)}`
const NOW = Date.now()
const DAY = 24 * 60 * 60 * 1000
const BOTS = [
  { name: 'helperbot', id: id32('a'), username: 'helperbot' },
  { name: 'gardenbot', id: id32('b'), username: 'gardenbot' },
  { name: 'steward', id: id32('c'), username: 'steward' },
]
const BASE = 'https://127.0.0.1:4300'
const PEER = '192.0.2.7'
const HOST_PEER = '192.0.2.9'

const homes: string[] = []
const stoppers: (() => void)[] = []
afterEach(async () => { for (const stop of stoppers.splice(0)) stop(); for (const h of homes.splice(0)) await rm(h, { recursive: true, force: true }) })

const newHome = async () => {
  const home = await mkdtemp(join(tmpdir(), 'chat-search-agents-'))
  homes.push(home)
  await mkdir(join(home, 'bots'), { recursive: true })
  for (const b of BOTS) {
    await mkdir(join(home, 'brains', b.name), { recursive: true })
    const role = b.name === 'steward' ? `${ROLE_KEY}=${MAINTAINER_ROLE}\n` : ''
    await writeFile(join(home, 'bots', `${b.name}.env`), `BOT_ID=${b.id}\nBOT_DIR=${join(home, 'brains', b.name)}\nBOT_CMD=true\n${role}`)
  }
  return home
}
const at = (day: number, n = 0) => new Date(Date.UTC(2026, 10, day, 0, n)).toISOString()
const msg = (id: string, ts: string, text: string) => JSON.stringify({ id, direction: 'in', text, ts })
async function write(home: string, agent: string, thread: string, lines: string[]): Promise<void> {
  await mkdir(join(home, 'channels', agent, 'web', 'threads'), { recursive: true })
  await writeFile(threadPath(home, agent, thread), lines.join('\n') + '\n')
}
const texts = (r: { hits: { snippet: string }[] }) => r.hits.map(h => h.snippet)

describe('searchEveryAgent', () => {
  const AGENTS = ['helperbot', 'gardenbot']

  test('hits of all agents, newest first across threads, with agent, thread and title', async () => {
    const home = await newHome()
    await write(home, 'helperbot', 'voice', [msg('a', at(1), 'word one'), msg('b', at(9), 'word nine')])
    await write(home, 'gardenbot', 'voice', [msg('c', at(5), 'word five')])
    await write(home, 'gardenbot', 'trip', [msg('d', at(7), 'word seven')])
    const r = await searchEveryAgent(home, AGENTS, { q: 'WORD' })
    expect(texts(r)).toEqual(['word nine', 'word seven', 'word five', 'word one'])
    expect(r.hits[1]).toMatchObject({ agent: 'gardenbot', thread: 'trip', title: 'word seven', id: 'd', ts: at(7) })
    expect(r).toMatchObject({ more: false, cursor: null, searchedBack: null })
  })

  test('pages go on where the last ended: nothing skipped or doubled, equal times too', async () => {
    const home = await newHome()
    const all: string[] = []
    for (const agent of AGENTS) for (const thread of ['voice', 'other']) {
      // Days 1 to 4 in every thread, so several hits share a time.
      const lines = [1, 2, 3, 4].map(d => { all.push(`word ${agent} ${thread} ${d}`); return msg(`${agent}-${thread}-${d}`, at(d), `word ${agent} ${thread} ${d}`) })
      await write(home, agent, thread, lines)
    }
    for (const limit of [1, 3, 5]) {
      const seen: string[] = []
      const times: string[] = []
      let cursor: string | undefined
      for (let i = 0; i < 40; i++) {
        const r = await searchEveryAgent(home, AGENTS, { q: 'word', limit, cursor })
        seen.push(...texts(r)); times.push(...r.hits.map(h => h.ts))
        if (!r.more) break
        expect(r.searchedBack).toBe(times.at(-1)!)
        cursor = r.cursor!
      }
      expect([...seen].sort()).toEqual([...all].sort())
      expect(times).toEqual([...times].sort().reverse())
    }
  })

  test('a spent budget gives only what is surely newest, says how far back, and each next page gets further', async () => {
    const home = await newHome()
    await write(home, 'helperbot', 'voice', [msg('old', at(1), 'word old'), msg('new', at(20), 'word new')])
    await write(home, 'gardenbot', 'voice', [msg('mid', at(10), 'word mid')])
    await write(home, 'gardenbot', 'trip', [msg('low', at(5), 'word low')])
    const first = await searchEveryAgent(home, AGENTS, { q: 'word', budgetBytes: 1 })
    // 'word old' was found, but an unread thread may hold something newer than it.
    expect(texts(first)).toEqual(['word new'])
    expect(first).toMatchObject({ more: true, searchedBack: at(10) })
    const second = await searchEveryAgent(home, AGENTS, { q: 'word', budgetBytes: 1, cursor: first.cursor! })
    expect(texts(second)).toEqual(['word mid'])
    expect(second.searchedBack).toBe(at(5))
    const third = await searchEveryAgent(home, AGENTS, { q: 'word', budgetBytes: 1, cursor: second.cursor! })
    expect(texts(third)).toEqual(['word low', 'word old'])
    expect(third).toMatchObject({ more: false, cursor: null, searchedBack: null })
  })

  test('the time budget does the same', async () => {
    const home = await newHome()
    await write(home, 'helperbot', 'voice', [msg('a', at(9), 'word a')])
    await write(home, 'gardenbot', 'voice', [msg('b', at(2), 'word b')])
    let t = 0
    const r = await searchEveryAgent(home, AGENTS, { q: 'word', budgetMs: 5, now: () => (t += 10) })
    expect(texts(r)).toEqual(['word a'])
    expect(r.more).toBe(true)
  })

  test('a refused thread is never read: no hit, and no date from it', async () => {
    const home = await newHome()
    await write(home, 'helperbot', 'voice', [msg('a', at(1), 'word a')])
    await write(home, 'gardenbot', 'voice', [msg('b', at(20), 'word b')])
    const r = await searchEveryAgent(home, AGENTS, { q: 'word', budgetBytes: 1, allow: agent => agent === 'helperbot' })
    expect(texts(r)).toEqual(['word a'])
    expect(r).toMatchObject({ more: false, searchedBack: null })
  })

  test('an aborted request stops and answers nothing', async () => {
    const home = await newHome()
    await write(home, 'helperbot', 'voice', [msg('a', at(1), 'word a')])
    await write(home, 'gardenbot', 'voice', [msg('b', at(2), 'word b')])
    expect((await searchEveryAgent(home, AGENTS, { q: 'word', signal: AbortSignal.abort() })).hits).toEqual([])
    // Aborted while it runs: after the first thread was let through, no other is looked at.
    const abort = new AbortController()
    const asked: string[] = []
    const run = searchEveryAgent(home, AGENTS, { q: 'word', signal: abort.signal, allow: a => { asked.push(a); abort.abort(); return true } })
    expect((await run).hits).toEqual([])
    expect(asked).toEqual(['helperbot'])
  })

  test('lets other work run while it searches', async () => {
    const home = await newHome()
    await write(home, 'helperbot', 'voice', [msg('a', at(1), 'word a')])
    let ran = false
    setImmediate(() => { ran = true })
    await searchEveryAgent(home, AGENTS, { q: 'word' })
    expect(ran).toBe(true)
  })

  test('one letter finds nothing; a bad cursor is refused', async () => {
    const home = await newHome()
    expect((await searchEveryAgent(home, AGENTS, { q: 'w' })).hits).toEqual([])
    for (const cursor of ['zz', Buffer.from('{"read":["a"]}').toString('base64url'), 'a'.repeat(2000)]) {
      await expect(searchEveryAgent(home, AGENTS, { q: 'word', cursor })).rejects.toBeInstanceOf(SearchCursorError)
    }
  })
})

// ------------------------------------------------------------------ each kind of reader

const voice = {
  config: {}, availability: () => ({ transcribe: { ok: true, missing: [], early: true }, speak: { ok: false, missing: [], voice: '', voices: [], engines: {} } }),
  pending: 0, close: async () => {},
} as unknown as VoiceService
const feed = { read: async () => ({ cursor: 'e.0', items: [] }), scan: async () => {}, stats: () => ({ running: false, bots: 0, files: 0, items: 0, waiting: 0 }), stop: () => {} }

async function rig(signIn = true) {
  const home = await newHome()
  const dir = authDir(home)
  await saveAuth(dir, { ...(await loadAuth(dir)), enforce: true, pinHash: 'x' })
  const alex = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS, NOW)
  if (!alex.ok) throw new Error('person')
  const mine = alex.person.id
  await write(home, 'helperbot', 'voice', [msg('h1', at(1), 'word helper owner')])
  await write(home, 'helperbot', mine, [msg('h2', at(2), 'word helper alex')])
  await write(home, 'helperbot', `${mine}-abcd1234`, [msg('h3', at(3), 'word helper alex other')])
  await write(home, 'helperbot', 'per_bbbbbbbbbbbbbbbbbbbbbbbbbb', [msg('h4', at(4), 'word helper someone')])
  await write(home, 'gardenbot', 'voice', [msg('g1', at(5), 'word garden owner')])
  await write(home, 'gardenbot', mine, [msg('g2', at(6), 'word garden alex')])
  await write(home, 'steward', 'voice', [msg('s1', at(7), 'word steward')])
  // Left over from an agent that is gone: not an agent, never searched.
  await write(home, 'gonebot', 'voice', [msg('x1', at(8), 'word gone')])

  const store = createDeviceRequestStore(dir)
  const made = await store.request({ ip: '192.0.2.11', name: 'demo-phone', device: 'Chrome', shortSignIn: null, https: true }, NOW)
  if (made.kind !== 'created') throw new Error('request')
  await store.decide(made.request.id, 'approved-member', NOW, undefined, undefined, { personId: mine })
  const claim = await store.claim(made.request.id, made.secret, NOW)
  if (claim.kind !== 'approved') throw new Error('claim')
  const member = (await mintPersonSession(dir, claim.request, { shortSignIn: false, ttlMs: 90 * DAY, now: NOW, secure: true }))!.token
  const session = async (scope?: string) => (await createSession(dir, `demo ${scope ?? 'owner'}`, { meta: { method: 'PIN', ...(scope ? { scope: scope as 'chat' } : {}) } }))!
  const tokens = { owner: await session(), full: await session('full'), noTerminal: await session('no-terminal'), chat: await session('chat'), member }
  const app = await createAppToken(dir, 'frontdesk', ['helperbot'])
  if (!app.ok) throw new Error('app')
  if (!signIn) await saveAuth(dir, { ...(await loadAuth(dir)), enforce: false })

  const push = createPush({ dir: join(home, 'push'), feed: feed as never, log: () => {}, later: () => {}, send: async () => ({ status: 201 }), sessions: sessionsOf(dir), people: peopleOf(home) })
  stoppers.push(() => push.stop())
  const web = webRoute({
    port: 0, seeyouraiHome: home, hasSession: async () => false, remotePeers: async () => [], voice, chatFeed: feed as never, push,
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
  })
  const gate = createGate({
    authDirPath: dir, botsHome: home, peerAccess: { trustLoopback: true, extraCidrs: '192.0.2.0/24' }, loginOnly: { cidrs: [] },
    // HOST_PEER is another computer listed here with --chat; anyone else is unknown.
    verifyHost: async ip => ip === HOST_PEER ? { kind: 'listed', name: 'demo-host', aliases: [], chat: true, nodeId: 'n1' } : { kind: 'unknown' },
    tokenOf: req => new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(req.headers.get('cookie') ?? '')?.[1],
    logRefusal: () => {}, log: () => {},
  })
  type Who = { token?: string; peer?: string; headers?: Record<string, string> }
  const call = async (path: string, who: Who) => {
    const make = () => new Request(`${BASE}${path}`, { headers: { host: '127.0.0.1:4300', ...(who.token ? { cookie: `${SESSION_COOKIE}=${who.token}` } : {}), ...who.headers } })
    const peer = who.peer ?? PEER
    const req = make()
    const g = await gate(req, new URL(req.url), peer)
    if ('response' in g) return g.response
    return (await web(make(), { peerIp: peer, ...g })) ?? new Response('not found', { status: 404 })
  }
  type Hit = { agent: string; thread: string; id: string }
  const key = (h: Hit) => `${h.agent}/${h.thread}/${h.id}`
  /** What the global search gives, and what every agent's own search gives, put together. */
  const both = async (who: Who) => {
    const global = await call('/api/chat/search?q=word', who)
    const each: string[] = []
    for (const agent of [...BOTS.map(b => b.name), 'gonebot']) {
      const r = await call(`/api/chat/${agent}/search?q=word`, who)
      if (r.ok) each.push(...((await r.json()) as { hits: Omit<Hit, 'agent'>[] }).hits.map(h => key({ ...h, agent })))
    }
    const body = global.ok ? await global.json() as { hits: Hit[]; more: boolean; searchedBack: string | null } : null
    return { status: global.status, body, got: body?.hits.map(key).sort() ?? [], each: each.sort() }
  }
  return { home, mine, tokens, app: app.token, call, both }
}
const HOST_CALL = { host: '192.0.2.1:4300', 'x-seeyourai-call': 'host' }
const LOCAL = { peer: '127.0.0.1' }

describe('GET /api/chat/search, by reader', () => {
  for (const level of ['owner', 'full', 'noTerminal', 'chat'] as const) {
    test(`${level}: every agent, as each agent's own search gives it`, async () => {
      const r = await rig()
      const out = await r.both({ token: r.tokens[level] })
      expect(out.status).toBe(200)
      expect(out.got).toEqual(out.each)
      expect(out.got.length).toBe(7)
      expect(out.got.join()).not.toContain('gonebot')
    })
  }

  test('a member is refused, with sign-in on and off: they keep each agent\'s own search', async () => {
    for (const signIn of [true, false]) {
      const r = await rig(signIn)
      const out = await r.both({ token: r.tokens.member })
      expect(out.status).toBe(403)
      expect(out.each.length).toBe(2)
      expect((await r.call('/api/chat/search', { token: r.tokens.member })).status).toBe(403)
    }
  })

  test('another computer is refused, as by each agent\'s own search', async () => {
    const r = await rig()
    const out = await r.both({ peer: HOST_PEER, headers: HOST_CALL })
    expect(out.status).toBe(401)
    expect(out.each).toEqual([])
  })

  test('a signed-out request is refused, and so is an app token or a made-up bearer', async () => {
    const r = await rig()
    for (const headers of [{}, { authorization: `Bearer ${r.app}` }, { authorization: 'Bearer made-up' }] as Record<string, string>[]) {
      const out = await r.both({ headers })
      expect(out.status).toBe(401)
      expect(out.each).toEqual([])
    }
  })

  test('an agent\'s program on this computer is this computer, with or without a token', async () => {
    const r = await rig()
    for (const headers of [{}, { authorization: `Bearer ${r.app}` }] as Record<string, string>[]) {
      const out = await r.both({ ...LOCAL, headers })
      expect(out.status).toBe(200)
      expect(out.got).toEqual(out.each)
      expect(out.got.length).toBe(7)
    }
  })

  test('sign-in off: the network decides, the same for both', async () => {
    const r = await rig(false)
    const out = await r.both({})
    expect(out.status).toBe(200)
    expect(out.got).toEqual(out.each)
  })

  test('a bad cursor is a 400', async () => {
    const r = await rig()
    expect((await r.call('/api/chat/search?q=word&cursor=zz', { token: r.tokens.owner })).status).toBe(400)
  })
})
