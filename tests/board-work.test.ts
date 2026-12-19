// The work queue: GET /api/board/work (this computer's bots, the other computers' beside them),
// the order and numbers of the Queue, the caps, and a peer that is slow, old, broken or hostile.

import { describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boardRoutes, type BoardOpts } from '../src/commands/board-routes.ts'
import { changeBoard } from '../src/lib/bot/board.ts'
import { waitingOnHuman } from '../src/lib/bot/board.ts'
import { workOf, createPeerWork, MAX_DONE, MAX_TITLES, parsePeerWork } from '../src/lib/bot/board-work.ts'
import { hostRoute } from '../src/lib/access/host-credential.ts'
import { mkdtemp } from './tmp'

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
      expect(h.queue.map((q: any) => [q.position, q.title, q.priority])).toEqual([[1, 'Second added', undefined], [2, 'First added', undefined], [3, 'Third added, high priority', 'high']])
      expect(h.counts).toEqual({ now: 1, queue: 3, done: 1 })
      expect(h.done).toEqual([{ id: 'TASK-5', title: 'Finished', updated: expect.any(String) }])
      expect(body.bots.find(b => b.bot === 'notesbot')).toEqual({ bot: 'notesbot', now: [], queue: [], done: [], counts: { now: 0, queue: 0, done: 0 } })
      expect(body.remote).toBeUndefined()
    })
  })

  test('a card for the person says so, and the newest finished cards come first, capped', async () => {
    await machine(async ({ add, call, dir }) => {
      await add('helperbot', 'Pick one', { assignee: ['@human'], priority: 'medium' })
      for (let i = 1; i <= MAX_DONE + 2; i++) await add('helperbot', `Done ${i}`)
      for (let i = 1; i <= MAX_DONE + 2; i++) await changeBoard(dir('helperbot'), { action: 'move', id: `TASK-${i + 1}`, status: 'Done' }, new Date(NOW.getTime() + i * 60_000))
      const h = ((await (await call('/api/board/work')).json()) as Body).bots.find(b => b.bot === 'helperbot')
      expect(h.queue).toEqual([{ id: 'TASK-1', title: 'Pick one', priority: 'medium', waiting: true, position: 1 }])
      expect(h.done).toHaveLength(MAX_DONE)
      expect(h.done[0].title).toBe(`Done ${MAX_DONE + 2}`)
      expect(h.counts.done).toBe(MAX_DONE + 2)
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

  test('a newer peer: priority, waiting and finished cards are read, checked and capped; an older one has none of them', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ id: `T-${i}`, title: `Done ${i}`, updated: i === 0 ? 'y'.repeat(500) : '2026-12-05 10:00' }))
    const [b] = parsePeerWork({ bots: [{
      bot: 'newbot',
      now: [{ id: 'T-1', title: 'A', priority: 'urgent!' }, { id: 'T-2', title: 'B', priority: 'high', waiting: true }, { id: 'T-3', title: 'C', waiting: 'yes' }],
      queue: [], done: many, counts: { now: 3, queue: 0, done: 40 },
    }] }, 'examplebox')!
    expect(b!.now).toEqual([{ id: 'T-1', title: 'A' }, { id: 'T-2', title: 'B', priority: 'high', waiting: true }, { id: 'T-3', title: 'C' }])
    expect(b!.done).toHaveLength(MAX_DONE)
    expect(b!.done![0]!.updated).toHaveLength(40)
    expect(b!.counts.done).toBe(40)
    const [old] = parsePeerWork({ bots: [{ bot: 'oldbot', now: [{ id: 'T-1', title: 'A' }], queue: [], counts: { now: 1, queue: 0 } }] }, 'examplebox')!
    expect(old!.done).toBeUndefined()
    expect(old!.counts).toEqual({ now: 1, queue: 0 })
    // A bot with only finished cards still arrives (the Board view's Done lane).
    expect(parsePeerWork({ bots: [{ bot: 'idlebot', now: [], queue: [], done: [{ id: 'T-9', title: 'Z' }], counts: { now: 0, queue: 0, done: 1 } }] }, 'h')!.map(x => x.bot)).toEqual(['idlebot'])
  })
})

describe('a card labelled needs-you', () => {
  test('is waiting on you in the work read, like one assigned to the person', () => {
    const t = (id: string, o: object) => ({ id, title: id, status: 'To Do', assignee: ['@helperbot'], labels: [] as string[], dependencies: [], created: '', updated: '', description: '', notes: '', comments: [], ...o })
    const w = workOf('helperbot', { exists: true, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done', tasks: [t('T-1', { labels: ['needs-you'] }), t('T-2', {}), t('T-3', { assignee: ['@human'] })] })
    expect(w.queue.map(q => q.waiting)).toEqual([true, undefined, true])
  })
})

describe('how many wait on the person', () => {
  const card = (id: string, o: object = {}) => ({ id, title: id, status: 'To Do', assignee: [], labels: [], dependencies: [], ...o }) as unknown as Parameters<typeof workOf>[1]['tasks'][number]
  const board = (tasks: ReturnType<typeof card>[]) => ({ exists: true, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done', tasks })
  test('every open one is counted, past the listed titles; the same number the waiting list has', () => {
    const b = board([...Array.from({ length: MAX_TITLES + 5 }, (_, i) => card(`T-${i}`, { assignee: ['@human'] })), card('D-1', { assignee: ['@human'], status: 'Done' }), card('M-1')])
    const w = workOf('helperbot', b)
    expect(w.queue).toHaveLength(MAX_TITLES)
    expect(w.counts.waiting).toBe(MAX_TITLES + 5)
    expect(w.counts.waiting).toBe(waitingOnHuman([{ bot: 'helperbot', board: b }]).length)
    expect(workOf('helperbot', board([card('M-1')])).counts).toEqual({ now: 0, queue: 1, done: 0 })
  })
  test('a peer: its count is checked, and never below what it listed', () => {
    const of = (waiting: unknown) => parsePeerWork({ bots: [{ bot: 'newbot', now: [{ id: 'T-1', title: 'A', waiting: true }], queue: [], counts: { now: 1, queue: 0, waiting } }] }, 'examplebox')![0]!.counts.waiting
    expect([of(7), of(undefined), of('lots'), of(-3), of(0)]).toEqual([7, 1, 1, 1, 1])
  })
})
