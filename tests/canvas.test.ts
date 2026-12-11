// The agent canvas, end to end but for the browser: the rules (lib/channels/canvas.ts), the bot's
// tool (channels/web/canvas.ts, and over real stdio), the daemon's routes and store
// (commands/canvas*.ts), the chat socket frame, and that a tap reaches the bot as a message.
// Time is a parameter everywhere: nothing here sleeps.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  applyClear, applyShow, emptyCanvas, formatTap, isRepeatTap, MAX_TAPS, parseCanvas, parseTap, pushTap, readResult, staleTap, TAP_REPEAT_MS, tapsOnCanvas,
  type CanvasState, type Tap,
} from '../src/lib/channels/canvas.ts'
import { MAX_A2UI_BYTES } from '../src/lib/channels/canvas-a2ui.ts'
import { runCanvas, readCanvasState } from '../channels/web/canvas.ts'
import { canvasRoutes } from '../src/commands/canvas-routes.ts'
import { parseCookies, SESSION_COOKIE } from '../src/commands/auth-routes.ts'
import { canvasPath, loadCanvas, loadTaps, recordTap } from '../src/commands/canvas.ts'
import { chatDir, readThread } from '../src/commands/chat.ts'
import { chatWebSocketHandler, makeChatSocketData } from '../src/commands/chat-ws.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { authDir, createSession } from '../src/lib/access/auth-store.ts'
import { createGate } from '../src/lib/access/gate.ts'
import { hostRoute } from '../src/lib/access/host-credential.ts'
import { startChannelServer } from './channel-server.ts'
import { Changes } from './wait.ts'
import { mkdtemp } from './tmp'

const T0 = new Date('2026-12-05T10:00:00.000Z')
const at = (ms: number) => new Date(T0.getTime() + ms)
const V = '1.0'
const CONTROLS = [
  { id: 'prev', label: 'Prev' },
  { id: 'next', label: 'Next', variant: 'primary' },
  { id: 'slide-4', label: 'Jump to slide 4' },
]

/** A surface with a heading, two Metrics and three things to tap. */
const SURFACE = [
  { version: V, createSurface: { surfaceId: 'board' } },
  {
    version: V,
    updateComponents: {
      surfaceId: 'board',
      components: [
        { id: 'root', component: 'Column', children: ['m1', 'm2', 'b1', 'b2', 'b3'] },
        { id: 'm1', component: 'Metric', label: 'Open', value: '3' },
        { id: 'm2', component: 'Metric', label: 'Done', value: '12', note: 'today' },
        ...[1, 2, 3].flatMap(n => [
          { id: `b${n}`, component: 'Button', child: `t${n}`, action: { event: { name: 'pick', context: { item: `item${n}` } } } },
          { id: `t${n}`, component: 'Text', text: `Item ${n}` },
        ]),
      ],
    },
  },
]

// ---------------------------------------------------------------- the rules

describe('show and clear', () => {
  const empty = emptyCanvas('helperbot')
  const show = (prev: CanvasState, input: object, now = T0) => applyShow(prev, input, now)
  const ok = (c: ReturnType<typeof applyShow>): CanvasState => {
    if (!c.ok) throw new Error(c.error)
    return c.state
  }

  test('a view: needs exactly one of view / a2ui, and a real page', () => {
    const s = ok(show(empty, { view: '/schedules', title: 'Today' }))
    expect(s).toMatchObject({ v: 1, bot: 'helperbot', rev: 1, epoch: 1, kind: 'view', path: '/schedules', title: 'Today', ts: T0.toISOString() })
    for (const input of [{}, { view: '/schedules', a2ui: SURFACE }, { view: null, a2ui: null }]) expect(show(empty, input).ok).toBe(false)
    const off = show(empty, { view: '//evil.example' })
    expect(off.ok).toBe(false)
  })
  test('view "browser" shows the live browser view', () => {
    const s = ok(show(empty, { view: 'browser', title: 'Browser' }))
    expect(s).toMatchObject({ v: 1, bot: 'helperbot', rev: 1, epoch: 1, kind: 'browser', title: 'Browser' })
    expect(parseCanvas(s, 'helperbot')).toEqual(s)
    expect(readResult(s, [])).toMatchObject({ showing: 'browser', view: 'browser', title: 'Browser' })
  })
  test('a show without a title never keeps the old one', () => {
    const docs = ok(show(empty, { view: '/schedules', title: 'Docs draft' }))
    expect(ok(show(docs, { view: 'browser' })).title).toBe('Live browser')
    expect(ok(show(docs, { view: '/schedules' })).title).toBeUndefined()
  })
  test('a title is a short heading', () => {
    expect(show(empty, { view: '/schedules', title: 'x'.repeat(81) }).ok).toBe(false)
    expect(show(empty, { view: '/schedules', title: 5 }).ok).toBe(false)
    expect(ok(show(empty, { view: '/schedules', title: ' a\nb\u0000c ' })).title).toBe('a b c')
    expect(ok(show(empty, { view: '/schedules', title: '' })).title).toBeUndefined()
  })
  test('a2ui: a createSurface starts over; the same epoch is kept only for an update', () => {
    const first = ok(show(empty, { a2ui: SURFACE, title: 'Board' }))
    expect(first).toMatchObject({ kind: 'a2ui', rev: 1, epoch: 1, title: 'Board' })
    expect(first.messages).toHaveLength(2)
    const update = { a2ui: [{ version: V, updateDataModel: { surfaceId: 'board', path: '/x', value: 1 } }] }
    const next = ok(show(first, update, at(1000)))
    expect(next).toMatchObject({ rev: 2, epoch: 1, title: 'Board' }) // in place: same content, same title
    expect(next.messages).toHaveLength(3)
    const fresh = ok(show(next, { a2ui: SURFACE }, at(2000)))
    expect(fresh).toMatchObject({ rev: 3, epoch: 2 })
    expect(fresh.messages).toHaveLength(2)
    expect(fresh.title).toBeUndefined()
  })
  test('an update with nothing showing, or over a view, is explained', () => {
    const upd = { a2ui: [{ version: V, updateDataModel: { surfaceId: 'board', value: 1 } }] }
    expect(show(empty, upd)).toMatchObject({ ok: false, error: expect.stringContaining('createSurface') })
    const view = ok(show(empty, { view: '/schedules' }))
    expect(show(view, upd).ok).toBe(false)
  })
  test('bad a2ui is refused with the reason, and leaves nothing changed', () => {
    const shown = ok(show(empty, { a2ui: SURFACE }))
    const r = show(shown, { a2ui: [{ version: V, createSurface: { surfaceId: 'a-b' } }] })
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('surfaceId') })
    const grown = show(shown, { a2ui: [{ version: V, updateComponents: { surfaceId: 'board', components: [{ id: 'x', component: 'Card', child: 'missing' }] } }] })
    expect(grown).toMatchObject({ ok: false, error: expect.stringContaining('"missing"') })
  })
  test('an update that grows the stored list past the cap is told to start over', () => {
    let state = ok(show(empty, { a2ui: SURFACE }))
    const chunk = Array.from({ length: 20 }, (_, i) => ({ id: `n${i}`, component: 'Text', text: 'z'.repeat(3500) }))
    let refused: string | null = null
    for (let i = 0; i < 40 && !refused; i++) {
      const r = show(state, { a2ui: [{ version: V, updateComponents: { surfaceId: 'board', components: chunk.map(c => ({ ...c, id: `${c.id}_${i}` })) } }] })
      if (r.ok) state = r.state
      else refused = r.error
    }
    expect(refused).toContain('fresh createSurface')
    expect(JSON.stringify(state.messages).length).toBeLessThanOrEqual(MAX_A2UI_BYTES)
  })
  test('clear empties it, and raises rev and epoch so a closed pane and old taps cannot be mistaken for the new', () => {
    const shown = ok(show(empty, { a2ui: SURFACE }))
    const cleared = applyClear(shown, at(5000))
    expect(cleared).toEqual({ v: 1, bot: 'helperbot', rev: 2, epoch: 2, kind: 'none', ts: at(5000).toISOString() })
  })
  test('a state read off disk that makes no sense is an empty canvas', () => {
    const shown = ok(show(empty, { a2ui: SURFACE }))
    expect(parseCanvas(JSON.parse(JSON.stringify(shown)), 'helperbot')).toEqual(shown)
    for (const junk of [null, 5, 'x', [], {}, { v: 2 }, { ...shown, kind: 'view', path: '//evil.example' }, { ...shown, messages: [{ nope: 1 }] }, { ...shown, kind: 'html' }]) {
      expect(parseCanvas(junk, 'helperbot').kind).toBe('none')
    }
  })
})

describe('taps', () => {
  const tap = (over: Partial<Tap> = {}): Tap => ({ name: 'pick', surfaceId: 'board', sourceComponentId: 'b3', context: { item: 'item3' }, ts: T0.toISOString(), epoch: 1, ...over })

  test('the message the bot receives is one fixed shape', () => {
    expect(formatTap(tap())).toBe('[canvas tap: pick on b3 — {"item":"item3"}]')
    expect(formatTap(tap({ context: {} }))).toBe('[canvas tap: pick on b3]')
    expect(formatTap(tap({ name: 'a\nb', sourceComponentId: 'x y' }))).toBe('[canvas tap: a b on x y — {"item":"item3"}]')
    expect(formatTap(tap({ context: { big: 'z'.repeat(1000) } })).length).toBeLessThan(500)
  })
  test('parseTap: the wire form, and what it refuses', () => {
    expect(parseTap({ name: 'pick', surfaceId: 'board', sourceComponentId: 'b1', context: { a: 1 }, epoch: 3, thread: 'voice' })).toEqual({
      ok: true, tap: { name: 'pick', surfaceId: 'board', sourceComponentId: 'b1', context: { a: 1 }, epoch: 3, thread: 'voice' },
    })
    expect(parseTap({ name: 'pick', surfaceId: 'board', sourceComponentId: 'b1' })).toMatchObject({ ok: true, tap: { context: {} } })
    for (const body of [null, 5, [], {}, { name: 'x' }, { name: '', surfaceId: 's', sourceComponentId: 'b' }, { name: 'x', surfaceId: 's', sourceComponentId: 'b', context: [] },
      { name: 'x', surfaceId: 's', sourceComponentId: 'b', context: 'x' }, { name: 'x\n', surfaceId: 's', sourceComponentId: 'b' }, { name: 'x', surfaceId: 's', sourceComponentId: 'b', epoch: 1.5 },
      { name: 'x', surfaceId: 's', sourceComponentId: 'b', context: { big: 'z'.repeat(3000) } }]) {
      expect(parseTap(body).ok).toBe(false)
    }
  })
  test('staleTap: only the surface and the component showing now, on the content that was drawn', () => {
    const canvas = applyShow(emptyCanvas('helperbot'), { a2ui: SURFACE }, T0)
    if (!canvas.ok) throw new Error(canvas.error)
    const s = canvas.state
    const input = { name: 'pick', surfaceId: 'board', sourceComponentId: 'b3' }
    expect(staleTap(s, { ...input, epoch: 1 })).toBeNull()
    expect(staleTap(s, input)).toBeNull()
    expect(staleTap(s, { ...input, sourceComponentId: 'zzz' })).toContain('no component')
    expect(staleTap(s, { ...input, surfaceId: 'old' })).toContain('not on the canvas')
    expect(staleTap(s, { ...input, epoch: 0 })).toContain('changed')
    expect(staleTap(applyClear(s, T0), input)).toContain('nothing')
    const view = applyShow(s, { view: '/schedules' }, T0)
    if (!view.ok) throw new Error(view.error)
    expect(staleTap(view.state, input)).toContain('nothing')
  })
  test('a repeat within 500 ms is dropped; the same tap later, or a different one, is not', () => {
    const log = [tap({ ts: at(1000).toISOString() })]
    expect(TAP_REPEAT_MS).toBe(500)
    expect(isRepeatTap(log, tap(), at(1000).getTime())).toBe(true)
    expect(isRepeatTap(log, tap(), at(1499).getTime())).toBe(true)
    expect(isRepeatTap(log, tap(), at(1500).getTime())).toBe(false)
    expect(isRepeatTap(log, tap({ sourceComponentId: 'b2' }), at(1100).getTime())).toBe(false)
    expect(isRepeatTap(log, tap({ context: { item: 'other' } }), at(1100).getTime())).toBe(false)
    expect(isRepeatTap([], tap(), at(0).getTime())).toBe(false)
  })
  test('the log keeps the last 20, and read shows the ones made on what is showing', () => {
    let log: Tap[] = []
    for (let i = 0; i < 25; i++) log = pushTap(log, tap({ context: { n: i }, epoch: i < 5 ? 1 : 2 }))
    expect(log).toHaveLength(MAX_TAPS)
    expect((log[0]!.context as { n: number }).n).toBe(5)
    const state: CanvasState = { v: 1, bot: 'helperbot', rev: 9, epoch: 2, kind: 'a2ui', messages: [], ts: T0.toISOString() }
    expect(tapsOnCanvas(state, log)).toHaveLength(20)
    expect(tapsOnCanvas({ ...state, epoch: 3 }, log)).toEqual([])
  })
  test('read: nothing, a view, or the messages with the taps', () => {
    expect(readResult(emptyCanvas('helperbot'), [])).toEqual({ showing: 'nothing' })
    const v = applyShow(emptyCanvas('helperbot'), { view: '/schedules', title: 'Today' }, T0)
    if (!v.ok) throw new Error(v.error)
    expect(readResult(v.state, [])).toEqual({ showing: 'view', title: 'Today', set_at: T0.toISOString(), view: '/schedules', taps: [] })
    const a = applyShow(emptyCanvas('helperbot'), { a2ui: SURFACE }, T0)
    if (!a.ok) throw new Error(a.error)
    const r = readResult(a.state, [tap({ ts: at(7000).toISOString() })]) as { showing: string; a2ui: unknown[]; taps: object[] }
    expect(r.showing).toBe('a2ui')
    expect(r.a2ui).toHaveLength(2)
    expect(r.taps).toEqual([{ name: 'pick', surfaceId: 'board', sourceComponentId: 'b3', context: { item: 'item3' }, at: at(7000).toISOString() }])
  })
})

// ---------------------------------------------------------------- the bot's tool

let home = ''
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'syai-canvas-')) })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

const BOT = 'helperbot'
const webDir = () => chatDir(home, BOT)
const io = (now = T0) => ({ dir: webDir(), bot: BOT, now: () => now })
const text = (r: { content: { text: string }[] }) => r.content[0]!.text

describe('the canvas tool', () => {
  test('browser controls are read back, kept across browser updates, replaced or removed', () => {
    const show = { action: 'show', view: 'browser' }
    const read = () => JSON.parse(text(runCanvas({ action: 'read' }, io())))
    expect(runCanvas({ ...show, controls: CONTROLS }, io()).isError).toBeUndefined()
    expect(read()).toMatchObject({ view: 'browser', controls: CONTROLS })
    expect(runCanvas({ ...show, title: 'Example slides' }, io()).isError).toBeUndefined()
    expect(read()).toMatchObject({ title: 'Example slides', controls: CONTROLS })
    expect(runCanvas({ ...show, controls: [CONTROLS[0]] }, io()).isError).toBeUndefined()
    expect(read().controls).toEqual([CONTROLS[0]])
    expect(runCanvas({ ...show, controls: [] }, io()).isError).toBeUndefined()
    expect(read()).toMatchObject({ view: 'browser' })
    expect(read().controls).toBeUndefined()
    runCanvas({ ...show, controls: CONTROLS }, io())
    runCanvas({ action: 'show', view: '/schedules' }, io())
    runCanvas(show, io())
    expect(read().controls).toBeUndefined()
    runCanvas({ ...show, controls: CONTROLS }, io())
    runCanvas({ action: 'clear' }, io())
    expect(readCanvasState(io()).controls).toBeUndefined()
  })
  test('invalid browser controls are rejected without changing the canvas', () => {
    const show = { action: 'show', view: 'browser' }
    runCanvas({ ...show, controls: CONTROLS }, io())
    const before = readCanvasState(io())
    for (const controls of [
      null, {}, [null], [CONTROLS[0], CONTROLS[0]],
      Array.from({ length: 7 }, (_, i) => ({ id: `slide-${i}`, label: `Slide ${i}` })),
      [{ id: 'has spaces', label: 'Next' }], [{ id: 'x'.repeat(65), label: 'Next' }],
      [{ id: 'next' }], [{ id: 'next', label: '  ' }], [{ id: 'next', label: 'Next\nslide' }],
      [{ id: 'next', label: 'x'.repeat(65) }], [{ id: 'next', label: 'Next', variant: 'unknown' }],
    ]) {
      expect(runCanvas({ ...show, controls }, io()).isError).toBe(true)
    }
    for (const args of [
      { action: 'show', view: '/schedules' }, { action: 'show', a2ui: SURFACE },
      { action: 'clear' }, { action: 'read' }, { action: 'open', main_view: 'board' },
    ]) {
      expect(runCanvas({ ...args, controls: CONTROLS }, io()).isError).toBe(true)
    }
    expect(readCanvasState(io())).toEqual(before)
    expect(parseCanvas({ ...before, controls: [null] }, BOT)).toMatchObject({ kind: 'browser' })
    expect(parseCanvas({ ...before, controls: [null] }, BOT).controls).toBeUndefined()
  })
  test('show, read, clear', async () => {
    const shown = runCanvas({ action: 'show', a2ui: SURFACE, title: 'Board' }, io())
    expect(shown.isError).toBeUndefined()
    expect(text(shown)).toContain('showing A2UI surface board')
    const read = JSON.parse(text(runCanvas({ action: 'read' }, io()))) as { showing: string; title: string; a2ui: unknown[]; taps: unknown[] }
    expect(read).toMatchObject({ showing: 'a2ui', title: 'Board', taps: [] })
    expect(read.a2ui).toHaveLength(2)
    expect(text(runCanvas({ action: 'clear' }, io(at(1000))))).toContain('cleared')
    expect(JSON.parse(text(runCanvas({ action: 'read' }, io())))).toEqual({ showing: 'nothing' })
    expect(runCanvas({ action: 'show', view: '/bot/helperbot/board' }, io(at(2000))).isError).toBeUndefined()
    expect(JSON.parse(text(runCanvas({ action: 'read' }, io())))).toMatchObject({ showing: 'view', view: '/bot/helperbot/board', set_at: at(2000).toISOString() })
  })
  test('the file is small JSON next to the threads, and a new process reads it back', async () => {
    runCanvas({ action: 'show', a2ui: SURFACE }, io())
    const file = canvasPath(home, BOT)
    expect(file).toBe(join(home, 'channels', BOT, 'web', 'canvas.json'))
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ v: 1, bot: BOT, rev: 1, kind: 'a2ui' })
    // "a restart": nothing is held in memory by the tool or the daemon.
    expect(readCanvasState(io()).kind).toBe('a2ui')
    expect((await loadCanvas(home, BOT)).kind).toBe('a2ui')
  })
  test('refusals come back to the bot as error text, and change nothing', async () => {
    runCanvas({ action: 'show', view: '/schedules' }, io())
    const before = await readFile(canvasPath(home, BOT), 'utf8')
    for (const args of [{ action: 'show' }, { action: 'show', view: '//evil.example' }, { action: 'show', view: 'https://evil.example/' }, { action: 'show', a2ui: 'x' },
      { action: 'show', a2ui: [{ version: V, createSurface: { surfaceId: 'a-b' } }] }, { action: 'fly' }, {}, null, 'show']) {
      const r = runCanvas(args, io(at(500)))
      expect(r.isError).toBe(true)
      expect(text(r)).toStartWith('canvas: ')
    }
    expect(await readFile(canvasPath(home, BOT), 'utf8')).toBe(before)
  })
  test('over the size cap: a clear error, nothing stored', async () => {
    const fat = [SURFACE[0], { version: V, updateComponents: { surfaceId: 'board', components: [
      { id: 'root', component: 'Column', children: Array.from({ length: 80 }, (_, i) => `t${i}`) },
      ...Array.from({ length: 80 }, (_, i) => ({ id: `t${i}`, component: 'Text', text: 'y'.repeat(3900) })),
    ] } }]
    const r = runCanvas({ action: 'show', a2ui: fat }, io())
    expect(r.isError).toBe(true)
    expect(text(r)).toMatch(/is \d+ KB; the most the canvas keeps is 256 KB/)
    expect(await Bun.file(canvasPath(home, BOT)).exists()).toBe(false)
  })
  test('a damaged canvas.json reads as empty, and the next show replaces it', async () => {
    await mkdir(webDir(), { recursive: true })
    await writeFile(canvasPath(home, BOT), '{"v":1,"rev":')
    expect(JSON.parse(text(runCanvas({ action: 'read' }, io())))).toEqual({ showing: 'nothing' })
    expect(runCanvas({ action: 'show', view: '/schedules' }, io()).isError).toBeUndefined()
  })
})

// ---------------------------------------------------------------- the daemon's routes

async function botsHome() {
  await mkdir(join(home, 'bots'), { recursive: true })
  for (const b of [BOT, 'otherbot']) {
    await mkdir(join(home, 'folders', b), { recursive: true })
    await writeFile(join(home, 'bots', `${b}.env`), `BOT_DIR=${join(home, 'folders', b)}\nBOT_CMD=true\n`)
  }
}

function routes(clock: { now: Date }) {
  const o = { seeyouraiHome: home, botsDir: join(home, 'bots'), now: () => clock.now.getTime() }
  return async (method: string, path: string, body?: unknown, access?: string) => {
    const req = new Request(`http://x${path}`, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) })
    const res = await canvasRoutes(req, new URL(req.url), { access: access as never }, o)
    return res ?? new Response('not mine', { status: 599 })
  }
}

describe('the canvas routes', () => {
  const tapBody = (over: object = {}) => ({ name: 'pick', surfaceId: 'board', sourceComponentId: 'b3', context: { item: 'item3' }, epoch: 1, thread: 'voice', ...over })

  test('a chat device session reads the local bot canvas and sends a tap through the gate', async () => {
    await botsHome()
    runCanvas({ action: 'show', a2ui: SURFACE, title: 'Board' }, io())
    const aDir = authDir(home)
    const now = Date.now()
    const token = (await createSession(aDir, 'Tablet', { now, meta: { kind: 'device', scope: 'chat' } }))!
    const gate = createGate({
      authDirPath: aDir,
      peerAccess: {},
      loginOnly: { cidrs: [] },
      verifyHost: async () => ({ kind: 'unknown' }),
      tokenOf: req => parseCookies(req.headers.get('cookie'))[SESSION_COOKIE],
      logRefusal: () => {},
      now: () => now,
    })
    const web = webRoute({ port: 0, seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: async () => false })
    const hit = async (method: string, path: string, body?: unknown) => {
      const url = new URL(`http://demo-host${path}`)
      const req = new Request(url.href, {
        method,
        headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const ctx = await gate(req, url, '192.0.2.10')
      return 'response' in ctx ? ctx.response : (await web(req, ctx))!
    }

    const path = `/api/bot/${BOT}/canvas`
    const state = await hit('GET', path)
    expect(state.status).toBe(200)
    expect(await state.json()).toMatchObject({ bot: BOT, canvas: { kind: 'a2ui', title: 'Board', epoch: 1 } })
    const tap = await hit('POST', `${path}/action`, tapBody())
    expect(tap.status).toBe(200)
    expect(await tap.json()).toMatchObject({ ok: true, dropped: false, thread: 'voice' })

    for (const [method, deniedPath] of [
      ['POST', path], ['DELETE', path], ['GET', `${path}/action`], ['PUT', `${path}/action`],
      ['POST', `${path}/clear`], ['POST', `${path}/action/extra`], ['GET', '/api/canvas'],
      ['GET', `/api/bot/${BOT}@demo-peer/canvas`], ['POST', `/api/bot/${BOT}@demo-peer/canvas/action`],
      ['POST', `/api/bot/${BOT}/restart`],
    ] as const) {
      const denied = await hit(method, deniedPath, method === 'POST' || method === 'PUT' ? tapBody() : undefined)
      expect(denied.status, `${method} ${deniedPath}`).toBe(403)
      expect(await denied.json()).toMatchObject({ reason: 'scope-denied', scope: 'chat' })
    }
    expect((await readThread(home, BOT, 'voice', 0)).map(m => m.text)).toEqual(['[canvas tap: pick on b3 — {"item":"item3"}]'])
  })

  test('GET: the empty canvas, then what the bot showed; not store-cached', async () => {
    await botsHome()
    const call = routes({ now: T0 })
    const empty = await call('GET', `/api/bot/${BOT}/canvas`)
    expect(empty.status).toBe(200)
    expect(empty.headers.get('cache-control')).toContain('no-store')
    expect(await empty.json()).toMatchObject({ bot: BOT, canvas: { kind: 'none', rev: 0 } })
    runCanvas({ action: 'show', a2ui: SURFACE, title: 'Board' }, io())
    expect(await (await call('GET', `/api/bot/${BOT}/canvas`)).json()).toMatchObject({ bot: BOT, canvas: { kind: 'a2ui', title: 'Board', rev: 1 } })
  })
  test('an unknown bot is a 404; an unlisted method a 405; a device that may only sign in a 403', async () => {
    await botsHome()
    const call = routes({ now: T0 })
    expect((await call('GET', '/api/bot/nobot/canvas')).status).toBe(404)
    expect((await call('POST', '/api/bot/nobot/canvas/action', tapBody())).status).toBe(404)
    expect((await call('POST', `/api/bot/${BOT}/canvas`, {})).status).toBe(405)
    expect((await call('GET', `/api/bot/${BOT}/canvas/action`)).status).toBe(405)
    expect((await call('GET', `/api/bot/${BOT}/canvas`, undefined, 'login')).status).toBe(403)
    expect((await call('POST', `/api/bot/${BOT}/canvas/action`, tapBody(), 'login')).status).toBe(403)
    expect((await call('GET', `/api/bot/${BOT}/canvasx`)).status).toBe(599) // not ours
    expect(await readThread(home, BOT, 'voice', 0)).toEqual([])
  })
  test('a tap reaches the bot as a message from the person, in the thread it was made in', async () => {
    await botsHome()
    const clock = { now: T0 }
    const call = routes(clock)
    runCanvas({ action: 'show', a2ui: SURFACE }, io())
    const r = await call('POST', `/api/bot/${BOT}/canvas/action`, tapBody())
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ ok: true, dropped: false, thread: 'voice', text: '[canvas tap: pick on b3 — {"item":"item3"}]' })
    const thread = await readThread(home, BOT, 'voice', 0)
    expect(thread.map(m => [m.direction, m.text])).toEqual([['in', '[canvas tap: pick on b3 — {"item":"item3"}]']])
    // …and a2ui `read` shows it back to the bot
    expect(JSON.parse(text(runCanvas({ action: 'read' }, io()))).taps).toEqual([
      { name: 'pick', surfaceId: 'board', sourceComponentId: 'b3', context: { item: 'item3' }, at: T0.toISOString() },
    ])
    // another thread, when the page says so
    await call('POST', `/api/bot/${BOT}/canvas/action`, tapBody({ sourceComponentId: 'b1', context: { item: 'item1' }, thread: 'main' }))
    expect((await readThread(home, BOT, 'main', 0)).map(m => m.text)).toEqual(['[canvas tap: pick on b1 — {"item":"item1"}]'])
  })
  test('the same tap twice within 500 ms is one message; the same tap after is another', async () => {
    await botsHome()
    const clock = { now: T0 }
    const call = routes(clock)
    runCanvas({ action: 'show', a2ui: SURFACE }, io())
    const post = async () => (await (await call('POST', `/api/bot/${BOT}/canvas/action`, tapBody())).json()) as { dropped: boolean }
    expect((await post()).dropped).toBe(false)
    clock.now = at(499)
    expect((await post()).dropped).toBe(true)
    clock.now = at(500)
    expect((await post()).dropped).toBe(false)
    expect(await readThread(home, BOT, 'voice', 0)).toHaveLength(2)
    expect(await loadTaps(home, BOT)).toHaveLength(2)
  })
  test('a tap for a surface that is not showing is refused, and tells the bot nothing', async () => {
    await botsHome()
    const call = routes({ now: T0 })
    // nothing showing
    expect((await call('POST', `/api/bot/${BOT}/canvas/action`, tapBody())).status).toBe(409)
    runCanvas({ action: 'show', a2ui: SURFACE }, io())
    for (const over of [{ surfaceId: 'old' }, { sourceComponentId: 'ghost' }, { epoch: 0 }]) {
      const r = await call('POST', `/api/bot/${BOT}/canvas/action`, tapBody(over))
      expect(r.status).toBe(409)
      expect(await r.json()).toMatchObject({ stale: true })
    }
    // a view has no taps
    runCanvas({ action: 'show', view: '/schedules' }, io(at(10)))
    expect((await call('POST', `/api/bot/${BOT}/canvas/action`, tapBody({ epoch: undefined }))).status).toBe(409)
    // cleared: the buttons of the old surface lead nowhere
    runCanvas({ action: 'show', a2ui: SURFACE }, io(at(20)))
    runCanvas({ action: 'clear' }, io(at(30)))
    expect((await call('POST', `/api/bot/${BOT}/canvas/action`, tapBody({ epoch: undefined }))).status).toBe(409)
    expect(await readThread(home, BOT, 'voice', 0)).toEqual([])
    expect(await loadTaps(home, BOT)).toEqual([])
  })
  test('a malformed tap is a 400', async () => {
    await botsHome()
    const call = routes({ now: T0 })
    runCanvas({ action: 'show', a2ui: SURFACE }, io())
    for (const body of [{}, { name: 'x' }, tapBody({ context: [] }), tapBody({ name: '' }), tapBody({ epoch: 'one' })]) {
      expect((await call('POST', `/api/bot/${BOT}/canvas/action`, body)).status).toBe(400)
    }
    const raw = new Request(`http://x/api/bot/${BOT}/canvas/action`, { method: 'POST', body: 'not json' })
    expect((await canvasRoutes(raw, new URL(raw.url), {}, { seeyouraiHome: home, botsDir: join(home, 'bots') }))!.status).toBe(400)
  })
  test('a tap for one bot never lands in another\'s thread or canvas', async () => {
    await botsHome()
    const call = routes({ now: T0 })
    runCanvas({ action: 'show', a2ui: SURFACE }, io())
    expect((await call('POST', `/api/bot/otherbot/canvas/action`, tapBody())).status).toBe(409) // otherbot shows nothing
    expect(await readThread(home, 'otherbot', 'voice', 0)).toEqual([])
  })
  test('taps survive a restart of the daemon: the next daemon sees the log, and a tap seen twice across it is still one', async () => {
    await botsHome()
    runCanvas({ action: 'show', a2ui: SURFACE }, io())
    const first = routes({ now: T0 })
    await first('POST', `/api/bot/${BOT}/canvas/action`, tapBody())
    const second = routes({ now: at(100) }) // a new handler over the same home: nothing carried in memory
    expect(await (await second('POST', `/api/bot/${BOT}/canvas/action`, tapBody())).json()).toMatchObject({ dropped: true })
    expect(await loadTaps(home, BOT)).toHaveLength(1)
    expect(await (await second('GET', `/api/bot/${BOT}/canvas`)).json()).toMatchObject({ canvas: { kind: 'a2ui' } })
  })
  test('two taps at once are both kept (one writer at a time)', async () => {
    await botsHome()
    runCanvas({ action: 'show', a2ui: SURFACE }, io())
    const call = routes({ now: T0 })
    await Promise.all([1, 2, 3].map(n => call('POST', `/api/bot/${BOT}/canvas/action`, tapBody({ sourceComponentId: `b${n}`, context: { item: `item${n}` } }))))
    expect((await loadTaps(home, BOT)).map(t => t.sourceComponentId).sort()).toEqual(['b1', 'b2', 'b3'])
    expect(await readThread(home, BOT, 'voice', 0)).toHaveLength(3)
  })
  test('through the whole dashboard router: signed-in works, a login-only device does not, another host cannot', async () => {
    await botsHome()
    runCanvas({ action: 'show', view: 'browser', controls: CONTROLS }, io())
    const web = webRoute({ port: 0, seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: async () => false })
    expect((await web(new Request(`http://x/api/bot/${BOT}/canvas`)))!.status).toBe(200)
    expect((await web(new Request(`http://x/api/bot/${BOT}/canvas`), { access: 'login' }))!.status).toBe(403)
    const post = () => new Request(`http://x/api/bot/${BOT}/canvas/action`, {
      method: 'POST',
      body: JSON.stringify({ name: 'browser_control', surfaceId: 'browser-controls', sourceComponentId: 'next', epoch: 1 }),
    })
    expect((await web(post()))!.status).toBe(200)
    // Another computer's daemon reaches only the machine routes (chat, mail, describe); these are not among them.
    expect(hostRoute('GET', new URL(`http://x/api/bot/${BOT}/canvas`))).toBeNull()
    expect(hostRoute('POST', new URL(`http://x/api/bot/${BOT}/canvas/action`))).toBeNull()
    expect(hostRoute('POST', new URL(`http://x/api/chat/${BOT}/threads/voice/send`))).toBe('chat')
  })
  test('recordTap alone: the clock is a parameter', async () => {
    const state = (() => { const r = applyShow(emptyCanvas(BOT), { a2ui: SURFACE }, T0); if (!r.ok) throw new Error(r.error); return r.state })()
    const done = await recordTap(home, BOT, state, { name: 'pick', surfaceId: 'board', sourceComponentId: 'b1', context: {} }, T0)
    expect(done).toMatchObject({ ok: true, dropped: false, text: '[canvas tap: pick on b1]' })
    expect((await readThread(home, BOT, 'voice', 0))[0]).toMatchObject({ direction: 'in', text: '[canvas tap: pick on b1]' })
  })
})

// ---------------------------------------------------------------- the chat socket

describe('the chat socket', () => {
  type Fake = { data: ReturnType<typeof makeChatSocketData>; sent: any[]; send: (s: string) => void }
  const open = async (changes: Changes) => {
    const handler = chatWebSocketHandler()
    const ws: Fake = { data: makeChatSocketData(BOT, 'voice', home), sent: [], send(s: string) { ws.sent.push(JSON.parse(s)); changes.ping() } }
    await handler.open(ws as never)
    return { ws, close: () => handler.close(ws as never) }
  }
  const frames = (ws: Fake) => ws.sent.filter(f => f.type === 'canvas').map(f => f.canvas as CanvasState)

  test('nothing is sent for a canvas that was never used', async () => {
    await mkdir(webDir(), { recursive: true })
    const changes = new Changes()
    const { ws, close } = await open(changes)
    try { expect(frames(ws)).toEqual([]) } finally { close() }
  })
  test('a canvas already set is sent on connect; a change is sent when it happens, once', async () => {
    runCanvas({ action: 'show', view: '/schedules', title: 'Today' }, io())
    const changes = new Changes()
    const { ws, close } = await open(changes)
    try {
      expect(frames(ws).map(c => [c.kind, c.rev])).toEqual([['view', 1]])
      runCanvas({ action: 'show', a2ui: SURFACE }, io(at(1000)))
      await changes.until(() => frames(ws).length >= 2, 'the new canvas on the socket')
      expect(frames(ws).map(c => [c.kind, c.rev])).toEqual([['view', 1], ['a2ui', 2]])
      runCanvas({ action: 'clear' }, io(at(2000)))
      await changes.until(() => frames(ws).length >= 3, 'the clear on the socket')
      expect(frames(ws).at(-1)).toMatchObject({ kind: 'none', rev: 3 })
    } finally { close() }
  })
  test('a main-view request reaches an existing socket once and is skipped on connect', async () => {
    await mkdir(webDir(), { recursive: true })
    const changes = new Changes()
    const current = await open(changes)
    try {
      expect(runCanvas({ action: 'open', main_view: 'board' }, io()).isError).toBeUndefined()
      runCanvas({ action: 'show', view: '/schedules' }, io(at(1000)))
      await changes.until(() => frames(current.ws).at(-1)?.rev === 1, 'the request and subsequent show')
      expect(current.ws.sent.flatMap(frame => frame.openView ?? [])).toEqual(['board'])
      const later = await open(changes)
      try {
        expect(frames(later.ws).at(-1)?.rev).toBe(1)
        expect(later.ws.sent.flatMap(frame => frame.openView ?? [])).toEqual([])
      } finally { later.close() }
    } finally { current.close() }
  })
  test('a main-view request still reaches a socket after canvas.json was deleted and counts again', async () => {
    await mkdir(webDir(), { recursive: true })
    const changes = new Changes()
    const current = await open(changes)
    try {
      const seen = () => current.ws.sent.flatMap(f => f.openView ?? [])
      runCanvas({ action: 'open', main_view: 'board' }, io())
      await changes.until(() => seen().length >= 1, 'the first request')
      runCanvas({ action: 'open', main_view: 'schedules' }, io())
      await changes.until(() => seen().length >= 2, 'the second request')
      await rm(join(webDir(), 'canvas.json'))
      runCanvas({ action: 'open', main_view: 'activity' }, io(at(1000)))
      await changes.until(() => current.ws.sent.flatMap(f => f.openView ?? []).length >= 3, 'a request after the reset')
      expect(current.ws.sent.flatMap(f => f.openView ?? [])).toEqual(['board', 'schedules', 'activity'])
    } finally { current.close() }
  })
})

// ---------------------------------------------------------------- the real channel server

describe('over stdio, as Claude Code runs it', () => {
  test('the bot lists the tool, shows, reads, and hears the tap as a message from the person', async () => {
    await botsHome()
    await mkdir(webDir(), { recursive: true })
    await writeFile(join(webDir(), '.server-state.json'), JSON.stringify({ processed: {} }))
    const s = startChannelServer('channels/web/server.ts', { BOT_NAME: BOT, SEEYOURAI_HOME: home })
    try {
      await s.handshake()
      const tools = ((await s.call('tools/list')) as { tools: { name: string; description: string }[] }).tools
      expect(tools.map(t => t.name)).toEqual(['reply', 'react', 'ask', 'canvas'])
      const canvas = tools.find(t => t.name === 'canvas')!
      // The description teaches: say it aloud, glanceable, identifiers, prefer a view.
      expect(canvas.description.split('\n').length).toBeLessThanOrEqual(11)
      for (const w of ['Say aloud', 'glanceable', 'IDENTIFIERS', 'Prefer it', 'canvas tap', 'Please refresh']) expect(canvas.description).toContain(w)
      const call = (args: object) => s.call('tools/call', { name: 'canvas', arguments: args }) as Promise<{ isError?: boolean; content: { text: string }[] }>

      const bad = await call({ action: 'show', a2ui: [{ version: V, createSurface: { surfaceId: 'a-b' } }] })
      expect(bad.isError).toBe(true)
      expect(bad.content[0]!.text).toContain('surfaceId')

      const shown = await call({ action: 'show', a2ui: SURFACE, title: 'Board' })
      expect(shown.isError).toBeUndefined()
      expect((await loadCanvas(home, BOT))).toMatchObject({ kind: 'a2ui', title: 'Board' })

      // The person taps (the daemon route), and the bot's channel delivers it like any message.
      const call2 = routes({ now: T0 })
      const r = await call2('POST', `/api/bot/${BOT}/canvas/action`, { name: 'pick', surfaceId: 'board', sourceComponentId: 'b2', context: { item: 'item2' }, epoch: 1, thread: 'voice' })
      expect(r.status).toBe(200)
      const notes = () => s.delivered() as { content: string; meta: Record<string, string> }[]
      await s.until(() => notes().length >= 1, 'the tap delivered to the bot')
      expect(notes()[0]!.content).toBe('[canvas tap: pick on b2 — {"item":"item2"}]')
      expect(notes()[0]!.meta).toMatchObject({ thread: 'voice' })

      for (const main_view of ['board', 'board-timeline', 'schedules', 'activity']) {
        expect((await call({ action: 'open', main_view })).isError).toBeUndefined()
        expect(await loadCanvas(home, BOT)).toMatchObject({ kind: 'a2ui', rev: 1, epoch: 1, navigation: { view: main_view } })
      }
      for (const main_view of ['settings', '/bot/helperbot/board', 'https://example.com', undefined]) {
        const rejected = await call({ action: 'open', main_view })
        expect(rejected.isError).toBe(true)
        expect(rejected.content[0]!.text).toContain('main_view must be one of: board, board-timeline, schedules, activity')
      }
      expect((await loadCanvas(home, BOT)).navigation?.view).toBe('activity')

      const read = JSON.parse((await call({ action: 'read' })).content[0]!.text) as { taps: { sourceComponentId: string }[] }
      expect(read.taps.map(t => t.sourceComponentId)).toEqual(['b2'])

      expect((await call({ action: 'show', view: 'browser', controls: CONTROLS })).isError).toBeUndefined()
      const browserTap = { name: 'browser_control', surfaceId: 'browser-controls', sourceComponentId: 'slide-4', epoch: 2, thread: 'voice' }
      const tapPath = `/api/bot/${BOT}/canvas/action`
      for (const invalid of [{ epoch: 1 }, { sourceComponentId: 'missing' }, { surfaceId: 'board' }, { name: 'pick' }]) {
        expect((await call2('POST', tapPath, { ...browserTap, ...invalid })).status).toBe(409)
      }
      for (let i = 0; i < 2; i++) {
        const response = await call2('POST', tapPath, browserTap)
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ dropped: false, text: '[canvas tap: browser_control on slide-4]' })
      }
      await s.until(() => notes().length >= 3, 'both browser control taps delivered to the bot')
      expect(notes().slice(1).map(note => note.content)).toEqual(Array(2).fill('[canvas tap: browser_control on slide-4]'))
      expect(JSON.parse((await call({ action: 'read' })).content[0]!.text).taps.map((t: Tap) => t.sourceComponentId)).toEqual(['slide-4', 'slide-4'])

      expect((await call({ action: 'clear' })).isError).toBeUndefined()
      expect((await loadCanvas(home, BOT)).kind).toBe('none')
      expect((await call2('POST', tapPath, browserTap)).status).toBe(409)
    } finally {
      await s.stop()
    }
  })
})
