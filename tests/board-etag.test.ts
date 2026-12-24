// An open chat polls its agent's board: GET /api/bot/<name>/board answers 304 while nothing it shows
// changed, and the page then keeps the board it has (api.ts, shared-poll.ts).

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, readdir, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boardRoutes, type BoardOpts } from '../src/board/routes.ts'
import { appendUsage } from '../src/board/usage.ts'
import { mkdtemp } from './tmp'

// By a path worked out here: the page's code is checked by its own tsconfig, not this one's.
const ui = (f: string) => import(`../src/ui/${f}`)
const { api } = (await ui('api.ts')) as { api: { board(bot: string): Promise<object> } }
interface Store { subscribe(key: string, read: () => Promise<object>, everyMs: number, told: () => void): () => void; get(key: string): { data: object | null; error: string | null }; reload(key: string): void }
const { createPollStore } = (await ui('shared-poll.ts')) as { createPollStore: (page: () => undefined, timers: { setInterval: () => number; clearInterval: () => void }) => Store }

const NOW = new Date(2026, 11, 5, 10, 30)
const owner = { access: 'full', via: 'session', scope: 'owner' }

async function machine(fn: (m: { tasks: string; board: string; get: (etag?: string, ctx?: object) => Promise<Response>; add: (title: string) => Promise<void> }) => Promise<void>) {
  const home = await mkdtemp(join(tmpdir(), 'syai-board-etag-'))
  const dir = join(home, 'folders', 'helperbot')
  await mkdir(join(home, 'bots'), { recursive: true })
  await mkdir(dir, { recursive: true })
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n`)
  const o: BoardOpts = { seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: async () => false, now: () => NOW, tell: async () => {} }
  const url = 'http://x/api/bot/helperbot/board'
  const call = async (init: RequestInit, ctx: object) => (await boardRoutes(new Request(url, init), new URL(url), ctx as never, o))!
  const add = async (title: string) => { expect((await call({ method: 'POST', body: JSON.stringify({ action: 'add', title }) }, owner)).status).toBe(200) }
  const board = join(dir, 'backlog')
  try {
    await add('Pick a paint colour')
    await add('Order the paint')
    await fn({ tasks: join(board, 'tasks'), board, add, get: (etag, ctx = owner) => call(etag ? { headers: { 'if-none-match': etag } } : {}, ctx) })
  } finally { await rm(home, { recursive: true, force: true }) }
}

const tagOf = (r: Response) => r.headers.get('etag')!

describe('the board ETag', () => {
  test('nothing changed: 304 with no body, private', async () => {
    await machine(async m => {
      const first = await m.get()
      expect(first.status).toBe(200)
      expect(first.headers.get('cache-control')).toBe('private, no-store')
      const again = await m.get(tagOf(first))
      expect([again.status, await again.text(), tagOf(again)]).toEqual([304, '', tagOf(first)])
    })
  })

  test('every kind of change gives a new tag and the new board', async () => {
    await machine(async m => {
      const seen = new Set([tagOf(await m.get())])
      let last = [...seen][0]!
      const changed = async (what: string, change: () => Promise<unknown>) => {
        await change()
        const r = await m.get(last)
        expect([what, r.status]).toEqual([what, 200])
        expect([what, seen.has(tagOf(r))]).toEqual([what, false])
        seen.add(last = tagOf(r))
        return await r.json() as { tasks: { title: string }[] }
      }
      const files = async () => (await readdir(m.tasks)).sort()
      const file = join(m.tasks, (await files())[0]!)
      const edit = (title: string) => async () => writeFile(file, (await Bun.file(file).text()).replace(/^title: .*$/m, `title: ${title}`))
      // Two edits of the same size, one right after the other.
      expect((await changed('edited', edit('Aaaa'))).tasks.map(t => t.title)).toContain('Aaaa')
      expect((await changed('edited again at once', edit('Bbbb'))).tasks.map(t => t.title)).toContain('Bbbb')
      // Two edits within one second that keep the size and the whole second of the modified time.
      const at = (ms: number) => utimes(file, new Date(NOW.getTime() + ms), new Date(NOW.getTime() + ms))
      await changed('touched', () => at(100))
      await changed('same second', async () => { await edit('Cccc')(); await at(200) })
      expect((await changed('new', () => m.add('Buy brushes'))).tasks).toHaveLength(3)
      await changed('renamed', () => rename(file, join(m.tasks, 'help-1 - Renamed.md')))
      expect((await changed('deleted', () => rm(join(m.tasks, 'help-1 - Renamed.md')))).tasks).toHaveLength(2)
      await changed('config', () => writeFile(join(m.board, 'config.yml'), 'task_prefix: help\nstatuses: ["To Do", "Waiting", "Done"]\n'))
      await changed('idea', async () => { await mkdir(join(m.board, 'drafts'), { recursive: true }); await writeFile(join(m.board, 'drafts', 'draft-1 - Tiles.md'), '---\nid: draft-1\ntitle: Tiles\nstatus: Draft\n---\n') })
      await changed('usage', () => appendUsage(join(m.board, '..'), { key: 'job:j1', card: 'HELP-2', agent: 'helperbot', kind: 'job', at: NOW.toISOString(), model: null, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.1 }))
    })
  })

  test('another viewer never matches, and one who may not read is refused whatever it sends', async () => {
    await machine(async m => {
      const mine = tagOf(await m.get())
      for (const ctx of [{ access: 'full', via: 'session', scope: 'full' }, { access: 'full', via: 'session', scope: 'member', person: { id: 'p1', name: 'Alex', agents: ['helperbot'] } }, { access: 'host', via: 'host', host: { name: 'demo-host', chat: true } }]) {
        const r = await m.get(mine, ctx)
        expect(r.status).toBe(200)
        expect(tagOf(r)).not.toBe(mine)
      }
      expect((await m.get(mine, { access: 'host', via: 'host', host: { name: 'demo-host', chat: false } })).status).toBe(403)
    })
  })
})

describe('the page', () => {
  const realFetch = globalThis.fetch
  afterEach(() => { globalThis.fetch = realFetch })

  test('sends the tag it has and gets the same board back on a 304', async () => {
    const asked: (string | null)[] = []
    let version = 'a'
    globalThis.fetch = (async (_path: string, init?: RequestInit) => {
      const tag = new Headers(init?.headers).get('if-none-match')
      asked.push(tag)
      const etag = `W/"${version}"`
      return tag === etag ? new Response(null, { status: 304, headers: { etag } }) : Response.json({ bot: 'helperbot', version }, { headers: { etag } })
    }) as unknown as typeof fetch
    const first = await api.board('helperbot')
    expect(await api.board('helperbot')).toBe(first)
    // Two reads at once, as the chat and the Board tab may make.
    const both = await Promise.all([api.board('helperbot'), api.board('helperbot')])
    expect(both.every(b => b === first)).toBe(true)
    version = 'b'
    const next = await api.board('helperbot')
    expect(next).not.toBe(first)
    expect((next as { version: string }).version).toBe('b')
    expect(asked).toEqual([null, 'W/"a"', 'W/"a"', 'W/"a"'])
  })

  test('the shared poll tells its readers only when the answer is a new one, or ends a failure', async () => {
    const store = createPollStore(() => undefined, { setInterval: () => 1, clearInterval: () => {} })
    let answer: () => Promise<object> = async () => board
    const board = { tasks: [] }
    let told = 0
    const stop = store.subscribe('board:helperbot', () => answer(), 30_000, () => told++)
    const read = async () => { store.reload('board:helperbot'); await Bun.sleep(0) }
    await Bun.sleep(0)
    expect(told).toBe(1)
    const snap = store.get('board:helperbot')
    await read()
    expect(told).toBe(1)
    expect(store.get('board:helperbot')).toBe(snap)
    answer = async () => { throw new Error('offline') }
    await read()
    answer = async () => board
    await read()
    expect(told).toBe(3)
    expect(store.get('board:helperbot').error).toBeNull()
    answer = async () => ({ tasks: [] })
    await read()
    expect(told).toBe(4)
    stop()
  })
})
