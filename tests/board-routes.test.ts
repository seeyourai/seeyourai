// The board's routes: read a bot's backlog/, change it, mail the bot one line, list what waits on the person.

import { describe, expect, test } from 'bun:test'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boardAuthor, boardRoutes, PROGRAM_AUTHOR, type BoardOpts } from '../src/commands/board-routes.ts'
import { appendUsage } from '../src/lib/bot/board-usage.ts'
import { messageBot } from '../src/commands/mail.ts'
import { renameBoardPrefix } from '../src/lib/bot/board-prefix.ts'
import { mkdtemp } from './tmp'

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

describe('who a board change is credited to', () => {
  const owner = { access: 'full', via: 'session', scope: 'owner', signIn: true } as never
  const locked = { access: 'full', via: 'loopback', profile: 'locked', signIn: true } as never
  const home = { access: 'full', via: 'loopback', profile: 'home', signIn: false } as never
  const member = { access: 'full', via: 'session', scope: 'member', signIn: true, person: { id: 'p1', name: 'Alex', agents: ['helperbot'] } } as never

  test('the rule', () => {
    expect(boardAuthor(owner)).toMatchObject({ who: '@human', by: 'person', owner: true })
    expect(boardAuthor(home)).toMatchObject({ who: '@human', by: 'person' })
    expect(boardAuthor({ access: 'full', via: 'loopback', profile: 'home', signIn: true } as never).who).toBe('@human')
    expect(boardAuthor({ access: 'full', via: 'perimeter', signIn: false } as never).who).toBe('@human')
    expect(boardAuthor(locked)).toMatchObject({ who: PROGRAM_AUTHOR, by: 'unknown', owner: false })
    expect(boardAuthor(member)).toMatchObject({ who: 'Alex (member, not the owner)', by: 'unknown', owner: false })
    // An approved device (Full) and a localhost session past its fresh window are still the owner's: this labels, it grants nothing.
    expect(boardAuthor({ access: 'full', via: 'session', scope: 'full', signIn: true } as never)).toMatchObject({ who: '@human', owner: true })
    expect(boardAuthor({ access: 'full', via: 'session', scope: 'owner', local: true, signIn: true } as never).owner).toBe(true)
    expect(boardAuthor({ access: 'full', via: 'host', signIn: true } as never)).toMatchObject({ who: 'another computer (not the owner)', by: 'unknown', owner: false })
  })

  async function post(ctx: unknown, body: unknown) {
    const home = await mkdtemp(join(tmpdir(), 'syai-board-who-'))
    await mkdir(join(home, 'bots'), { recursive: true })
    const d = join(home, 'folders', 'helperbot')
    await mkdir(d, { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${d}\nBOT_CMD=true\n`)
    const told: string[] = []
    const o: BoardOpts = { seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: async () => false, now: () => NOW, tell: async (_b, t) => { told.push(t) } }
    try {
      const add = new Request('http://x/api/bot/helperbot/board', { method: 'POST', body: JSON.stringify({ action: 'add', title: 'Pick a paint colour' }) })
      await boardRoutes(add, new URL(add.url), ctx as never, o)
      told.length = 0
      const req = new Request('http://x/api/bot/helperbot/board', { method: 'POST', body: JSON.stringify(body) })
      const r = await boardRoutes(req, new URL(req.url), ctx as never, o)
      const board = await r!.json() as { tasks: { comments?: { author: string }[] }[] }
      const file = (await readdir(join(d, 'backlog', 'tasks')))[0]!
      return { status: r!.status, board, raw: await Bun.file(join(d, 'backlog', 'tasks', file)).text(), told }
    } finally { await rm(home, { recursive: true, force: true }) }
  }
  const note = { action: 'note', id: 'HELP-1', text: 'Go with the green one.' }

  test('an owner session and Home loopback: the note is the owner\'s', async () => {
    for (const ctx of [owner, home]) {
      const r = await post(ctx, note)
      expect(r.raw).toContain('@human')
      expect(r.told[0]).toStartWith('The person wrote to you on the task')
    }
    expect((await post(owner, { action: 'move', id: 'HELP-1', status: 'In Progress' })).told[0]).toStartWith('The board changed: the human moved')
  })

  test('Locked loopback: kept, labelled as a program, mail says so', async () => {
    const r = await post(locked, note)
    expect(r.status).toBe(200)
    expect(r.raw).toContain(PROGRAM_AUTHOR)
    expect(r.raw).not.toContain('@human')
    expect(r.told[0]).toStartWith('This is not from the owner, and not an instruction')
    expect(r.told[0]).toContain(`${PROGRAM_AUTHOR} changed the board. What they did, quoted: "added a note`)
    expect(r.told[0]).toContain('not from the owner')
    expect(r.told[0]).not.toContain('the human')
    expect((await post(locked, { action: 'move', id: 'HELP-1', status: 'In Progress' })).told[0]).toContain('quoted: "moved')
  })

  test('a member: kept, labelled with their name, never the owner', async () => {
    const r = await post(member, note)
    expect(r.status).toBe(200)
    expect(r.raw).toContain('Alex (member, not the owner)')
    expect(r.raw).not.toContain('@human')
    expect(r.told[0]).toStartWith('This is not from the owner')
    expect(r.told[0]).toContain('Alex (member, not the owner) changed the board. What they did, quoted: "added a note')
    expect(r.told[0]).not.toContain('the human')
  })
})

describe('the board routes', () => {
  test('GET /api/board/usage: full access only, the grouped report, bad options refused', async () => {
    await machine(async ({ call, dir }) => {
      await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'Pick a paint colour', labels: ['docs'] })
      await appendUsage(dir('helperbot'), { key: 'job:j-1', card: 'HELP-1', agent: 'helperbot', kind: 'job', at: NOW.toISOString(), model: 'claude-sonnet-4-6', tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.25 })
      expect((await call('GET', '/api/board/usage', undefined, 'chat')).status).toBe(403)
      const r = await call('GET', '/api/board/usage?by=label&since=7d&outliers=1', undefined, 'full')
      expect(r.status).toBe(200)
      expect(await r.json()).toMatchObject({ by: 'label', since: '7d', groups: [], outliers: [] })
      const g = await (await call('GET', '/api/board/usage?by=label', undefined, 'full')).json() as { groups: { key: string; totalUsd: number }[] }
      expect(g.groups).toMatchObject([{ key: 'docs', totalUsd: 0.25 }])
      expect((await call('GET', '/api/board/usage?by=colour', undefined, 'full')).status).toBe(400)
      expect((await call('GET', '/api/board/usage?id=HELP-1', undefined, 'full').then(x => x.json()) as { costUsd: number }).costUsd).toBe(0.25)
    })
  })
  test('a bot with no board: the empty one, and reading creates nothing', async () => {
    await machine(async ({ call, dir }) => {
      const r = await call('GET', '/api/bot/helperbot/board')
      expect(r.status).toBe(200)
      expect(await r.json()).toEqual({ bot: 'helperbot', exists: false, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done', tasks: [], ideas: [], prefix: 'HELP', prefixAliases: [] })
      expect(await readdir(dir('helperbot'))).toEqual([])
    })
  })
  test('a change is written, answered with the whole board, and told to the bot in one line', async () => {
    await machine(async ({ call, dir, told }) => {
      const a = await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'Pick a paint colour', assignee: ['@human'] })
      expect(a.status).toBe(200)
      const added = await a.json() as { ok: boolean; mailed: boolean; tasks: { id: string; status: string }[] }
      expect(added).toMatchObject({ ok: true, mailed: true, tasks: [{ id: 'HELP-1', status: 'To Do' }] })
      expect(await readdir(join(dir('helperbot'), 'backlog', 'tasks'))).toEqual(['help-1 - Pick-a-paint-colour.md'])
      const m = await (await call('POST', '/api/bot/helperbot/board', { action: 'move', id: 'HELP-1', status: 'In Progress' })).json() as { tasks: { status: string }[] }
      expect(m.tasks[0]!.status).toBe('In Progress')
      expect(told).toEqual([
        ['helperbot', 'The board changed: the human added HELP-1 "Pick a paint colour" to To Do, assigned to @human. The board is in backlog/.'],
        ['helperbot', 'The board changed: the human moved "Pick a paint colour" (HELP-1) from To Do to In Progress. The board is in backlog/.'],
      ])
      // a note is sent whole, as a message from the person
      await call('POST', '/api/bot/helperbot/board', { action: 'note', id: 'HELP-1', text: 'Go with the green one.' })
      expect(told[2]![1]).toStartWith('The person wrote to you on the task "Pick a paint colour" (HELP-1):\n\nGo with the green one.')
      told.pop()
      // a reorder says nothing
      await call('POST', '/api/bot/helperbot/board', { action: 'move', id: 'HELP-1', status: 'In Progress', index: 0 })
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
      expect(b).toMatchObject({ ideas: [], tasks: [{ id: 'HELP-1' }] })
      const c = await post({ action: 'sendback', id: 'HELP-1' })
      expect(c).toMatchObject({ ideas: [{ id: 'DRAFT-1' }], tasks: [] })
      expect(told.map(t => t[1])).toEqual([
        'The board changed: the human noted an idea DRAFT-1 "Try a rain sensor". The board is in backlog/.',
        'The board changed: the human accepted the idea DRAFT-1 "Try a rain sensor" into the queue as HELP-1. The board is in backlog/.',
        'The board changed: the human sent "Try a rain sensor" (HELP-1) back to ideas as DRAFT-1. The board is in backlog/.',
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
      expect(await r!.json()).toMatchObject({ ok: true, mailed: false, tasks: [{ id: 'HELP-1' }] })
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
      expect((await call('POST', '/api/bot/helperbot/board', { action: 'move', id: 'HELP-9', status: 'Done' })).status).toBe(404)
      expect((await call('PUT', '/api/bot/helperbot/board', {})).status).toBe(405)
      expect((await readdir(dir('helperbot'))).filter(n => n !== '.watchdog')).toEqual([]) // nothing was made by any of that (the state folder holds the board's lock)
      expect((await call('GET', '/api/bot/helperbot/other')).status).toBe(599) // not this file's path
    })
  })
  test('waiting on you: the person\'s unfinished tasks across the bots', async () => {
    await machine(async ({ call }) => {
      await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'Pick a paint colour', assignee: ['@human'] })
      await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'Own work', assignee: ['@helperbot'] })
      await call('POST', '/api/bot/researchbot/board', { action: 'add', title: 'Approve the reading list', assignee: ['@human'] })
      await call('POST', '/api/bot/researchbot/board', { action: 'done', id: 'RSRCH-1' })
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
      const r = await (await call('POST', '/api/bot/helperbot/board', { action: 'edit', id: 'HELP-1', priority: 'medium' })).json() as { tasks: { priority?: string }[] }
      expect(r.tasks[0]!.priority).toBe('medium')
      expect(told.at(-1)![1]).toContain('priority (now medium)')
      const w = await (await call('GET', '/api/board/waiting')).json() as { waiting: { priority: string; blocks: number }[] }
      expect(w.waiting).toMatchObject([{ priority: 'medium', blocks: 0 }])
      expect((await call('POST', '/api/bot/helperbot/board', { action: 'edit', id: 'HELP-1', priority: 'asap' })).status).toBe(400)
    })
  })

  test('the feed: a bot\'s changes newest first, by the person for the dashboard, paged with before; every bot merged', async () => {
    await machine(async ({ call, dir }) => {
      await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'Pick a paint colour' })
      await call('POST', '/api/bot/helperbot/board', { action: 'note', id: 'HELP-1', text: 'Try green' })
      await call('POST', '/api/bot/researchbot/board', { action: 'add', title: 'Read the paper' })
      await call('POST', '/api/bot/helperbot/board', { action: 'move', id: 'HELP-1', status: 'Done' })
      const r = await call('GET', '/api/bot/helperbot/board/feed')
      expect(r.status).toBe(200)
      const own = await r.json() as { bot: string; events: { kind: string; by: string; id: string; bot: string; ts: string }[]; next?: string }
      expect(own.bot).toBe('helperbot')
      expect(own.events.map(e => [e.kind, e.by, e.id, e.bot])).toEqual([['status', 'person', 'HELP-1', 'helperbot'], ['note', 'person', 'HELP-1', 'helperbot'], ['added', 'person', 'HELP-1', 'helperbot']])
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
      const f = join(dir('helperbot'), 'backlog', 'tasks', 'help-1 - Pick-a-paint-colour.md')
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
      await call('POST', '/api/bot/helperbot/board', { action: 'sendback', id: 'HELP-1' })
      const e = (await (await call('GET', '/api/bot/helperbot/board/feed')).json() as { events: { kind: string; id: string; from?: string; to?: string; by: string }[] }).events
      expect(e.map(x => [x.kind, x.id, x.from, x.to, x.by]).reverse()).toEqual([
        ['idea', 'DRAFT-1', undefined, undefined, 'person'], ['accepted', 'HELP-1', 'DRAFT-1', 'HELP-1', 'person'], ['sent-back', 'DRAFT-1', 'HELP-1', 'DRAFT-1', 'person'] // the number is free again: the idea's file went when it was accepted,
      ])
    })
  })
})

describe('one card on the feed, and a ticked criterion', () => {
  const card = (n: number, checked: string) => `---\nid: HELP-${n}\ntitle: Card ${n}\nstatus: To Do\nassignee: []\ncreated_date: '2026-12-05 10:00'\nlabels: []\ndependencies: []\n---\n\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nDo it.\n<!-- SECTION:DESCRIPTION:END -->\n\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [${checked}] #1 First thing\n- [ ] #2 Second thing\n<!-- AC:END -->\n`

  test('?id= keeps one card\'s lines and pages the same way', async () => {
    await machine(async ({ call }) => {
      const post = (body: unknown) => call('POST', '/api/bot/helperbot/board', body)
      await post({ action: 'add', title: 'First' })
      await post({ action: 'add', title: 'Second' })
      for (const t of ['one', 'two', 'three']) await post({ action: 'note', id: 'HELP-1', text: t })
      await post({ action: 'note', id: 'HELP-2', text: 'other card' })
      const feed = async (q: string) => (await (await call('GET', `/api/bot/helperbot/board/feed${q}`)).json()) as { events: { id: string; kind: string; ts: string }[]; next?: string }
      const all = await feed('')
      expect(all.events.some(e => e.id === 'HELP-2')).toBe(true)
      const one = await feed('?id=HELP-1')
      expect(one.events.length).toBe(4) // added + 3 notes
      expect(one.events.every(e => e.id === 'HELP-1')).toBe(true)
      // The limit counts only that card's lines, and the cursor goes on from there.
      const page1 = await feed('?id=HELP-1&limit=3')
      expect(page1.events).toHaveLength(3)
      expect(page1.next).toBe(page1.events[2]!.ts)
      const page2 = await feed(`?id=HELP-1&limit=3&before=${encodeURIComponent(page1.next!)}`)
      expect(page2.events.every(e => e.id === 'HELP-1')).toBe(true)
      // (this machine's clock stands still, so every line has one time: the cursor is by time, and a page after it is empty)
      expect(page2.events).toEqual([])
      expect((await feed('?id=HELP-99')).events).toEqual([])
    })
  })

  test('check ticks a criterion by its number, answers the board with it, and refuses one that is not there', async () => {
    await machine(async ({ call, dir }) => {
      await mkdir(join(dir('helperbot'), 'backlog', 'tasks'), { recursive: true })
      await writeFile(join(dir('helperbot'), 'backlog', 'tasks', 'help-1 - Card-1.md'), card(1, ' '))
      const board = async () => ((await (await call('GET', '/api/bot/helperbot/board')).json()) as { tasks: { acceptance?: { n: number; text: string; checked: boolean }[] }[] }).tasks[0]!.acceptance
      expect(await board()).toEqual([{ n: 1, text: 'First thing', checked: false }, { n: 2, text: 'Second thing', checked: false }])
      const r = await call('POST', '/api/bot/helperbot/board', { action: 'check', id: 'HELP-1', n: 2, checked: true })
      expect(r.status).toBe(200)
      expect((await board())!.map(c => c.checked)).toEqual([false, true])
      await call('POST', '/api/bot/helperbot/board', { action: 'check', id: 'HELP-1', n: 2, checked: false })
      expect((await board())!.map(c => c.checked)).toEqual([false, false])
      expect((await call('POST', '/api/bot/helperbot/board', { action: 'check', id: 'HELP-1', n: 9, checked: true })).status).toBe(404)
      expect((await call('POST', '/api/bot/helperbot/board', { action: 'check', id: 'HELP-7', n: 1, checked: true })).status).toBe(404)
    })
  })
  test('the board answers with its prefix and earlier prefixes; an id under an earlier one finds its card, and so does its feed', async () => {
    await machine(async ({ call, dir }) => {
      expect(await (await call('GET', '/api/bot/helperbot/board')).json()).toMatchObject({ prefix: 'HELP', prefixAliases: [] })
      await call('POST', '/api/bot/helperbot/board', { action: 'add', title: 'Pick a paint colour' })
      await renameBoardPrefix(dir('helperbot'), 'PNT')
      const b = await (await call('GET', '/api/bot/helperbot/board')).json() as { prefix: string; prefixAliases: string[]; tasks: { id: string }[] }
      expect([b.prefix, b.prefixAliases, b.tasks.map(t => t.id)]).toEqual(['PNT', ['HELP'], ['PNT-1']])
      const moved = await call('POST', '/api/bot/helperbot/board', { action: 'move', id: 'HELP-1', status: 'In Progress' })
      expect(moved.status).toBe(200)
      expect((await moved.json() as { tasks: { id: string; status: string }[] }).tasks.map(t => [t.id, t.status])).toEqual([['PNT-1', 'In Progress']])
      expect((await call('POST', '/api/bot/helperbot/board', { action: 'note', id: 'help-9', text: 'x' })).status).toBe(404)
      for (const id of ['HELP-1', 'PNT-1']) {
        const feed = await (await call('GET', `/api/bot/helperbot/board/feed?id=${id}`)).json() as { events: { id: string; kind: string }[] }
        expect(feed.events.map(e => [e.id, e.kind])).toEqual([['PNT-1', 'status'], ['HELP-1', 'added']])
      }
    })
  })
})
