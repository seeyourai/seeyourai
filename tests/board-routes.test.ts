// The board's routes: read a bot's backlog/, change it, mail the bot one line, list what waits on the person.

import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boardRoutes, type BoardOpts } from '../src/commands/board-routes.ts'
import { messageBot } from '../src/commands/mail.ts'

const NOW = new Date(2026, 11, 5, 10, 30)

async function machine(fn: (m: { home: string; dir: (b: string) => string; told: [string, string][]; call: (method: string, path: string, body?: unknown, access?: string) => Promise<Response> }) => Promise<void>) {
  const home = await mkdtemp(join(tmpdir(), 'syai-board-routes-'))
  await mkdir(join(home, 'bots'), { recursive: true })
  const dir = (b: string) => join(home, 'folders', b)
  for (const b of ['helperbot', 'researchbot']) {
    await mkdir(dir(b), { recursive: true })
    await writeFile(join(home, 'bots', `${b}.env`), `BOT_DIR=${dir(b)}\nBOT_CMD=true\n`)
  }
  const told: [string, string][] = []
  const o: BoardOpts = { seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: async () => false, now: () => NOW, tell: async (b, t) => { told.push([b, t]) } }
  const call = async (method: string, path: string, body?: unknown, access?: string) => {
    const req = new Request(`http://x${path}`, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) })
    return (await boardRoutes(req, new URL(req.url), { access: access as never }, o)) ?? new Response('not mine', { status: 599 })
  }
  try { await fn({ home, dir, told, call }) } finally { await rm(home, { recursive: true, force: true }) }
}

describe('the board routes', () => {
  test('a bot with no board: the empty one, and reading creates nothing', async () => {
    await machine(async ({ call, dir }) => {
      const r = await call('GET', '/api/bot/helperbot/board')
      expect(r.status).toBe(200)
      expect(await r.json()).toEqual({ bot: 'helperbot', exists: false, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done', tasks: [], ideas: [] })
      expect(await readdir(dir('helperbot'))).toEqual([])
    })
  })
  test('a change is written, answered with the whole board, and told to the bot in one line', async () => {
    await machine(async ({ call, dir, told }) => {
      const a = await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'Pick a paint colour', assignee: ['@human'] })
      expect(a.status).toBe(200)
      const added = await a.json() as { ok: boolean; mailed: boolean; tasks: { id: string; status: string }[] }
      expect(added).toMatchObject({ ok: true, mailed: true, tasks: [{ id: 'TASK-1', status: 'To Do' }] })
      expect(await readdir(join(dir('helperbot'), 'backlog', 'tasks'))).toEqual(['task-1 - Pick-a-paint-colour.md'])
      const m = await (await call('POST', '/api/bot/helperbot/board', { action: 'move', id: 'TASK-1', status: 'In Progress' })).json() as { tasks: { status: string }[] }
      expect(m.tasks[0]!.status).toBe('In Progress')
      expect(told).toEqual([
        ['helperbot', 'The board changed: the human added TASK-1 "Pick a paint colour" to To Do, assigned to @human. The board is in backlog/.'],
        ['helperbot', 'The board changed: the human moved "Pick a paint colour" (TASK-1) from To Do to In Progress. The board is in backlog/.'],
      ])
      // a reorder says nothing
      await call('POST', '/api/bot/helperbot/board', { action: 'move', id: 'TASK-1', status: 'In Progress', index: 0 })
      expect(told).toHaveLength(2)
    })
  })
  test('ideas: note one, accept it, send it back; each is told to the bot in one line, and the answer carries the ideas', async () => {
    await machine(async ({ call, dir, told }) => {
      const post = async (body: unknown) => (await call('POST', '/api/bot/helperbot/board', body)).json() as Promise<{ tasks: { id: string }[]; ideas: { id: string }[]; mailed: boolean }>
      const a = await post({ action: 'idea', title: 'Try a rain sensor' })
      expect(a).toMatchObject({ mailed: true, ideas: [{ id: 'DRAFT-1' }], tasks: [] })
      expect(await readdir(join(dir('helperbot'), 'backlog', 'drafts'))).toEqual(['draft-1 - Try-a-rain-sensor.md'])
      const b = await post({ action: 'accept', id: 'DRAFT-1' })
      expect(b).toMatchObject({ ideas: [], tasks: [{ id: 'TASK-1' }] })
      const c = await post({ action: 'sendback', id: 'TASK-1' })
      expect(c).toMatchObject({ ideas: [{ id: 'DRAFT-1' }], tasks: [] })
      expect(told.map(t => t[1])).toEqual([
        'The board changed: the human noted an idea DRAFT-1 "Try a rain sensor". The board is in backlog/.',
        'The board changed: the human accepted the idea DRAFT-1 "Try a rain sensor" into the queue as TASK-1. The board is in backlog/.',
        'The board changed: the human sent "Try a rain sensor" (TASK-1) back to ideas as DRAFT-1. The board is in backlog/.',
      ])
      expect((await call('POST', '/api/bot/helperbot/board', { action: 'accept', id: 'DRAFT-9' })).status).toBe(404)
      expect((await call('POST', '/api/bot/helperbot/board', { action: 'idea', title: ' ' })).status).toBe(400)
    })
  })
  test('the change is kept when the mail cannot be delivered, and the answer says so', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-board-routes-'))
    try {
      await mkdir(join(home, 'bots'), { recursive: true })
      await mkdir(join(home, 'folders', 'helperbot'), { recursive: true })
      await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${join(home, 'folders', 'helperbot')}\nBOT_CMD=true\n`)
      const o = { seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: async () => false, now: () => NOW, tell: async () => { throw new Error('no inbox') } }
      const req = new Request('http://x/api/bot/helperbot/board', { method: 'POST', body: JSON.stringify({ action: 'add', title: 'A' }) })
      const r = await boardRoutes(req, new URL(req.url), {}, o)
      expect(await r!.json()).toMatchObject({ ok: true, mailed: false, tasks: [{ id: 'TASK-1' }] })
    } finally { await rm(home, { recursive: true, force: true }) }
  })
  test('the mail really goes from the dashboard, to the bot, with no hidden reply', async () => {
    await machine(async ({ home }) => {
      await messageBot(home, join(home, 'bots'), 'helperbot', 'The board changed: x', { from: 'dashboard', subject: 'Board update' })
      const [f] = await readdir(join(home, 'mail', 'helperbot', 'inbox'))
      const rec = JSON.parse(await Bun.file(join(home, 'mail', 'helperbot', 'inbox', f!)).text())
      expect(rec).toMatchObject({ from: 'dashboard', to: 'helperbot', subject: 'Board update' })
    })
  })
  test('refusals: a device without full access, an unknown bot, a bad action, a task that is not there', async () => {
    await machine(async ({ call, dir }) => {
      expect((await call('GET', '/api/bot/helperbot/board', undefined, 'host')).status).toBe(403)
      expect((await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'x' }, 'host')).status).toBe(403)
      expect((await call('GET', '/api/board/waiting', undefined, 'host')).status).toBe(403)
      expect((await call('GET', '/api/bot/ghostbot/board')).status).toBe(404)
      expect((await call('POST', '/api/bot/helperbot/board', { action: 'burn' })).status).toBe(400)
      expect((await call('POST', '/api/bot/helperbot/board', 'nope')).status).toBe(400)
      expect((await call('POST', '/api/bot/helperbot/board', { action: 'move', id: 'TASK-9', status: 'Done' })).status).toBe(404)
      expect((await call('PUT', '/api/bot/helperbot/board', {})).status).toBe(405)
      expect(await readdir(dir('helperbot'))).toEqual([]) // nothing was made by any of that
      expect((await call('GET', '/api/bot/helperbot/other')).status).toBe(599) // not this file's path
    })
  })
  test('waiting on you: the person\'s unfinished tasks across the bots', async () => {
    await machine(async ({ call }) => {
      await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'Pick a paint colour', assignee: ['@human'] })
      await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'Own work', assignee: ['@helperbot'] })
      await call('POST', '/api/bot/researchbot/board', { action: 'add', title: 'Approve the reading list', assignee: ['@human'] })
      await call('POST', '/api/bot/researchbot/board', { action: 'done', id: 'TASK-1' })
      await call('POST', '/api/bot/researchbot/board', { action: 'add', title: 'Sign the form', assignee: ['@human'] })
      const w = await (await call('GET', '/api/board/waiting')).json() as { waiting: { bot: string; title: string }[] }
      expect(w.waiting.map(x => [x.bot, x.title])).toEqual([['helperbot', 'Pick a paint colour'], ['researchbot', 'Sign the form']])
    })
  })
  test('waiting on you comes back in the order to do it, with priority and what it blocks', async () => {
    await machine(async ({ call, dir }) => {
      const tasks = join(dir('helperbot'), 'backlog', 'tasks')
      await mkdir(tasks, { recursive: true })
      const file = (n: number, title: string, who: string, extra: string[] = []) =>
        writeFile(join(tasks, `task-${n} - ${title}.md`), ['---', `id: task-${n}`, `title: ${title}`, 'status: To Do', `assignee: ['${who}']`, 'created_date: 2026-12-01 09:00', ...extra, '---', ''].join('\n'))
      await file(1, 'Old and plain', '@human')
      await file(2, 'Frees two', '@human')
      await file(3, 'Urgent', '@human', ['priority: HIGH'])
      await file(4, 'Waits on two', '@helperbot', ['dependencies:', '  - task-2'])
      await file(5, 'Waits on two as well', '@helperbot', ['dependencies: [2]'])
      const w = await (await call('GET', '/api/board/waiting')).json() as { waiting: { id: string; priority: string; blocks: number }[] }
      expect(w.waiting.map(x => [x.id, x.priority, x.blocks])).toEqual([['task-3', 'high', 0], ['task-2', 'none', 2], ['task-1', 'none', 0]])
    })
  })
  test('a priority set from the sheet is written and comes back on the board and in the inbox', async () => {
    await machine(async ({ call, told }) => {
      await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'Pick a paint colour', assignee: ['@human'] })
      const r = await (await call('POST', '/api/bot/helperbot/board', { action: 'edit', id: 'TASK-1', priority: 'medium' })).json() as { tasks: { priority?: string }[] }
      expect(r.tasks[0]!.priority).toBe('medium')
      expect(told.at(-1)![1]).toContain('priority (now medium)')
      const w = await (await call('GET', '/api/board/waiting')).json() as { waiting: { priority: string; blocks: number }[] }
      expect(w.waiting).toMatchObject([{ priority: 'medium', blocks: 0 }])
      expect((await call('POST', '/api/bot/helperbot/board', { action: 'edit', id: 'TASK-1', priority: 'asap' })).status).toBe(400)
    })
  })

  test('the feed: a bot\'s changes newest first, by the person for the dashboard, paged with before; every bot merged', async () => {
    await machine(async ({ call, dir }) => {
      await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'Pick a paint colour' })
      await call('POST', '/api/bot/helperbot/board', { action: 'note', id: 'TASK-1', text: 'Try green' })
      await call('POST', '/api/bot/researchbot/board', { action: 'add', title: 'Read the paper' })
      await call('POST', '/api/bot/helperbot/board', { action: 'move', id: 'TASK-1', status: 'Done' })
      const r = await call('GET', '/api/bot/helperbot/board/feed')
      expect(r.status).toBe(200)
      const own = await r.json() as { bot: string; events: { kind: string; by: string; id: string; bot: string; ts: string }[]; next?: string }
      expect(own.bot).toBe('helperbot')
      expect(own.events.map(e => [e.kind, e.by, e.id, e.bot])).toEqual([['status', 'person', 'TASK-1', 'helperbot'], ['note', 'person', 'TASK-1', 'helperbot'], ['added', 'person', 'TASK-1', 'helperbot']])
      expect(own.next).toBeUndefined() // fewer than the limit: nothing more to ask for
      const all = await (await call('GET', '/api/board/feed')).json() as { events: { bot: string; kind: string }[] }
      expect(all.events.map(e => `${e.bot}:${e.kind}`).sort()).toEqual(['helperbot:added', 'helperbot:note', 'helperbot:status', 'researchbot:added'])
      const page = await (await call('GET', '/api/board/feed?limit=2')).json() as { events: { ts: string }[]; next?: string }
      expect(page.events).toHaveLength(2)
      expect(page.next).toBe(page.events[1]!.ts)
      // all the lines carry the injected clock: a page `before` it is empty
      const older = await (await call('GET', `/api/board/feed?before=${encodeURIComponent(NOW.toISOString())}`)).json() as { events: unknown[] }
      expect(older.events).toEqual([])
      // the feed is not in backlog/
      expect((await readdir(join(dir('helperbot'), 'backlog'))).sort()).toEqual(['config.yml', 'tasks'])
    })
  })
  test('the feed includes a card changed by hand, and reading a bot with no board makes nothing', async () => {
    await machine(async ({ call, dir }) => {
      await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'Pick a paint colour' })
      const f = join(dir('helperbot'), 'backlog', 'tasks', 'task-1 - Pick-a-paint-colour.md')
      await writeFile(f, (await Bun.file(f).text()).replace('status: To Do', 'status: In Progress'))
      const e = (await (await call('GET', '/api/bot/helperbot/board/feed')).json() as { events: { kind: string; by: string; to?: string }[] }).events
      expect(e[0]).toMatchObject({ kind: 'status', to: 'In Progress', by: 'unknown' })
      expect(await readdir(dir('researchbot'))).toEqual([])
      expect((await (await call('GET', '/api/bot/researchbot/board/feed')).json() as { events: unknown[] }).events).toEqual([])
      expect(await readdir(dir('researchbot'))).toEqual([])
    })
  })
  test('the feed is for full access, read only, and a bot that is not there is a 404', async () => {
    await machine(async ({ call }) => {
      expect((await call('GET', '/api/bot/helperbot/board/feed', undefined, 'host')).status).toBe(403)
      expect((await call('GET', '/api/board/feed', undefined, 'host')).status).toBe(403)
      expect((await call('POST', '/api/board/feed', {})).status).toBe(405)
      expect((await call('POST', '/api/bot/helperbot/board/feed', {})).status).toBe(405)
      expect((await call('GET', '/api/bot/ghostbot/board/feed')).status).toBe(404)
    })
  })
  test('the feed has an accepted and a sent-back line from the dashboard, one each, by the person', async () => {
    await machine(async ({ call }) => {
      await call('POST', '/api/bot/helperbot/board', { action: 'idea', title: 'Try a rain sensor' })
      await call('POST', '/api/bot/helperbot/board', { action: 'accept', id: 'DRAFT-1' })
      await call('POST', '/api/bot/helperbot/board', { action: 'sendback', id: 'TASK-1' })
      const e = (await (await call('GET', '/api/bot/helperbot/board/feed')).json() as { events: { kind: string; id: string; from?: string; to?: string; by: string }[] }).events
      expect(e.map(x => [x.kind, x.id, x.from, x.to, x.by]).reverse()).toEqual([
        ['idea', 'DRAFT-1', undefined, undefined, 'person'], ['accepted', 'TASK-1', 'DRAFT-1', 'TASK-1', 'person'], ['sent-back', 'DRAFT-1', 'TASK-1', 'DRAFT-1', 'person'] // the number is free again: the idea's file went when it was accepted,
      ])
    })
  })
})
