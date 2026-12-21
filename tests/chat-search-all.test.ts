// Searching every thread of one agent: searchAllThreads (budget, cursor, archives, access) and
// GET /api/chat/<bot>/search for each kind of reader.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chatRoutes } from '../src/chat/routes.ts'
import { threadPath } from '../src/chat/store.ts'
import { searchAllThreads } from '../src/chat/search-threads.ts'
import { memberAllows } from '../src/access/member-policy.ts'
import { findPeer, type RemotePeer } from '../src/computers/peers.ts'
import { createRemoteChatProxy } from '../src/computers/chat-proxy.ts'
import { backLabel, reachNoteAll } from '../src/ui/chat-search.ts'
import { mkdtemp } from './tmp'

const BOT = 'helperbot'
const PERSON = 'per_aaaaaaaaaaaaaaaaaaaaaaaaaa'
let home = ''
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'chat-search-all-'))
  const botDir = join(home, 'checkouts', BOT)
  await mkdir(botDir, { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', `${BOT}.env`), `BOT_DIR=${botDir}\n`)
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

// Message n of a thread: the day is the thread's, so threads are told apart by time.
const line = (tid: string, day: number, n: number, text: string, extra: object = {}) =>
  JSON.stringify({ id: `${tid}-${n}`, direction: n % 2 ? 'in' : 'out', text, ts: new Date(Date.UTC(2026, 10, day, 0, n)).toISOString(), ...extra })
async function write(tid: string, lines: string[]): Promise<void> {
  await mkdir(join(home, 'channels', BOT, 'web', 'threads'), { recursive: true })
  await writeFile(threadPath(home, BOT, tid), lines.join('\n') + '\n')
}
const ids = (r: { hits: { id: string }[] }) => r.hits.map(h => h.id)

describe('searchAllThreads', () => {
  test('hits from every thread, newest first, with thread id and title', async () => {
    await write('main', [line('main', 1, 1, 'Plan the pasta night'), line('main', 1, 2, 'unrelated')])
    await write('trip', [line('trip', 5, 1, 'Pasta on the trip?'), line('trip', 5, 2, 'maybe PASTA')])
    await write('empty', [])
    const r = await searchAllThreads(home, BOT, { q: 'pasta' })
    expect(ids(r)).toEqual(['trip-2', 'trip-1', 'main-1'])
    expect(r.hits.map(h => h.thread)).toEqual(['trip', 'trip', 'main'])
    expect(r.hits[0]!.title).toBe('Pasta on the trip?')
    expect(r).toMatchObject({ more: false, cursor: null, searchedBack: null, threads: 3 })
  })

  test('monthly archives are searched; a delete in the live file reaches an archived message; an archive-only thread is listed', async () => {
    const dir = join(home, 'channels', BOT, 'web', 'threads')
    await mkdir(join(dir, 'main.archive'), { recursive: true })
    await writeFile(join(dir, 'main.archive', '2026-09.jsonl'), [line('main', 1, 1, 'september needle'), line('main', 1, 2, 'removed needle')].join('\n') + '\n')
    await writeFile(join(dir, 'main.archive', '2026-10.jsonl'), line('main', 2, 3, 'october needle') + '\n')
    await writeFile(threadPath(home, BOT, 'main'), [line('main', 20, 4, 'live needle'), JSON.stringify({ kind: 'delete', target: 'main-2', ts: '2026-11-21T00:00:00.000Z' })].join('\n') + '\n')
    await mkdir(join(dir, 'gone.archive'), { recursive: true })
    await writeFile(join(dir, 'gone.archive', '2026-08.jsonl'), line('gone', 1, 1, 'archived only needle') + '\n')
    const r = await searchAllThreads(home, BOT, { q: 'needle' })
    expect(new Set(ids(r))).toEqual(new Set(['main-4', 'main-3', 'main-1', 'gone-1']))
    expect(ids(r)).not.toContain('main-2')
  })

  test('odd characters are plain text; a regex is never run', async () => {
    await write('main', [line('main', 1, 1, 'cost is $5 (maybe) [x] a.b'), line('main', 1, 2, 'axb')])
    expect(ids(await searchAllThreads(home, BOT, { q: '(maybe)' }))).toEqual(['main-1'])
    expect(ids(await searchAllThreads(home, BOT, { q: 'a.b' }))).toEqual(['main-1'])
    expect(ids(await searchAllThreads(home, BOT, { q: '.*' }))).toEqual([])
    expect(ids(await searchAllThreads(home, BOT, { q: 'ünï 😀' }))).toEqual([])
  })

  test('a one-letter or empty query finds nothing and reads nothing', async () => {
    await write('main', [line('main', 1, 1, 'alpha')])
    expect((await searchAllThreads(home, BOT, { q: '' })).hits).toEqual([])
    expect((await searchAllThreads(home, BOT, {})).threads).toBe(0)
  })

  test('the byte budget stops between threads; the cursor goes on with nothing skipped or doubled', async () => {
    const days = [9, 8, 7, 6, 5, 4]
    for (const [i, d] of days.entries()) await write(`t${i}`, [line(`t${i}`, d, 1, `word one in t${i}`), line(`t${i}`, d, 2, `word two in t${i}`)])
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    for (;;) {
      const r = await searchAllThreads(home, BOT, { q: 'word', budgetBytes: 1, cursor })
      pages++
      seen.push(...ids(r))
      expect(r.threads).toBe(1) // always one thread, then the budget is spent
      if (!r.more) break
      expect(r.searchedBack).not.toBeNull()
      cursor = r.cursor!
    }
    expect(pages).toBe(6)
    expect(seen.length).toBe(12)
    expect(new Set(seen).size).toBe(12)
    expect(seen).toEqual(['t0-2', 't0-1', 't1-2', 't1-1', 't2-2', 't2-1', 't3-2', 't3-1', 't4-2', 't4-1', 't5-2', 't5-1'])
  })

  test('the time budget stops too (a clock that has run out)', async () => {
    await write('a', [line('a', 9, 1, 'word')])
    await write('b', [line('b', 8, 1, 'word')])
    let t = 0
    const r = await searchAllThreads(home, BOT, { q: 'word', budgetMs: 10, now: () => (t += 100) })
    expect(ids(r)).toEqual(['a-1'])
    expect(r.more).toBe(true)
    const rest = await searchAllThreads(home, BOT, { q: 'word', cursor: r.cursor! })
    expect(ids(rest)).toEqual(['b-1'])
    expect(rest.more).toBe(false)
  })

  test('a full page cuts inside a thread and resumes after its last hit', async () => {
    await write('big', Array.from({ length: 7 }, (_, i) => line('big', 9, i + 1, `hit ${i + 1}`)))
    await write('small', [line('small', 3, 1, 'hit small')])
    const seen: string[] = []
    let cursor: string | undefined
    for (let i = 0; i < 10; i++) {
      const r = await searchAllThreads(home, BOT, { q: 'hit', limit: 3, cursor })
      seen.push(...ids(r))
      if (!r.more) break
      cursor = r.cursor!
    }
    expect(seen).toEqual(['big-7', 'big-6', 'big-5', 'big-4', 'big-3', 'big-2', 'big-1', 'small-1'])
  })

  test('the last hit of a page is deleted before the next one: the rest of the thread is still searched', async () => {
    const all = Array.from({ length: 5 }, (_, i) => line('big', 9, i + 1, `hit ${i + 1}`))
    await write('big', all)
    const first = await searchAllThreads(home, BOT, { q: 'hit', limit: 2 })
    expect(ids(first)).toEqual(['big-5', 'big-4'])
    await write('big', [...all, JSON.stringify({ kind: 'delete', target: 'big-4', ts: '2026-11-10T00:00:00.000Z' })])
    expect(ids(await searchAllThreads(home, BOT, { q: 'hit', cursor: first.cursor! }))).toEqual(['big-3', 'big-2', 'big-1'])
  })

  test('a thread cut exactly at its end goes on to the next thread without a repeat', async () => {
    await write('a', [line('a', 9, 1, 'hit a1'), line('a', 9, 2, 'hit a2')])
    await write('b', [line('b', 5, 1, 'hit b1')])
    const first = await searchAllThreads(home, BOT, { q: 'hit', limit: 2 })
    expect(ids(first)).toEqual(['a-2', 'a-1'])
    expect(first.more).toBe(true)
    expect(ids(await searchAllThreads(home, BOT, { q: 'hit', limit: 2, cursor: first.cursor! }))).toEqual(['b-1'])
  })

  test('a bad cursor is refused; a deleted thread is gone; a deleted message is not found', async () => {
    await write('main', [line('main', 1, 1, 'keep word'), line('main', 1, 2, 'gone word'), JSON.stringify({ kind: 'delete', target: 'main-2', ts: '2026-11-02T00:00:00.000Z' })])
    await write('old', [line('old', 1, 1, 'word old')])
    await rm(threadPath(home, BOT, 'old'))
    expect(ids(await searchAllThreads(home, BOT, { q: 'word' }))).toEqual(['main-1'])
    await expect(searchAllThreads(home, BOT, { q: 'word', cursor: '!!not a cursor' })).rejects.toThrow('bad cursor')
  })

  test('allow: a refused thread is never read, so it gives no hit, title or count', async () => {
    await write('mine', [line('mine', 2, 1, 'secret word')])
    await write('theirs', [line('theirs', 9, 1, 'secret word')])
    const r = await searchAllThreads(home, BOT, { q: 'secret', allow: t => t === 'mine' })
    expect(ids(r)).toEqual(['mine-1'])
    expect(r.threads).toBe(1)
    expect(JSON.stringify(r)).not.toContain('theirs')
  })
})

describe('GET /api/chat/<bot>/search, by reader', () => {
  const ask = async (ctx: object, qs: string, method = 'GET') => {
    const url = new URL(`http://h/api/chat/${BOT}/search${qs}`)
    const o = { seeyouraiHome: home, botsDir: join(home, 'bots'), remote: {} as never }
    return (await chatRoutes(new Request(url.href, { method }), url, ctx as never, o))!
  }
  const seed = async () => {
    await write('main', [line('main', 1, 1, 'owner word')])
    await write(`${PERSON}`, [line(PERSON, 2, 1, 'person word')])
    await write(`${PERSON}-abcd1234`, [line(`${PERSON}-abcd1234`, 3, 1, 'person other word')])
    await write('per_bbbbbbbbbbbbbbbbbbbbbbbbbb', [line('x', 9, 1, 'another person word')])
  }
  const person = { id: PERSON, agents: [BOT] }

  test('an owner sees every thread; hits say the thread and its title', async () => {
    await seed()
    const body = (await (await ask({ via: 'session' }, '?q=word')).json()) as { hits: { thread: string; title: string }[]; more: boolean }
    expect(body.hits.map(h => h.thread).sort()).toEqual(['main', 'per_bbbbbbbbbbbbbbbbbbbbbbbbbb', PERSON, `${PERSON}-abcd1234`].sort())
    expect(body.hits.every(h => h.title.length > 0)).toBe(true)
  })

  test('a Chat-only device reads what the owner reads (the chat API is open to it)', async () => {
    await seed()
    const res = await ask({ via: 'session', scope: 'chat' }, '?q=word')
    expect(res.status).toBe(200)
    expect(((await res.json()) as { hits: unknown[] }).hits.length).toBe(4)
  })

  test('a member gets only their own threads: no hit, title or count from another', async () => {
    await seed()
    const res = await ask({ via: 'session', scope: 'member', person }, '?q=word')
    expect(res.status).toBe(200)
    const text = JSON.stringify(await res.json())
    const body = JSON.parse(text) as { hits: { thread: string }[] }
    expect(body.hits.map(h => h.thread).sort()).toEqual([PERSON, `${PERSON}-abcd1234`].sort())
    expect(text).not.toContain('owner word')
    expect(text).not.toContain('another person')
    expect(text).not.toContain('per_bbbb')
  })

  test('a member with no threads of their own gets nothing, and cannot ask for another agent', async () => {
    await seed()
    const other = { id: 'per_cccccccccccccccccccccccccc', agents: [BOT] }
    expect(((await (await ask({ via: 'session', scope: 'member', person: other }, '?q=word')).json()) as { hits: unknown[] }).hits).toEqual([])
    expect(memberAllows({ personId: person.id, agents: person.agents }, 'GET', new URL(`http://h/api/chat/${BOT}/search?q=a`))).toBe(true)
    expect(memberAllows({ personId: person.id, agents: person.agents }, 'GET', new URL('http://h/api/chat/otherbot/search?q=a'))).toBe(false)
    expect(memberAllows({ personId: person.id, agents: person.agents }, 'GET', new URL('http://h/api/chat/helperbot%40demo-host/search?q=a'))).toBe(false)
    expect(memberAllows({ personId: person.id, agents: person.agents }, 'POST', new URL(`http://h/api/chat/${BOT}/search?q=a`))).toBe(false)
  })

  test('POST is refused, a bad cursor is a 400', async () => {
    await seed()
    expect((await ask({ via: 'session' }, '?q=word', 'POST')).status).toBe(405)
    expect((await ask({ via: 'session' }, '?q=word&cursor=zz')).status).toBe(400)
  })
})

describe('the page words', () => {
  test('searched-back note and date', () => {
    expect(reachNoteAll(false, '2026-11-03T00:00:00Z')).toBeNull()
    expect(reachNoteAll(true, null)).toBe('Showing the newest matches.')
    expect(reachNoteAll(true, '2026-11-03T12:00:00Z', new Date('2026-12-01T00:00:00Z'))).toBe('Searched back to Nov 3.')
    expect(backLabel('2025-11-03T12:00:00Z', new Date('2026-12-01T00:00:00Z'))).toBe('Nov 3, 2025')
    expect(backLabel('nonsense')).toBe('')
  })
})

describe('an agent on another computer', () => {
  test('search across threads is not relayed: a 404 and the other computer is never asked', async () => {
    const asked: string[] = []
    const peer: RemotePeer = { name: 'demo-host', ip: '127.0.0.1', port: 1, reachable: true, bots: [{ name: 'weatherbot', status: 'RUNNING' }] }
    const proxy = createRemoteChatProxy({ resolvePeer: async h => findPeer(h, [peer]), fetch: async u => { asked.push(String(u)); return Response.json({}) } })
    const url = new URL('http://this-host/api/chat/weatherbot%40demo-host/search?q=hello')
    const res = await proxy.handle(new Request(url.href), url, { bot: 'weatherbot', host: 'demo-host', address: 'weatherbot@demo-host' }, 'search')
    expect(res.status).toBe(404)
    expect(((await res.json()) as { error: string }).error).toContain('not available')
    expect(asked).toEqual([])
  })
})
