// The owner talks to each worker's Steward from the primary (docs/STEWARD.md#from-your-primary): the real worker loop, the real
// routes on the primary and the real chat files on the worker, joined by a fetch that calls the routes. Invented names, no
// network, no port, no session; "the Steward answers" is a line written as its web channel writes it.
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import type { Tailnet, TailnetNode } from '../src/access/host-credential.ts'
import type { RouteCtx } from '../src/access/index.ts'
import { authDir } from '../src/access/auth-store.ts'
import { scopeAllows } from '../src/access/scope-policy.ts'
import { OWNER_ON_PRIMARY, readSenderHeader, SENDER_HEADER } from '../src/access/sender.ts'
import { chatOf } from '../src/chat/index.ts'
import { ownerThread, setFromPrimary, stewardForPrimary } from '../src/host/owner-link.ts'
import { propose } from '../src/host/proposals.ts'
import { maintainerRoute } from '../src/host/routes.ts'
import type { StewardLink, StewardPort } from '../src/host/view.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { holdSeconds } from '../src/lib/core/hold-timeout.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { createWorkerStewards, SETTLE_MS } from '../src/workers/steward-hub.ts'
import { withWorkerStewards, workerStewardChat } from '../src/workers/steward-routes.ts'
import { parseAnswer, parseLook } from '../src/workers/steward-wire.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { NEVER_SEEN, unreadCount } from '../src/ui/chat-seen.ts'
import { runWorker } from '../src/workers/worker-agent.ts'
import { primaryPath } from '../src/workers/worker-primary.ts'
import { consumeInvite, createInvite, revokeWorker } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'

const temps: string[] = []
const stops: (() => Promise<void>)[] = []
afterAll(async () => { for (const s of stops) await s(); for (const d of temps) await rm(d, { recursive: true, force: true }) })
const temp = async () => { const d = await mkdtemp(join(tmpdir(), 'syai-ws-')); temps.push(d); return d }

const OWNER: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner' }
const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['127.0.0.1'] })
const OTHER = node({ nodeId: 'nx', name: 'demo-other', hostname: 'demo-other', ips: ['127.0.0.1'] })
const ME = node({ nodeId: 'nw', name: 'demo-linux', hostname: 'demo-linux', ips: ['100.64.0.2'] })
const THREAD = ownerThread('np')

/** Wait for something another loop does; the condition is the test, the clock only ends a broken one. */
async function until<T>(get: () => T | Promise<T>, what: string): Promise<NonNullable<T>> {
  const end = performance.now() + 4_000
  for (;;) {
    const v = await get()
    if (v) return v as NonNullable<T>
    if (performance.now() > end) throw new Error(`never: ${what}`)
    await new Promise(r => setTimeout(r, 5))
  }
}

/** A Steward on a computer, as makeMaintainer leaves it, with no session. */
function giveSteward(home: string) {
  const dir = join(home, 'bots-dir', 'steward')
  mkdirSync(dir, { recursive: true })
  mkdirSync(join(home, 'bots'), { recursive: true })
  writeFileSync(join(home, 'bots', 'steward.env'), `BOT_DIR=${dir}\nBOT_CMD=claude\nBOT_ID=id-steward\nBOT_ROLE=maintainer\n`)
}

async function rig(o: { trusted?: boolean; steward?: boolean; join?: boolean; port?: (real: StewardPort) => StewardPort; holdMs?: number } = {}) {
  const home = await temp()
  const there = await temp()
  const dir = authDir(home)
  const inv = await createInvite(dir, 'demo-linux')
  if (!inv.ok) throw new Error(inv.error)
  const keys = newWorkerKeys()
  const got = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: keys.publicKey }, Date.now())
  if (!got.ok) throw new Error(got.error)
  const enrollment = got.worker.tokenHash
  if (o.trusted !== false) await saveTrustedComputers(home, ['demo-linux'], { 'demo-linux': enrollment })
  if (o.steward !== false) giveSteward(there)
  const clock = { t: Date.now() }
  const timers = new Set<{ ms: number; fn: () => void }>()
  const world = { connected: false, primary: PRIMARY as TailnetNode, reached: true }
  const makeHub = () => createWorkerStewards({
    home, authDirPath: dir, connected: async () => world.connected, now: () => clock.t,
    after: (ms, fn) => { const t = { ms, fn }; timers.add(t); return () => { timers.delete(t) } },
  })
  let hub = makeHub()
  const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null })
  const calls: string[] = []
  const route = (req: Request, ctx: RouteCtx) => jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: home, jobs, identify: async () => null, stewards: hub, log: () => {} })
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    if (!world.reached) throw new Error('no route')
    const u = new URL(url)
    calls.push(`${init?.method ?? 'GET'} ${u.pathname}`)
    const req = new Request(url, { method: init?.method, headers: init?.headers, body: init?.body as string | undefined, signal: init?.signal })
    return (await route(req, { access: 'worker', via: 'worker', worker: { name: 'demo-linux', tokenHash: enrollment } })) ?? new Response('{"error":"not found"}', { status: 404 })
  }
  const made: string[] = []
  const status = { running: true, asking: 0 }
  /** Claude's sign-in on the worker. */
  const login = { state: 'missing' }
  /** The sessions there, and what was looked up. */
  const sessions = { of: { steward: { running: true, terminal: true }, helperbot: { running: true, terminal: true } } as Record<string, { running: boolean; terminal: boolean }>, asked: [] as string[] }
  const real = stewardForPrimary({
    home: there, status: async () => status,
    session: async bot => { sessions.asked.push(bot); const s = sessions.of[bot]; return s ? { ...s, session: `${bot}-session`, asleep: () => false } : null },
    ensure: () => ({
      harnessDir: there,
      newBotDeps: { signedIn: async () => ({ id: 'login', state: login.state }) as never },
      create: (async () => { giveSteward(there); made.push('made'); return { name: 'steward' } }) as never,
      bringUp: async (name: string) => { made.push(`started ${name}`); return { did: [] } },
    }),
  })
  const tailnet: Tailnet = { whois: async ip => (ip === '127.0.0.1' ? world.primary : ME), status: async () => ({ self: ME, peers: [PRIMARY] }) }
  const start = async (withSteward = true) => {
    const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    await mkdir(join(there, 'worker'), { recursive: true })
    await writeFile(primaryPath(there), JSON.stringify({ url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: keys.privateKey, primaryNodeId: 'np', name: 'demo-linux', joinedAt: 0 }))
    const ac = new AbortController()
    const run = runWorker({
      home: there, tailnet, fetch, env: {}, userHome: there, botDirs: [], signal: ac.signal, waitS: 0, log: () => {}, reportEvery: () => () => {},
      pause: () => new Promise(r => setTimeout(r, 5)),
      ...(withSteward ? { steward: { port: o.port ? o.port(real) : real, tick: () => new Promise<void>(r => setTimeout(r, 5)) } } : {}),
    })
    const stop = async () => { ac.abort(); await run }
    stops.push(stop)
    return { stop, run }
  }
  const call = async (path: string, ctx: RouteCtx = OWNER, body?: unknown) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })
    const res = await workerStewardChat(req, new URL(req.url), ctx, hub)
    return res ? { status: res.status, body: await res.json() as Record<string, any> } : null
  }
  const base = '/api/chat/steward%40demo-linux/threads/voice'
  return {
    home, there, dir, clock, timers, world, sessions, status, login, made, calls, real, enrollment, start, route,
    get hub() { return hub },
    restartPrimary() { hub.close(); hub = makeHub() },
    fire: (ms: number) => { for (const t of [...timers]) if (t.ms <= ms) { timers.delete(t); t.fn() } },
    send: (text: string, ctx?: RouteCtx) => call(`${base}/send`, ctx, { text }),
    answer: (card: string, choice: number) => call(`${base}/answer`, OWNER, { card, choice }),
    read: (q = '', ctx?: RouteCtx) => call(`${base}${q}`, ctx), call,
    row: async (ctx: RouteCtx = OWNER) => (await withWorkerStewards<any>([{ bot: 'helperbot' }], ctx, hub)).find(b => b.bot === 'steward@demo-linux') ?? null,
    chat: () => chatOf(there, 'steward'),
    ready: () => until(async () => (await hub.look('demo-linux'))?.steward.made, 'the first look'),
  }
}
type Rig = Awaited<ReturnType<typeof rig>>
const LINK: StewardLink = { nodeId: 'np', primary: 'demo-host', trusted: true }
const texts = async (r: Rig) => ((await r.read())!.body.messages as { text: string }[]).map(m => m.text)

describe('both directions', () => {
  test('what the owner writes reaches the Steward in its own thread, marked as its owner; what it says comes back', async () => {
    const r = await rig()
    await r.start(); await r.ready()
    const sent = await r.send('How is the disk?')
    expect(sent).toMatchObject({ status: 200, body: { ok: true } })
    const [line] = await r.chat().read(THREAD)
    expect(line).toMatchObject({ id: sent!.body.id, direction: 'in', text: 'How is the disk?', auth: OWNER_ON_PRIMARY })
    expect(line!.device).toBe(`the owner, through ${line!.via}`)
    expect(line!.from_host).toBeUndefined() // not "from another computer": it is its owner
    await r.chat().say(THREAD, 'Plenty: 200 GB free.')
    await until(async () => (await texts(r)).length === 2, 'the answer on the primary')
    expect(await texts(r)).toEqual(['How is the disk?', 'Plenty: 200 GB free.'])
    expect(await r.row()).toMatchObject({ workerSteward: 'ready', running: true, maintainer: true, remote: { host: 'demo-linux', reachable: true }, lastChat: { text: 'Plenty: 200 GB free.', replies: 1 } })
  })

  test('the row counts what it said after the owner\'s last message, so the list shows how many are unread', async () => {
    const r = await rig()
    await r.start(); await r.ready()
    expect((await r.row()).lastChat).toBeUndefined()
    for (const t of ['one', 'two']) await r.chat().say(THREAD, t)
    await until(async () => (await texts(r)).length === 2, 'two lines')
    expect(unreadCount((await r.row()).lastChat, NEVER_SEEN)).toBe(2) // the owner wrote nothing yet
    await r.send('thanks')
    await until(async () => (await texts(r)).length === 3, 'the message')
    expect((await r.row()).lastChat).toMatchObject({ direction: 'in', replies: 0 })
    for (const t of ['three', 'four', 'five']) await r.chat().say(THREAD, t)
    await until(async () => (await texts(r)).length === 6, 'three more')
    expect(unreadCount((await r.row()).lastChat, NEVER_SEEN)).toBe(3)
  })

  test('older messages that arrive after the worker lost its mark are not shown', async () => {
    let give: ((a: { ok: true; messages: never[] }) => void) | null = null
    const r = await rig({ port: real => ({ ...real, ask: () => new Promise(res => { give = res as never }) }) })
    await r.start(); await r.ready()
    const page = r.read('?limit=50&before=aaaa0001')
    const answer = await until(() => give as ((a: { ok: true; messages: never[] }) => void) | null, 'the worker was asked')
    await saveTrustedComputers(r.home, [])
    answer({ ok: true, messages: [{ direction: 'out', text: 'old words', ts: '2026-01-01T00:00:00.000Z', id: 'aaaa0000' }] as never[] })
    expect(await page).toMatchObject({ status: 404 })
  })

  test('what is typed to the Steward at that computer never goes up', async () => {
    const r = await rig()
    await r.chat().hear('main', 'private words typed here')
    await r.chat().hear('voice', 'more private words')
    await r.start(); await r.ready()
    await r.send('hello')
    await until(async () => (await texts(r)).length === 1, 'the message on the primary')
    expect(readFileSync(join(r.home, 'worker-stewards', 'demo-linux.json'), 'utf8')).not.toContain('private words')
  })

  test('older messages are read from the worker a page at a time', async () => {
    const r = await rig()
    for (let i = 0; i < 130; i++) await r.chat().say(THREAD, `line ${i}`)
    await r.start(); await r.ready()
    const newest = (await r.read('?limit=100'))!.body
    expect([newest.messages.length, newest.messages[0].text, newest.hasMore]).toEqual([100, 'line 30', true])
    const older = (await r.read(`?limit=50&before=${newest.messages[0].id}`))!.body
    expect([older.messages.length, older.messages[0].text, older.messages.at(-1).text, older.hasMore]).toEqual([30, 'line 0', 'line 29', false])
  })

  test('a message is given to the worker once, also when nobody hears what came of it', async () => {
    const seen: string[] = []
    const r = await rig({ port: real => ({ ...real, ask: async (_l, a) => { if (a.kind === 'send') seen.push(a.text); return new Promise(() => {}) } }) })
    await r.start(); await r.ready()
    const waiting = r.send('restart helperbot')
    await until(() => seen.length, 'the worker took it')
    r.fire(15_000) // taken: the first limit says nothing
    r.fire(55_000)
    expect(await waiting).toMatchObject({ status: 504, body: { error: expect.stringContaining('not known whether it arrived') } })
    await until(() => r.calls.filter(c => c.endsWith('/steward/next')).length > 5, 'more polls')
    expect(seen).toEqual(['restart helperbot'])
  })

  test('the long poll and the message are held longer than the server default', () => {
    expect(holdSeconds('GET', new URL('https://demo-host/api/worker/steward/next?wait=25'))).toBeGreaterThan(25)
    expect(holdSeconds('POST', new URL('http://demo-host/api/chat/steward%40demo-linux/threads/voice/send'))).toBeGreaterThan(55)
  })
})

describe('its Yes/No cards', () => {
  test('an ordinary card is answered once', async () => {
    const r = await rig()
    const card = await r.chat().add(THREAD, { direction: 'out', text: 'Restart helperbot?\nA. Yes\nB. No', ts: new Date().toISOString(), id: 'card0001', decision: { question: 'Restart helperbot?', choices: ['Yes', 'No'] } })
    await r.start(); await r.ready()
    expect((await r.read())!.body.messages[0].decision.choices).toEqual(['Yes', 'No'])
    expect((await r.answer(card.id, 0))!.status).toBe(200)
    expect(await r.chat().read(THREAD)).toMatchObject([{ id: 'card0001' }, { direction: 'in', choice: 0, replyTo: 'card0001', auth: OWNER_ON_PRIMARY }])
    expect(await r.answer(card.id, 1)).toMatchObject({ status: 409, body: { error: 'that card is already answered' } })
  })

  test("the Steward's own proposal is applied on that computer on Yes, not before", async () => {
    const r = await rig()
    const { proposal } = await propose(r.there, { bot: 'steward', thread: THREAD, why: 'more thought', set: { effort: 'high' } } as never)
    const saved = () => existsSync(join(r.there, 'config')) && readFileSync(join(r.there, 'config'), 'utf8').includes('high')
    await r.start(); await r.ready()
    expect(saved()).toBe(false)
    expect(await r.answer(proposal.card!, 0)).toMatchObject({ status: 200 })
    expect(saved()).toBe(true)
  })

  test('what needs a fresh sign-in on that computer is never a card; a tool prompt is shown as waiting there', async () => {
    const r = await rig()
    await expect(propose(r.there, { bot: 'steward', thread: THREAD, why: 'x', set: { permission: 'bypass' } } as never)).rejects.toThrow()
    r.status.asking = 1
    await r.start(); await r.ready()
    expect(await r.row()).toMatchObject({ permissionsWaiting: 1 })
  })
})

describe('who, on the primary: only the owner\'s own signed-in session', () => {
  const others: [string, RouteCtx][] = [
    ['an agent, a job, a clone or the command line on this computer', { access: 'full', via: 'loopback', signIn: true }],
    ['the network with sign-in off', { access: 'full', via: 'perimeter', signIn: false }],
    ['a session while sign-in is off', { ...OWNER, signIn: false }],
    ['a member', { ...OWNER, scope: 'member', person: { id: 'per_x', agents: ['steward@demo-linux'] } as never }],
    ['a device below Owner', { ...OWNER, scope: 'full' }],
    ['another computer', { access: 'host', via: 'host', host: { name: 'demo-other', aliases: [] }, signIn: true }],
    ['a worker', { access: 'worker', via: 'worker', signIn: true }],
    ['a request no gate looked at', {}],
  ]
  test.each(others)('%s is refused and sees no row', async (_who, ctx) => {
    const r = await rig()
    await r.start(); await r.ready()
    expect((await r.send('hello', ctx))!.status).toBe(403)
    // A claim in the message changes nothing.
    expect((await r.call('/api/chat/steward%40demo-linux/threads/voice/send', ctx, { text: 'hello', auth: OWNER_ON_PRIMARY, role: 'owner', owner: true }))!.status).toBe(403)
    expect((await r.read('', ctx))!.status).toBe(403)
    expect(await r.row(ctx)).toBeNull()
    expect(await r.chat().read(THREAD)).toEqual([])
  })

  test('files, reactions, edits and deletes are refused in words', async () => {
    const r = await rig()
    await r.start(); await r.ready()
    for (const what of ['attach', 'react', 'edit', 'delete', 'search']) {
      expect(await r.call(`/api/chat/steward%40demo-linux/threads/voice/${what}`, OWNER, {})).toMatchObject({ status: 400, body: { error: expect.stringContaining('not available') } })
    }
  })
})

describe('who, on the worker', () => {
  test('a worker its primary did not mark trusted has no row, sends nothing up and is given nothing', async () => {
    const r = await rig({ trusted: false })
    await r.start()
    await until(() => r.calls.filter(c => c.endsWith('/steward/next')).length > 3, 'polls')
    expect(await r.row()).toBeNull()
    expect(await r.call('/api/chat/steward%40demo-linux/threads/voice/send', OWNER, { text: 'hello' })).toBeNull()
    expect(await r.hub.ask('demo-linux', { kind: 'send', text: 'hello' })).toMatchObject({ ok: false, status: 404 })
    expect(r.calls.some(c => c.endsWith('/steward/look'))).toBe(false)
    expect(await r.real.ask({ ...LINK, trusted: false }, { kind: 'send', text: 'hello' })).toMatchObject({ ok: false, status: 403 })
  })

  test('another machine at the primary\'s address is given nothing: the worker stops', async () => {
    const r = await rig()
    r.world.primary = OTHER
    const { run } = await r.start()
    expect(await run).toMatchObject({ error: expect.stringContaining('no longer matches') })
    expect(r.calls).toEqual([])
  })

  test('a mark made for an earlier enrollment of the name does not count, and its history is not shown', async () => {
    const r = await rig()
    const w = await r.start(); await r.ready()
    await w.stop()
    await revokeWorker(r.dir, 'demo-linux')
    const inv = await createInvite(r.dir, 'demo-linux')
    if (!inv.ok) throw new Error(inv.error)
    const again = await consumeInvite(r.dir, inv.token, { nodeId: 'nz', publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!again.ok) throw new Error(again.error)
    expect(await r.row()).toBeNull()
    await saveTrustedComputers(r.home, ['demo-linux'], { 'demo-linux': again.worker.tokenHash })
    expect(await r.row()).toBeNull() // never heard from under this enrollment
  })

  test('the switch: off there means refused there, nothing more goes up, and what was kept here is dropped', async () => {
    const r = await rig()
    await r.start(); await r.ready()
    await r.send('hello')
    await until(async () => (await texts(r)).length === 1, 'the message on the primary')
    await setFromPrimary(r.there, false)
    // Whatever the primary says: the worker's end refuses it itself.
    expect(await r.real.ask(LINK, { kind: 'send', text: 'again' })).toMatchObject({ ok: false, status: 403, error: expect.stringContaining('turned off on that computer') })
    await until(async () => (await r.row())?.workerSteward === 'off', 'off on the primary')
    expect(await texts(r)).toEqual([])
    expect(await r.send('again')).toMatchObject({ status: 403 })
    expect((await r.chat().read(THREAD)).map(m => m.text)).toEqual(['hello'])
    await setFromPrimary(r.there, true)
    await until(async () => (await r.row())?.workerSteward === 'ready', 'on again')
  })

  test('changing the switch: off by any Full device, on only by the owner with a fresh sign-in, never another computer', async () => {
    const home = await temp()
    const now = Date.now()
    const set = async (on: boolean, ctx: RouteCtx) => (await maintainerRoute(new Request('http://x/api/maintainer/primary', { method: 'POST', body: JSON.stringify({ on }) }), new URL('http://x/api/maintainer/primary'), ctx, { seeyouraiHome: home, clock: () => now }))!
    const full: RouteCtx = { ...OWNER, scope: 'full' }
    expect((await set(false, { access: 'host', via: 'host', signIn: true })).status).toBe(403)
    expect(await (await set(false, full)).json()).toMatchObject({ on: false })
    expect((await set(true, full)).status).toBe(403)
    expect((await set(true, { ...OWNER, proofAt: now - 24 * 60 * 60_000 })).status).toBeGreaterThanOrEqual(400)
    expect(await (await set(true, { ...OWNER, proofAt: now - 1000 })).json()).toMatchObject({ on: true })
    expect(scopeAllows('chat', 'POST', '/api/maintainer/primary')).toBe(false)
  })

  test('a relaying computer that claims to be the owner on the primary is not believed', () => {
    const req = new Request('http://x/', { headers: { [SENDER_HEADER]: encodeURIComponent(JSON.stringify({ device: 'x', auth: OWNER_ON_PRIMARY })) } })
    expect(readSenderHeader(req)).toEqual({ device: 'x' })
  })
})

describe('offline, older, and without a Steward', () => {
  test('offline: the history kept here, also after a restart, and a message is refused at once', async () => {
    const r = await rig()
    const w = await r.start(); await r.ready()
    await r.send('hello')
    await until(async () => (await texts(r)).length === 1, 'the message on the primary')
    await w.stop()
    r.clock.t += 61_000
    r.restartPrimary()
    expect(await r.row()).toMatchObject({ workerSteward: 'offline', running: false, remote: { reachable: false } })
    expect(await texts(r)).toEqual(['hello'])
    expect(await r.send('are you there?')).toMatchObject({ status: 503, body: { error: 'demo-linux is offline. Nothing was sent.' } })
  })

  test('no Steward yet: the first message makes it and starts it', async () => {
    const r = await rig({ steward: false })
    mkdirSync(join(r.there, 'bots'), { recursive: true })
    writeFileSync(join(r.there, 'bots', 'helperbot.env'), `BOT_DIR=${r.there}\nBOT_CMD=claude\nBOT_ID=id-helper\n`)
    await r.start()
    await until(async () => r.calls.some(c => c.endsWith('/steward/look')), 'the first look')
    expect(r.made).toEqual([])
    expect(await r.send('hello')).toMatchObject({ status: 200 })
    expect(r.made).toEqual(['made', 'started steward'])
    expect((await r.chat().read(THREAD)).map(m => m.text)).toEqual(['hello'])
  })

  test('a worker with no agents at all: the first message settles its brain folder and makes it, once Claude is signed in there', async () => {
    const r = await rig({ steward: false })
    await r.start()
    await until(async () => r.calls.some(c => c.endsWith('/steward/look')), 'the first look')
    expect(await r.send('hello')).toMatchObject({ status: 409, body: { error: expect.stringContaining('not signed in') } })
    expect([r.made, existsSync(join(r.there, 'brain'))]).toEqual([[], false])
    r.login.state = 'ok'
    expect(await r.send('hello')).toMatchObject({ status: 200 })
    expect(r.made).toEqual(['made', 'started steward'])
    expect(readFileSync(join(r.there, 'config'), 'utf8')).toContain(`BRAIN_ROOT=${join(r.there, 'brain')}`)
  })

  test('a Steward turned off on that computer is not made again: it says why', async () => {
    const r = await rig({ steward: false })
    writeFileSync(join(r.there, 'config'), 'MAINTAINER=off\n')
    await r.start()
    await until(async () => r.calls.some(c => c.endsWith('/steward/look')), 'the first look')
    expect(await r.send('hello')).toMatchObject({ status: 409, body: { error: expect.stringContaining('turned off on that computer') } })
    expect(r.made).toEqual([])
  })

  test('an older worker: it says to update it, and nothing is sent', async () => {
    const r = await rig()
    r.world.connected = true
    await r.start(false)
    expect(await r.row()).toBeNull() // just started: it may be about to ask
    r.clock.t += SETTLE_MS
    expect(await r.row()).toMatchObject({ workerSteward: 'update' })
    expect(await r.send('hello')).toMatchObject({ status: 409, body: { error: 'Update demo-linux to talk to its Steward.' } })
  })

  test('an older primary: the worker keeps working and asks again later', async () => {
    const r = await rig()
    const waits: number[] = []
    const { stewardLoop } = await import('../src/workers/steward-loop.ts')
    const ac = new AbortController()
    await stewardLoop({
      port: r.real, tick: () => new Promise<void>(res => setTimeout(res, 1)), f: async () => new Response('{"error":"not found"}', { status: 404 }), url: 'https://127.0.0.1:4303', nodeId: 'np',
      signal: ac.signal, stillPrimary: async () => !ac.signal.aborted, refusals: { ok: () => {}, nextWait: () => 1, revoked: async () => false }, revoked: () => { throw new Error('not revoked') },
      wait: async ms => { waits.push(ms); ac.abort() }, waitS: 0, deadline: () => AbortSignal.timeout(1000), now: Date.now, log: () => {},
    })
    expect(waits).toEqual([60_000])
  })

  test('removing the worker removes what was kept', async () => {
    const r = await rig()
    await r.start(); await r.ready()
    const file = join(r.home, 'worker-stewards', 'demo-linux.json')
    expect(existsSync(file)).toBe(true)
    const res = await r.route(new Request('http://127.0.0.1:4300/api/workers/demo-linux/revoke', { method: 'POST' }), OWNER)
    expect(res!.status).toBe(200)
    expect(existsSync(file)).toBe(false)
    expect(await r.row()).toBeNull()
  })
})

describe('its terminal, on the worker', () => {
  test('only its own Steward is ever looked up, by the role in its own files; the primary names nothing', async () => {
    const r = await rig()
    mkdirSync(join(r.there, 'bots-dir', 'helperbot'), { recursive: true })
    writeFileSync(join(r.there, 'bots', 'helperbot.env'), `BOT_DIR=${join(r.there, 'bots-dir', 'helperbot')}\nBOT_CMD=claude\nBOT_ID=id-helper\n`)
    expect(await r.real.terminal()).toMatchObject({ session: 'steward-session' })
    expect(r.sessions.asked).toEqual(['steward'])
    expect(r.real.terminal.length).toBe(0) // it takes no argument at all
  })
  test('none yet, stopped, or on the Agent SDK: it says which, and starts or makes nothing', async () => {
    const none = await rig({ steward: false })
    // Another agent called steward, without the role, is not the Steward.
    mkdirSync(join(none.there, 'bots-dir', 'steward'), { recursive: true })
    mkdirSync(join(none.there, 'bots'), { recursive: true })
    writeFileSync(join(none.there, 'bots', 'steward.env'), `BOT_DIR=${join(none.there, 'bots-dir', 'steward')}\nBOT_CMD=claude\nBOT_ID=id-x\n`)
    expect(await none.real.terminal()).toBe('steward_none')
    expect([none.sessions.asked, none.made]).toEqual([[], []])
    const r = await rig()
    r.sessions.of.steward = { running: false, terminal: true }
    expect(await r.real.terminal()).toBe('steward_stopped')
    r.sessions.of.steward = { running: true, terminal: false }
    expect(await r.real.terminal()).toBe('steward_no_terminal')
    expect(r.made).toEqual([])
  })
  test('the same mark and switch as its chat, read again each time; settings that cannot be read are off', async () => {
    const r = await rig()
    expect([r.real.terminalAllowed(true), r.real.terminalAllowed(false)]).toEqual([true, 'steward_untrusted'])
    await setFromPrimary(r.there, false)
    expect([r.real.terminalAllowed(true), r.real.terminalAllowed(false)]).toEqual(['steward_off', 'steward_untrusted'])
    await setFromPrimary(r.there, true)
    expect(r.real.terminalAllowed(true)).toBe(true)
    await rm(join(r.there, 'config'), { force: true })
    mkdirSync(join(r.there, 'config'))
    expect(r.real.terminalAllowed(true)).toBe('steward_off')
  })
})

test('what a worker sends is rebuilt: unknown fields, bad ids and another shape of message are dropped', () => {
  const good = { direction: 'out', text: 'ok', ts: '2026-01-01T00:00:00.000Z', id: 'aaaa0001' }
  const look = parseLook({ state: { allowed: true, made: true, running: true, extra: 1 }, messages: [{ ...good, html: '<b>', maintainerProposal: 'p-1' }, { ...good, id: '../x' }, { ...good, ts: 'soon' }, 'x'], more: false })
  expect(look).toEqual({ state: { allowed: true, made: true, running: true }, messages: [good] as never, more: false })
  expect(parseLook({ messages: [] })).toBeNull()
})

test('a time a worker sends is a full ISO time, never ahead of this computer\'s clock', () => {
  const now = Date.parse('2026-01-02T00:00:00.000Z')
  const line = (o: object) => ({ direction: 'out', text: 'ok', ts: '2026-01-01T00:00:00.000Z', id: 'aaaa0001', ...o })
  const read = (o: object) => parseLook({ state: { allowed: true }, messages: [line(o)] }, now)!.messages[0]
  for (const ts of ['2026', '2026-01-01', '1', 'Jan 1 2026', '2026-01-01T00:00:00', '2026-01-01 00:00:00Z', '2026-02-30T00:00:00.000Z', '2026-01-01T25:00:00.000Z', 1767225600000]) expect([ts, read({ ts })]).toEqual([ts, undefined as never])
  expect(read({ ts: '2026-01-01T02:00:00+02:00' })!.ts).toBe('2026-01-01T00:00:00.000Z')
  expect(read({ ts: '9999-01-01T00:00:00.000Z' })!.ts).toBe('2026-01-02T00:00:00.000Z')
  // The other times on a message are held to the same rule, and so is a page of older ones.
  expect(read({ edited: '9999-01-01T00:00:00.000Z', receipt: { reached: '2026', started: '9999-01-01T00:00:00.000Z' } })).toMatchObject({ edited: '2026-01-02T00:00:00.000Z', receipt: { started: '2026-01-02T00:00:00.000Z' } })
  expect(read({ edited: '2026', receipt: { reached: '2026' } })).toEqual(line({ receipt: {} }) as never)
  expect(parseAnswer({ ok: true, messages: [line({ ts: '9999-01-01T00:00:00.000Z' })] }, now)).toMatchObject({ messages: [{ ts: '2026-01-02T00:00:00.000Z' }] })
})

test('the web channel tells the agent the ways a device got in as a list, each apart', () => {
  const said = /`auth` is how that device got in: (.*?)\. Trust these/.exec(readFileSync(join(import.meta.dir, '../channels/web/server.ts'), 'utf8'))![1]!
  expect(said).toContain('trusted network (the network alone, sign-in off), this computer (someone at the machine itself), or owner on the primary')
})
