// The work queue: GET /api/board/work (this computer's bots, the other computers' beside them),
// the order and numbers of the Queue, the caps, and a peer that is slow, old, broken or hostile.

import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boardRoutes, type BoardOpts } from '../src/commands/board-routes.ts'
import { changeBoard } from '../src/lib/bot/board.ts'
import { createPeerWork, MAX_TITLES, parsePeerWork } from '../src/lib/bot/board-work.ts'
import { hostRoute } from '../src/lib/access/host-credential.ts'

const NOW = new Date(2026, 11, 5, 10, 30)
const peer = (name: string, ip: string) => ({ name, ip, port: 4300, reachable: true, self: false, bots: [] })
const demo = peer('examplebox', '100.64.0.7')

type Body = { bots: any[]; remote?: any[]; hosts?: any[] }

async function machine(fn: (m: { dir: (b: string) => string; add: (b: string, title: string, o?: object) => Promise<void>; call: (path: string, access?: string, remote?: BoardOpts['remote']) => Promise<Response> }) => Promise<void>) {
  const home = await mkdtemp(join(tmpdir(), 'syai-board-work-'))
  await mkdir(join(home, 'bots'), { recursive: true })
  const dir = (b: string) => join(home, 'folders', b)
  for (const b of ['helperbot', 'notesbot']) {
    await mkdir(dir(b), { recursive: true })
    await writeFile(join(home, 'bots', `${b}.env`), `BOT_DIR=${dir(b)}\nBOT_CMD=true\n`)
  }
  const add = async (b: string, title: string, o: object = {}) => { await changeBoard(dir(b), { action: 'add', title, ...o } as never, NOW) }
  const call = async (path: string, access?: string, remote?: BoardOpts['remote']) => {
    const req = new Request(`http://x${path}`)
    const o: BoardOpts = { seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: async () => false, now: () => NOW, remote }
    return (await boardRoutes(req, new URL(req.url), { access: access as never }, o)) ?? new Response('not mine', { status: 599 })
  }
  try { await fn({ dir, add, call }) } finally { await rm(home, { recursive: true, force: true }) }
}

describe('this computer', () => {
  test('Now is In Progress, Queue is To Do in queue order, numbered from 1; Done is neither', async () => {
    await machine(async ({ add, call, dir }) => {
      await add('helperbot', 'First added')
      await add('helperbot', 'Second added')
      await add('helperbot', 'Third added, high priority', { priority: 'high' })
      await add('helperbot', 'Working now')
      await add('helperbot', 'Finished')
      await changeBoard(dir('helperbot'), { action: 'move', id: 'TASK-4', status: 'In Progress' }, NOW)
      await changeBoard(dir('helperbot'), { action: 'move', id: 'TASK-5', status: 'Done' }, NOW)
      // put the second task first (a place chosen by hand beats priority, as on the Board)
      await changeBoard(dir('helperbot'), { action: 'move', id: 'TASK-2', status: 'To Do', index: 0 }, NOW)
      const r = await call('/api/board/work')
      expect(r.status).toBe(200)
      const body = (await r.json()) as Body
      const h = body.bots.find(b => b.bot === 'helperbot')
      expect(h.now).toEqual([{ id: 'TASK-4', title: 'Working now' }])
      expect(h.queue.map((q: any) => [q.position, q.title])).toEqual([[1, 'Second added'], [2, 'First added'], [3, 'Third added, high priority']])
      expect(h.counts).toEqual({ now: 1, queue: 3 })
      expect(body.bots.find(b => b.bot === 'notesbot')).toEqual({ bot: 'notesbot', now: [], queue: [], counts: { now: 0, queue: 0 } })
      expect(body.remote).toBeUndefined()
    })
  })

  test('titles stop at the cap, the counts stay true', async () => {
    await machine(async ({ add, call }) => {
      for (let i = 1; i <= MAX_TITLES + 5; i++) await add('notesbot', `Job ${i}`)
      const h = ((await (await call('/api/board/work')).json()) as Body).bots.find(b => b.bot === 'notesbot')
      expect(h.queue).toHaveLength(MAX_TITLES)
      expect(h.queue[MAX_TITLES - 1].position).toBe(MAX_TITLES)
      expect(h.counts.queue).toBe(MAX_TITLES + 5)
    })
  })

  test('a device without full access is refused; a listed computer may ask local=1 and nothing wider', async () => {
    await machine(async ({ call }) => {
      expect((await call('/api/board/work', 'login')).status).toBe(403)
      expect((await call('/api/board/work', 'host')).status).toBe(403)
      expect((await call('/api/board/work?local=1', 'host')).status).toBe(200)
    })
    const r = (q: string, m = 'GET') => hostRoute(m, new URL(`http://x/api/board/work${q}`))
    expect(r('?local=1')).toBe('describe')
    expect([r(''), r('?fleet=1'), r('?local=1', 'POST')]).toEqual([null, null, null])
  })
})

describe('other computers', () => {
  const theirs = { bots: [{ bot: 'remotebot', now: [{ id: 'TASK-1', title: 'Their job' }], queue: [{ id: 'TASK-2', title: 'Next', position: 9 }, { id: 'TASK-3', title: 'After' }], counts: { now: 1, queue: 2 } }] }

  test('merged beside ours, labelled by computer, positions counted here; local=1 never asks them', async () => {
    await machine(async ({ add, call }) => {
      await add('helperbot', 'Ours')
      const seen: string[] = []
      const remote = { work: createPeerWork({ peers: async () => [demo], fetch: async url => { seen.push(url); return Response.json(theirs) } }) }
      const body = (await (await call('/api/board/work', undefined, remote)).json()) as Body
      expect(body.remote).toEqual([{ host: 'examplebox', bot: 'remotebot', now: [{ id: 'TASK-1', title: 'Their job' }], queue: [{ id: 'TASK-2', title: 'Next', position: 1 }, { id: 'TASK-3', title: 'After', position: 2 }], counts: { now: 1, queue: 2 } }])
      expect(body.hosts).toEqual([{ host: 'examplebox', reachable: true }])
      expect(body.bots.map(b => b.bot)).toEqual(['helperbot', 'notesbot'])
      expect(seen).toEqual(['http://100.64.0.7:4300/api/board/work?local=1'])
      await call('/api/board/work?local=1', undefined, remote)
      expect(seen).toHaveLength(1)
    })
  })

  test('slow, old and broken peers are named and skipped; the answering one and our own bots still arrive', async () => {
    const work = createPeerWork({
      peers: async () => [peer('slow-box', '100.64.0.9'), peer('old-box', '100.64.0.10'), peer('odd-box', '100.64.0.11'), demo, { ...peer('gone-box', '100.64.0.12'), reachable: false }, { ...peer('self-box', '100.64.0.13'), self: true }],
      fetch: async url => {
        if (url.includes('100.64.0.9')) throw Object.assign(new Error('aborted'), { name: 'TimeoutError' })
        if (url.includes('100.64.0.10')) return new Response('{"error":"nope"}', { status: 404 })
        if (url.includes('100.64.0.11')) return new Response('not json')
        return Response.json(theirs)
      },
    })
    const r = await work.get()
    expect(r.bots.map(b => b.bot)).toEqual(['remotebot'])
    expect(r.hosts).toEqual([
      { host: 'slow-box', reachable: false, error: 'did not answer in time' },
      { host: 'old-box', reachable: false, error: 'does not share its work queue (older version?)' },
      { host: 'odd-box', reachable: false, error: 'does not share its work queue (older version?)' },
      { host: 'examplebox', reachable: true },
    ])
  })

  test('the call is time-boxed with an abort signal, and a failed discovery gives nothing', async () => {
    let signal: AbortSignal | undefined
    await createPeerWork({ peers: async () => [demo], timeoutMs: 1234, fetch: async (_u, init) => { signal = init?.signal ?? undefined; return Response.json({ bots: [] }) } }).get()
    expect(signal).toBeDefined()
    expect(await createPeerWork({ peers: async () => { throw new Error('no tailscale') } }).get()).toEqual({ bots: [], hosts: [] })
  })

  test('hostile text: shapes checked, text capped, controls and non-strings dropped, no bot name with an @', () => {
    const long = 'x'.repeat(5000)
    const out = parsePeerWork({
      bots: [
        'junk', null, { bot: 'x@evil', now: [{ id: 'a', title: 'b' }], counts: { now: 1, queue: 0 } },
        { bot: '../etc', now: [{ id: 'a', title: 'b' }], counts: { now: 1, queue: 0 } },
        { bot: 'oddbot', now: [{ id: 7, title: long }, { title: 12 }, null, { title: 'a\u0000b\nc‮' }, { title: '   ' }],
          queue: Array.from({ length: 500 }, (_, i) => ({ id: `T${i}`, title: `t${i}`, position: -3 })),
          counts: { now: -5, queue: 'lots' } },
        { bot: 'bigbot', now: [], queue: [{ title: 'q' }], counts: { now: 1e12, queue: 1.5 } },
        { bot: 'quietbot', now: [], queue: [], counts: { now: 0, queue: 0 } },
      ],
    }, 'examplebox')!
    expect(out.map(b => b.bot)).toEqual(['oddbot', 'bigbot'])
    const odd = out[0]!
    expect(odd.now.map(n => n.title.length)).toEqual([200, 'a b c'.length])
    expect(odd.now[0]!.id).toBe('')
    expect(odd.now[1]!.title).toBe('a b c')
    expect(odd.queue).toHaveLength(MAX_TITLES)
    expect(odd.queue.map(q => q.position)).toEqual(Array.from({ length: MAX_TITLES }, (_, i) => i + 1))
    expect(odd.counts).toEqual({ now: 2, queue: MAX_TITLES })
    expect(out[1]!.counts).toEqual({ now: 1_000_000, queue: 1 })
    expect(parsePeerWork({ bots: 'x' }, 'h')).toBeNull()
    expect(parsePeerWork(null, 'h')).toBeNull()
  })
})
