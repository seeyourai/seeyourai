// The owner's terminal on a worker (docs/WORKERS.md#a-terminal-on-a-worker), who may use it: the real daemon and the real worker loop
// in one process, with no port and no clock of their own. The worker's calls go straight to the worker port's handler, signed as
// ever; its one connection and the page's socket are pairs made here; its shell is a stand-in that repeats what is typed.
// The rules and limits themselves are tests/worker-terminal.test.ts. Invented names.
import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authPin, authRequire } from '../src/access/auth-cli.ts'
import { authDir, createSession, revokeSession, updateAuth } from '../src/access/auth-store.ts'
import type { Tailnet, TailnetNode } from '../src/access/host-credential.ts'
import type { RouteCtx } from '../src/access/index.ts'
import { classifyRoute, FRESH_PROOF_MS, isFreshAlwaysRoute } from '../src/access/scope-policy.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { createRemoteServices } from '../src/computers/app.ts'
import { setFromPrimary, stewardForPrimary } from '../src/host/owner-link.ts'
import { terminalDoor, terminalState } from '../src/workers/terminal-door.ts'
import { TERMINAL_SECRET_HEADER, terminalLinkPath } from '../src/workers/terminal-rules.ts'
import { setTerminalSwitch } from '../src/workers/terminal-switch.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { commandProof, createWorkerCommandService, parseCommandClaim, parseCommandSpec, publicWorkerCommand, type WorkerInfo } from '../src/workers/worker-commands.ts'
import { createWorkerService } from '../src/workers/worker-service.ts'
import { consumeInvite, createInvite, revokeWorker } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys, signWorkerRequest } from '../src/workers/worker-trust.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import type { WorkerTerminalDeps } from '../src/workers/worker-terminal.ts'

const quiet = [spyOn(console, 'error').mockImplementation(() => {}), spyOn(process.stderr, 'write').mockImplementation((() => true) as never)]
const ends: (() => unknown)[] = []
afterAll(async () => { await Promise.all(ends.map(e => e())); for (const q of quiet) q.mockRestore() })

async function until<T>(get: () => T | Promise<T>, what: string): Promise<NonNullable<T>> {
  const end = performance.now() + 5_000
  for (;;) {
    const v = await get()
    if (v) return v
    if (performance.now() > end) throw new Error(`never: ${what}`)
    await Bun.sleep(3)
  }
}

const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['100.64.0.1'] })
const WORKER = node({ nodeId: 'nw', name: 'demo-linux', hostname: 'demo-linux', ips: ['100.64.0.2'] })
const tailnet = (self: TailnetNode, peers: TailnetNode[]): Tailnet => ({ whois: async ip => [self, ...peers].find(n => n.ips.includes(ip)) ?? null, status: async () => ({ self, peers }) })

const info = (o: Partial<WorkerInfo> = {}): WorkerInfo => ({
  version: '2026.12.1', os: { platform: 'Linux', release: '6.8', arch: 'x64' }, cpuCores: 4, memory: { totalBytes: 8e9, freeBytes: 4e9 }, disk: null,
  harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [], uptimeSec: 60, collectedAt: 1_800_000_000_000, terminal: { user: 'demo', setting: 'default' }, ...o,
})

type Ws = { data: unknown; send(x: string | Uint8Array): void; close(code?: number, reason?: string): void; terminate(): void; getBufferedAmount(): number }
type Served = { fetch: (req: Request, s: unknown) => Promise<Response | undefined>; websocket: { open(ws: Ws): void; message(ws: Ws, m: string | Uint8Array): void; close(ws: Ws, code: number): void } }

/** One at a time: a start replaces Bun.serve for as long as it takes. */
let starting: Promise<unknown> = Promise.resolve()
function rig(o: Parameters<typeof makeRig>[0] = {}): ReturnType<typeof makeRig> {
  const next = starting.then(() => makeRig(o))
  starting = next.catch(() => {})
  return next
}

async function makeRig(o: { trusted?: boolean; info?: Partial<WorkerInfo>; worker?: boolean; /** The Steward's session there: running (default), stopped, on the Agent SDK, or no Steward at all. */ steward?: 'stopped' | 'sdk' | 'none' } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'syai-term-p-')), away = await mkdtemp(join(tmpdir(), 'syai-term-w-'))
  await mkdir(join(home, 'bots'), { recursive: true })
  await authPin('482913', { seeyouraiHome: home })
  await authRequire('on', { seeyouraiHome: home })
  const dir = authDir(home)
  const inv = await createInvite(dir, 'demo-linux')
  if (!inv.ok) throw new Error(inv.error)
  const keys = newWorkerKeys()
  const got = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: keys.publicKey }, Date.now())
  if (!got.ok) throw new Error(got.error)
  const enrollment = got.worker.tokenHash
  const trust = (on: boolean) => on ? saveTrustedComputers(home, ['demo-linux'], { 'demo-linux': enrollment }) : saveTrustedComputers(home, [])
  await trust(o.trusted !== false)
  await mkdir(join(away, 'worker'), { recursive: true })
  await writeFile(join(away, 'worker', 'primary.json'), JSON.stringify({ url: 'https://100.64.0.1:4303', pin: 'sha256-x', cert: 'x', token: got.token, privateKey: keys.privateKey, primaryNodeId: 'np', name: 'demo-linux', joinedAt: 1 }))

  let sweepFn = () => {}
  const served: Served[] = []
  const serve = spyOn(Bun, 'serve').mockImplementation(((s: Served) => { served.push(s); return { port: 40000 + served.length, stop() {} } }) as never)
  let d: Awaited<ReturnType<typeof startDaemon>>
  try {
    d = await startDaemon({
      port: 4300, workerPort: 4303, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test',
      tlsAutoRenew: false, appApiPort: null, brainSocket: false, ownerName: null, remote: createRemoteServices({ seeyouraiHome: home, remotePeers: async () => [] } as never), peerAccess: { trustLoopback: true },
      tailnet: tailnet(PRIMARY, [WORKER]), loopbackRisks: async () => [], verifyHost: async () => ({ kind: 'unknown' }), log: () => {}, workerService: false, localRunner: false, instanceTickMs: 0, telegramSleepWatchMs: 0,
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
      socketSweepClock: { setInterval: (fn: () => void) => { sweepFn = fn; return 1 }, clearInterval: () => {} },
    } as unknown as DaemonOpts)
    ends.push(async () => { d.stop(); await rm(home, { recursive: true, force: true }); await rm(away, { recursive: true, force: true }) })
  } finally { serve.mockRestore() }
  const [main, port] = [served[0]!, served[1]!]

  /** A pair: the daemon's end is a socket of its own handlers, this end is what the test (or the worker) holds. */
  const pair = async (s: Served, req: Request, ip: string, onText: (t: string) => void, onBytes: (b: Uint8Array) => void, onClose: (code: number, reason: string) => void) => {
    let data: unknown
    const refused = await s.fetch(req, { requestIP: () => ({ address: ip }), timeout() {}, upgrade: (_r: Request, u: { data: unknown }) => { data = u.data; return true } })
    if (!data) return { refused: refused!, send: () => {}, close: () => {} }
    let closed = false
    const shut = (code: number, reason: string) => { if (closed) return; closed = true; s.websocket.close(ws, code); onClose(code, reason) }
    const ws: Ws = { data, send: x => { if (!closed) typeof x === 'string' ? onText(x) : onBytes(x) }, close: (code = 1000, reason = '') => shut(code, reason), terminate: () => shut(1006, ''), getBufferedAmount: () => 0 }
    s.websocket.open(ws)
    return { refused: null, send: (x: string | Uint8Array) => { if (!closed) s.websocket.message(ws, x) }, close: (code = 1000) => shut(code, '') }
  }

  const secrets: string[] = []
  /** The worker's dial, as worker-terminal.ts makes it but for the network. `as`: another way to come. */
  const dialWith = (as: { ip?: string; key?: string; token?: string } = {}): WorkerTerminalDeps['dial'] => async a => {
    secrets.push(a.secret)
    const path = terminalLinkPath(a.session)
    const req = new Request(`https://100.64.0.1:4303${path}`, { headers: { upgrade: 'websocket', authorization: `Bearer ${as.token ?? got.token}`, ...signWorkerRequest(as.key ?? keys.privateKey, 'GET', path, '', Date.now()), [TERMINAL_SECRET_HEADER]: a.secret } })
    const c = await pair(port, req, as.ip ?? '100.64.0.2', a.onMessage, () => {}, a.onClose)
    if (c.refused) throw new Error(`refused ${c.refused.status}`)
    return { send: c.send, queued: () => 0, close: () => c.close() }
  }
  const shell = { typed: [] as string[], ended: 0, started: 0 }
  /** The looks at the Steward's session: which one was attached to, and what came of it. */
  const steward = { attached: [] as string[], typed: [] as string[], ended: 0 }
  if (o.steward !== 'none') {
    await mkdir(join(away, 'agents', 'steward'), { recursive: true })
    await mkdir(join(away, 'bots'), { recursive: true })
    await writeFile(join(away, 'bots', 'steward.env'), `BOT_DIR=${join(away, 'agents', 'steward')}\nBOT_CMD=claude\nBOT_ID=id-steward\nBOT_ROLE=maintainer\n`)
  }
  const service = createWorkerService({
    home: away, userHome: away, tailnet: tailnet(WORKER, [PRIMARY]), env: {}, waitS: 1, log: () => {}, botDirs: async () => [], costBuckets: async () => ({}), version: '2026.12.1',
    fetch: async (url, init) => (await port.fetch(new Request(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), ...(typeof init?.body === 'string' ? { 'content-length': String(Buffer.byteLength(init.body)) } : {}) } }), { requestIP: () => ({ address: '100.64.0.2' }), timeout() {}, upgrade: () => false }))!,
    manage: { collectInfo: async () => info(o.info) },
    steward: { tick: () => new Promise<void>(res => setTimeout(res, 20)), port: stewardForPrimary({
      home: away, ensure: () => ({}) as never, status: async () => ({ running: true }),
      session: async bot => ({ session: `${bot}-session`, running: o.steward !== 'stopped', terminal: o.steward !== 'sdk', asleep: () => false }),
    }) },
    terminalParts: {
      dial: dialWith(),
      attach: found => async s => {
        steward.attached.push(found.session)
        return { write: x => { steward.typed.push(x); s.onOutput(new TextEncoder().encode(`the Steward saw ${x}`)) }, resize: () => {}, exited: new Promise(() => {}), end: async () => { steward.ended++; return 0 } }
      },
      shell: async s => (shell.started++, { write: x => { shell.typed.push(x); s.onOutput(new TextEncoder().encode(`you typed ${x}`)) }, resize: () => {}, exited: new Promise(() => {}), end: async () => { shell.ended++; return 0 } }),
    },
  })
  if (o.worker !== false) { await service.start(); ends.unshift(() => service.stop()) }

  const headers = (cookie?: string, origin = true): Record<string, string> => ({ host: '127.0.0.1:4300', ...(cookie ? { cookie } : {}), ...(origin ? { origin: 'http://127.0.0.1:4300' } : {}) })
  const call = async (path: string, cookie?: string, body?: unknown) => {
    const r = (await main.fetch(new Request(`http://127.0.0.1:4300${path}`, body === undefined ? { headers: headers(cookie) } : { method: 'POST', body: JSON.stringify(body), headers: { ...headers(cookie), 'content-type': 'application/json' } }),
      { requestIP: () => ({ address: '127.0.0.1' }), timeout() {}, upgrade: () => false }))!
    return { status: r.status, body: await r.json().catch(() => null) as Record<string, unknown> & { error?: string; reason?: string; session?: string; key?: string; workers?: { terminal: unknown }[] } }
  }
  const session = async (meta: object = {}, now = Date.now()) => `sya_session=${await createSession(dir, 'Demo phone', { now, meta: { method: 'PIN', ...meta } as never })}`
  const post = (cookie?: string, open?: unknown) => call('/api/workers/demo-linux/terminal', cookie, { cols: 80, rows: 24, ...(open === undefined ? {} : { open }) })
  /** A page's socket; with `key`, as the page itself makes it. */
  const look = async (id: string, cookie?: string, origin = true, worker = 'demo-linux', key?: string) => {
    const p = { shown: '', closed: null as null | { code: number; reason: string } }
    const c = await pair(main, new Request(`http://127.0.0.1:4300/ws/worker-terminal/${worker}?session=${id}`, { headers: { ...headers(cookie, origin), upgrade: 'websocket' } }), '127.0.0.1',
      () => {}, b => { p.shown += new TextDecoder().decode(b) }, (code, reason) => { p.closed = { code, reason } })
    if (key) c.send(JSON.stringify({ t: 'key', key }))
    return Object.assign(p, { send: c.send, close: c.close, refused: c.refused?.status ?? null })
  }
  const listed = () => until(async () => ((await call('/api/workers', await session())).body.workers?.[0] as { info?: unknown } | undefined)?.info, 'the worker reports')
  if (o.worker !== false) await listed()
  const open = async (what?: 'steward') => {
    const cookie = await session()
    const r = await post(cookie, what)
    if (r.status !== 200) throw new Error(JSON.stringify(r))
    const page = await look(r.body.session!, cookie, true, 'demo-linux', r.body.key)
    page.send('{"t":"interactive","on":true}')
    return { cookie, id: r.body.session!, key: r.body.key!, page }
  }
  return {
    home, away, dir, trust, enrollment, service, shell, steward, secrets, dialWith, call, post, look, session, open, main,
    sweep: () => { sweepFn() },
    over: async (page: { closed: unknown }) => { sweepFn(); await until(() => page.closed, 'the page is closed'); await until(() => shell.ended === 1, 'the shell is ended') },
    logs: async () => ({ primary: await readFile(join(home, 'worker-commands', 'audit.log'), 'utf8').catch(() => ''), worker: await readFile(join(away, 'worker', 'manage.log'), 'utf8').catch(() => '') }),
  }
}

const terminalLines = (s: string) => s.split('\n').filter(l => l.includes(' terminal ') || l.includes('action=terminal'))

test('opened, typed in and ended, through the real order, authorisation and connection; two lines in each log and nothing of what passed', async () => {
  const r = await rig()
  const x = await r.open()
  expect(x.page.refused).toBeNull()
  x.page.send('{"t":"in","d":"echo hidden-words"}')
  await until(() => x.page.shown.includes('you typed echo hidden-words'), 'the answer')
  const row = (await r.call('/api/workers', x.cookie)).body.workers![0]!
  expect(row.terminal).toEqual({ since: expect.any(Number), state: 'ok', steward: 'ok', user: 'demo' })
  expect((await r.service.status()).terminal).toEqual({ setting: 'default', since: expect.any(Number) })
  // The second one, from anybody.
  expect(await r.post(await r.session())).toMatchObject({ status: 409, body: { reason: 'terminal-busy' } })
  expect((await r.call('/api/workers/demo-linux/terminal/end', x.cookie, {})).status).toBe(200)
  await r.over(x.page)
  const logs = await until(async () => { const l = await r.logs(); return terminalLines(l.worker).length === 2 && terminalLines(l.primary).length === 2 ? l : null }, 'both logs')
  for (const l of [logs.primary, logs.worker]) {
    const [a, b] = terminalLines(l)
    expect(a).toMatch(/^\S+ terminal kind=shell .*session=t-[a-f0-9]{6} status=started by="Demo phone \[[\w-]+\]"$/)
    expect(b).toMatch(/^\S+ terminal .*session=t-[a-f0-9]{6} status=ended by="Demo phone \[[\w-]+\]" after=\d+s why=owner$/)
    expect(l).not.toContain('hidden-words')
    for (const secret of [r.secrets[0]!, x.key, x.id]) expect(l).not.toContain(secret)
  }
})

describe('the Steward\'s session, by the same door', () => {
  test('opened, typed in and left: only its session is attached to, no shell is started, and both logs say which kind it was', async () => {
    const r = await rig()
    const x = await r.open('steward')
    x.page.send('{"t":"in","d":"hidden-words"}')
    await until(() => x.page.shown.includes('the Steward saw hidden-words'), 'the answer')
    expect([r.steward.attached, r.shell.started, r.shell.typed]).toEqual([['steward-session'], 0, []])
    expect((await r.call('/api/workers', x.cookie)).body.workers![0]!.terminal).toMatchObject({ since: expect.any(Number), open: 'steward' })
    expect((await r.service.status()).terminal).toMatchObject({ open: 'steward' })
    // One at a time: a shell asked for now is told what is there.
    expect(await r.post(await r.session())).toMatchObject({ status: 409, body: { reason: 'terminal-busy', error: expect.stringContaining("The Steward's terminal is already open on demo-linux") } })
    x.page.close(4000)
    await until(() => r.steward.ended === 1, 'it is detached')
    const logs = await until(async () => { const l = await r.logs(); return terminalLines(l.worker).length === 2 && terminalLines(l.primary).length >= 2 ? l : null }, 'both logs')
    for (const l of [logs.primary, logs.worker]) {
      expect(terminalLines(l).every(y => y.includes(' terminal kind=steward '))).toBe(true)
      for (const secret of ['hidden-words', r.secrets[0]!, x.key, x.id, 'steward-session']) expect(l).not.toContain(secret)
    }
    // And a shell opens again after it.
    await r.open()
    expect([r.shell.started, r.steward.attached.length]).toEqual([1, 1])
  })
  test('everyone who may not open a shell may not open this: programs here, lesser devices, an old sign-in, a switched-off Terminal, sign-in off', async () => {
    const r = await rig()
    expect((await r.post(undefined, 'steward')).status).toBe(403)
    for (const scope of ['full', 'no-terminal', 'chat']) expect([scope, (await r.post(await r.session({ scope }), 'steward')).status]).toEqual([scope, 403])
    expect(await r.post(await r.session({}, Date.now() - FRESH_PROOF_MS - 1000), 'steward')).toMatchObject({ status: 403, body: { reason: 'confirm-it-is-you' } })
    expect(await r.post(await r.session({ terminal: false }), 'steward')).toMatchObject({ status: 403, body: { reason: 'device-off' } })
    await updateAuth(r.dir, s => ({ ...s, terminal: false }))
    expect((await r.post(await r.session(), 'steward')).status).toBe(403)
    await updateAuth(r.dir, s => ({ ...s, terminal: true }))
    await authRequire('off', { seeyouraiHome: r.home })
    expect((await r.post(undefined, 'steward')).status).toBe(403)
    expect([r.secrets, r.steward.attached]).toEqual([[], []])
  })
  test('the word is fixed: a session\'s name, a path or a command in its place is refused, and nothing is sent', async () => {
    const r = await rig()
    const cookie = await r.session()
    for (const bad of ['helperbot', 'steward-session', '../steward', 'steward; sh', '', 'shell', null, true, ['steward'], { session: 'x' }]) expect([bad, (await r.post(cookie, bad)).status]).toEqual([bad, 400])
    // More beside it is not read at all.
    expect((await r.call('/api/workers/demo-linux/terminal', cookie, { open: 'steward', session: 'helperbot', command: 'sh', cwd: '/' })).status).toBe(200)
    expect(r.steward.attached).toEqual(['steward-session'])
  })
  test('an older worker is told to update, gets no order, and opens no shell', async () => {
    const r = await rig({ info: { commands: ['inspect', 'claude-account', 'terminal'] } })
    expect(await r.post(await r.session(), 'steward')).toMatchObject({ status: 409, body: { reason: 'terminal-old', error: expect.stringContaining('Update this worker') } })
    expect([r.secrets, r.shell.started, r.steward.attached]).toEqual([[], 0, []])
    expect((await r.call('/api/workers', await r.session())).body.workers![0]!.terminal).toMatchObject({ state: 'ok', steward: 'old' })
    expect((await r.post(await r.session())).status).toBe(200) // its shell is as before
  })
  test('the two switches at the worker, each on its own, and the mark here', async () => {
    const r = await rig()
    await setFromPrimary(r.away, false)
    expect(await r.post(await r.session(), 'steward')).toMatchObject({ status: 502, body: { reason: 'steward-off', error: expect.stringContaining('turned off on demo-linux') } })
    await setFromPrimary(r.away, true)
    await setTerminalSwitch(r.away, 'off')
    expect(await r.post(await r.session(), 'steward')).toMatchObject({ status: 502, body: { reason: 'terminal-off' } })
    // Allowed there without the mark is for a shell; the Steward is only ever a trusted computer's.
    await setTerminalSwitch(r.away, 'on')
    await r.trust(false)
    expect(terminalState(info({ commands: ['terminal', 'terminal-steward'], terminal: { user: 'demo', setting: 'on' } }), true, false, 'steward')).toBe('untrusted')
    expect(terminalState(info({ commands: ['terminal', 'terminal-steward'], terminal: { user: 'demo', setting: 'on' } }), true, false)).toBe('ok')
    expect(await r.post(await r.session(), 'steward')).toMatchObject({ status: 409, body: { reason: 'terminal-untrusted', error: expect.stringContaining('not marked trusted') } })
    expect([r.secrets, r.steward.attached, r.shell.started]).toEqual([[], [], 0])
  })
  test('no Steward there, one that is stopped, and one with no terminal: a plain line, and nothing is opened', async () => {
    for (const [steward, reason, says] of [['none', 'steward-none', 'has no Steward yet'], ['stopped', 'steward-stopped', 'is stopped. Start it'], ['sdk', 'steward-no-terminal', 'Use the chat']] as const) {
      const r = await rig({ steward })
      expect(await r.post(await r.session(), 'steward')).toMatchObject({ status: 502, body: { reason, error: expect.stringContaining(says) } })
      expect([r.secrets, r.steward.attached, r.shell.started]).toEqual([[], [], 0])
    }
  })
  test('while it is open: talking from the primary turned off there, the worker\'s terminal off, unmarked, or signed out ends the look at it', async () => {
    const ways: ((r: Awaited<ReturnType<typeof rig>>, cookie: string) => unknown)[] = [
      r => setFromPrimary(r.away, false), r => setTerminalSwitch(r.away, 'off'), r => r.trust(false), (r, c) => revokeSession(r.dir, c.split('=')[1]!),
    ]
    await Promise.all(ways.map(async way => {
      const r = await rig()
      const x = await r.open('steward')
      await way(r, x.cookie)
      r.sweep()
      await until(() => x.page.closed, 'the page is closed')
      await until(() => r.steward.ended === 1, 'it is detached')
    }))
  })
})

describe('who may not open one', () => {
  test('on the real daemon: a program on this computer, lesser devices, and an old sign-in', async () => {
    const r = await rig()
    expect((await r.post()).status).toBe(403)
    for (const scope of ['full', 'no-terminal', 'chat']) expect([scope, (await r.post(await r.session({ scope }))).status]).toEqual([scope, 403])
    expect(await r.post(await r.session({}, Date.now() - FRESH_PROOF_MS - 1000))).toMatchObject({ status: 403, body: { reason: 'confirm-it-is-you' } })
    // An approved device, and one with its own Terminal switch off.
    expect((await r.post(await r.session({ kind: 'device', scope: 'owner' }))).status).toBe(403)
    expect(await r.post(await r.session({ terminal: false }))).toMatchObject({ status: 403, body: { reason: 'device-off' } })
    await updateAuth(r.dir, s => ({ ...s, terminal: false }))
    expect((await r.post(await r.session())).status).toBe(403)
    expect(r.secrets).toEqual([])
    expect(terminalLines((await r.logs()).primary)).toEqual([])
  })
  test('sign-in off: nobody', async () => {
    const r = await rig()
    await authRequire('off', { seeyouraiHome: r.home })
    expect((await r.post()).status).toBe(403)
    expect(r.secrets).toEqual([])
  })
  test('every other way in, at the route itself, whatever the gate let through', async () => {
    const now = Date.now()
    const owner: RouteCtx = { access: 'full', via: 'session', scope: 'owner', signIn: true, sessionKey: 'k', proofAt: now }
    const ask = async (ctx: RouteCtx) => {
      const req = new Request('http://127.0.0.1:4300/api/workers/demo-linux/terminal', { method: 'POST', body: '{}' })
      return (await terminalDoor(req, new URL(req.url), ctx, { log: () => {}, now: () => now } as never, '/nowhere'))!
    }
    const no: [string, RouteCtx][] = [
      ['an agent, a job, a clone or a program here', { access: 'full', via: 'loopback', signIn: true }],
      ['the network alone', { access: 'full', via: 'perimeter', signIn: false }],
      ['another computer', { access: 'host', via: 'host', signIn: true, host: { name: 'demo-host', aliases: [] } } as RouteCtx],
      ['a worker', { access: 'worker', via: 'worker', signIn: true, worker: { name: 'demo-linux', tokenHash: 'e1' } } as RouteCtx],
      ['a member', { ...owner, scope: 'member', person: { id: 'per_x', name: 'Demo', agents: [] } } as unknown as RouteCtx],
      ['a full device', { ...owner, scope: 'full' }],
      ['sign-in not required', { ...owner, signIn: false }],
      ['no gate looked', {}],
      ['a sign-in 5 minutes old', { ...owner, proofAt: now - FRESH_PROOF_MS }],
      ['at the computer itself, inside its window, with an old sign-in', { ...owner, local: true, localWindow: true, proofAt: now - FRESH_PROOF_MS }],
    ]
    for (const [who, ctx] of no) expect([who, (await ask(ctx)).status]).toEqual([who, 403])
    // The same request from the owner gets past the door (and finds no worker service here).
    expect((await ask(owner)).status).toBe(404)
  })
  test('the route table: opening and looking are the owner\'s, ending is not; always asks for a fresh sign-in', () => {
    expect(classifyRoute('POST', '/api/workers/demo-linux/terminal')).toBe('owner')
    expect(classifyRoute('GET', '/ws/worker-terminal/demo-linux')).toBe('owner')
    expect(classifyRoute('POST', '/api/workers/demo-linux/terminal/end')).toBe('no-terminal')
    expect(isFreshAlwaysRoute('POST', '/api/workers/demo-linux/terminal')).toBe(true)
  })
})

describe('the page\'s socket', () => {
  test('only from this dashboard\'s page, only for the session that opened it', async () => {
    const r = await rig()
    const x = await r.open()
    expect((await r.look(x.id, x.cookie, false)).refused).toBe(403)
    expect((await r.look(x.id)).refused).toBe(403)
    expect((await r.look(x.id, await r.session())).refused).toBe(404)
    expect((await r.look(x.id, x.cookie, true, 'demo-other')).refused).toBe(404)
    expect((await r.look('t-0000000000000000', x.cookie)).refused).toBe(404)
    // A lost connection: the same session comes back to the same shell.
    x.page.close(1006)
    const back = await r.look(x.id, x.cookie, true, 'demo-linux', x.key)
    expect([back.refused, back.closed]).toEqual([null, null])
    back.send('{"t":"interactive","on":true}')
    back.send('{"t":"in","d":"still me"}')
    await until(() => back.shown.includes('you typed still me'), 'the same shell answers')
    expect(r.shell.ended).toBe(0)
  })
  test('a stolen cookie and the id from the address do not take over an open terminal', async () => {
    const r = await rig()
    const x = await r.open()
    expect(Buffer.from(x.key, 'base64url')).toHaveLength(32)
    for (const key of [undefined, 'A'.repeat(43), r.secrets[0]!]) {
      const thief = await r.look(x.id, x.cookie, true, 'demo-linux', key)
      thief.send('{"t":"interactive","on":true}')
      thief.send('{"t":"in","d":"thief"}')
      expect([thief.closed?.code, thief.shown]).toEqual([4410, ''])
    }
    x.page.send('{"t":"in","d":"owner"}')
    await until(() => x.page.shown.includes('you typed owner'), 'the page goes on')
    expect([x.page.closed, r.shell.typed]).toEqual([null, ['owner']])
  })
  test('signed out, lowered, its Terminal switch off, or sign-in turned off while it is open: over at the next sweep', async () => {
    const ways: [string, number, (r: Awaited<ReturnType<typeof rig>>, cookie: string) => Promise<unknown>][] = [
      ['signed out', 4401, (r, c) => revokeSession(r.dir, c.split('=')[1]!)],
      ['lowered', 4401, r => updateAuth(r.dir, s => ({ ...s, sessions: Object.fromEntries(Object.entries(s.sessions).map(([k, v]) => [k, { ...v, scope: 'full' as const }])) }))],
      ['its switch off', 4403, r => updateAuth(r.dir, s => ({ ...s, sessions: Object.fromEntries(Object.entries(s.sessions).map(([k, v]) => [k, { ...v, terminal: false }])) }))],
      ['sign-in off', 4401, r => authRequire('off', { seeyouraiHome: r.home })],
    ]
    await Promise.all(ways.map(async ([what, code, way]) => {
      const r = await rig()
      const x = await r.open()
      r.sweep()
      await Bun.sleep(30)
      expect([what, x.page.closed]).toEqual([what, null])
      await way(r, x.cookie)
      await r.over(x.page)
      expect([what, x.page.closed?.code]).toEqual([what, code])
    }))
  })
  test('the worker revoked, unmarked, turned off at the worker, or stopped while it is open', async () => {
    const ways: [string, (r: Awaited<ReturnType<typeof rig>>) => unknown][] = [
      ['revoked', r => revokeWorker(r.dir, 'demo-linux')],
      ['unmarked', r => r.trust(false)],
      ['ended at the worker', r => r.service.endTerminal!()],
      ['stopped', r => r.service.stop()],
      ['turned off there', r => setTerminalSwitch(r.away, 'off')],
    ]
    await Promise.all(ways.map(async ([, way]) => {
      const r = await rig()
      const x = await r.open()
      await way(r)
      await r.over(x.page)
      // The worker says so once its log line is written, a moment after the shell is gone.
      await until(async () => (await r.service.status()).terminal?.since === null, 'the worker says no terminal is open')
    }))
  })
})

describe('the worker\'s side of the door', () => {
  test('not trusted, off, on without trust', async () => {
    const r = await rig({ trusted: false })
    expect(await r.post(await r.session())).toMatchObject({ status: 409, body: { reason: 'terminal-untrusted' } })
    // The primary marks it trusted; the worker says off, and off is off, though the primary has not heard of it yet.
    await r.trust(true)
    await setTerminalSwitch(r.away, 'off')
    expect(await r.post(await r.session())).toMatchObject({ status: 502, body: { reason: 'terminal-off', error: expect.stringContaining('seeyourai worker terminal on') } })
    expect(r.secrets).toEqual([])
    const lines = await until(async () => { const l = await r.logs(); return terminalLines(l.worker).length ? l : null }, 'the logs')
    expect(terminalLines(lines.primary)).toEqual([expect.stringContaining('status=refused')])
    expect(terminalLines(lines.worker)).toEqual([expect.stringContaining('status=refused')])
    await setTerminalSwitch(r.away, 'on')
    expect((await r.post(await r.session())).status).toBe(200)
  })
  test('an older worker is told to update first, and gets no order; one that is away is said so', async () => {
    const old = await rig({ info: { commands: ['inspect'] } })
    expect(await old.post(await old.session())).toMatchObject({ status: 409, body: { reason: 'terminal-old', error: expect.stringContaining('Update this computer first') } })
    const gone = await rig({ worker: false })
    expect(await gone.post(await gone.session())).toMatchObject({ status: 409, body: { reason: 'terminal-away' } })
    expect(terminalState(info({ commands: undefined }), true, true)).toBe('old')
    expect(terminalState(info({ commands: ['terminal'], terminal: { user: 'demo', setting: 'off' } }), true, true)).toBe('off')
  })
  test('the connection: another machine, another key, another token, a session nobody ordered, a secret already used', async () => {
    const r = await rig()
    const other = newWorkerKeys()
    const at = { session: 't-0000000000000000', secret: 'A'.repeat(43), signal: new AbortController().signal, onMessage: () => {}, onClose: () => {} }
    expect(r.dialWith()(at)).rejects.toThrow('refused 403')
    const x = await r.open()
    const real = { ...at, session: x.id, secret: r.secrets[1]! }
    expect(real.secret).toHaveLength(43)
    for (const as of [{ ip: '100.64.0.9' }, { ip: '127.0.0.1' }, { key: other.privateKey }, { token: 'made-up' }]) expect(r.dialWith(as)(real)).rejects.toThrow('refused 401')
    expect(r.dialWith()(real)).rejects.toThrow('refused 403')
    // The worker's connection is on the worker port only.
    const res = await r.main.fetch(new Request(`http://127.0.0.1:4300${terminalLinkPath(x.id)}`, { headers: { host: '127.0.0.1:4300' } }), { requestIP: () => ({ address: '100.64.0.2' }), timeout() {}, upgrade: () => { throw new Error('upgraded') } })
    expect(res!.status).toBe(404)
    expect(x.page.closed).toBeNull()
  })
})

describe('the order', () => {
  test('the Steward\'s: the word is part of the proof, and what an older worker reads of it is refused, so it can never become a shell', async () => {
    const steward = { ...good, open: 'steward' } as const
    expect(parseCommandSpec(steward)).toEqual(steward)
    for (const open of ['shell', 'helperbot', '', null, 1]) expect(parseCommandSpec({ ...good, open })).toBeNull()
    const r = await rig({ worker: false })
    const c = createWorkerCommandService({ home: r.home, authDirPath: r.dir, log: () => {} })
    // Not to one that does not list it, whoever asks.
    await c.reportInfo('demo-linux', info({ commands: ['terminal'] }), r.enrollment)
    expect(await c.enqueue({ worker: 'demo-linux', ...steward })).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('Update this worker') })
    // One that said it could and was put back to an older release since: it drops the word it does not know, and asks to be let run a shell's.
    await c.reportInfo('demo-linux', info({ commands: ['terminal', 'terminal-steward'] }), r.enrollment)
    if (!(await c.enqueue({ worker: 'demo-linux', ...steward })).ok) throw new Error('not taken')
    const got = (await c.claimNext('demo-linux', r.enrollment))!
    const now = parseCommandClaim({ id: got.id, kind: got.kind, ...got.order })!
    const { open: _, ...older } = now as typeof now & { open?: string }
    expect(await c.authorize('demo-linux', r.enrollment, older as typeof now, got.deliveryNonce!)).toBe(false)
    expect(commandProof('e1', 'n', older as typeof now, 'd')).not.toBe(commandProof('e1', 'n', now, 'd'))
    expect(await c.authorize('demo-linux', r.enrollment, now, got.deliveryNonce!)).toBe(true)
    c.close()
  })
  const good = { kind: 'terminal', session: 't-0123456789abcdef', secret: 'S'.repeat(43), cols: 80, rows: 24, trusted: true, by: 'Demo phone [h1]' } as const
  test('every part of it is checked, and is part of the proof', () => {
    expect(parseCommandSpec(good)).toEqual(good)
    for (const bad of [{ session: 'x' }, { session: '../t-0123456789abcdef' }, { secret: 'short' }, { cols: 5000 }, { rows: 1.5 }, { trusted: 'yes' }, { by: 'a\nstatus=ended' }, { by: '' }, { agent: 'helperbot' }]) expect(parseCommandSpec({ ...good, ...bad })).toBeNull()
    const claim = parseCommandClaim({ ...good, id: 'c-0123456789' })!
    const proof = (c: object) => commandProof('e1', 'n', { ...claim, ...c } as typeof claim, 'd')
    for (const change of [{ session: 't-0123456789abcdee' }, { secret: 'T'.repeat(43) }, { cols: 81 }, { rows: 25 }, { trusted: false }, { by: 'other' }]) expect(proof(change)).not.toBe(proof({}))
  })
  test('good for 30 seconds, only as it was sent, never again once answered; and its secret is never shown', async () => {
    const r = await rig({ worker: false })
    const clock = { t: 1_800_000_000_000 }
    const c = createWorkerCommandService({ home: r.home, authDirPath: r.dir, now: () => clock.t, log: () => {} })
    await c.reportInfo('demo-linux', info({ commands: ['terminal'] }), r.enrollment)
    const offer = async () => {
      const q = await c.enqueue({ worker: 'demo-linux', ...good })
      if (!q.ok) throw new Error(q.error)
      expect(JSON.stringify(publicWorkerCommand(q.command))).not.toContain(good.secret)
      const got = (await c.claimNext('demo-linux', r.enrollment))!
      return { claim: parseCommandClaim({ id: got.id, kind: got.kind, ...got.order })!, nonce: got.deliveryNonce! }
    }
    const a = await offer()
    expect(await c.authorize('demo-linux', r.enrollment, { ...a.claim, trusted: false } as typeof a.claim, a.nonce)).toBe(false)
    expect(await c.authorize('demo-linux', r.enrollment, a.claim, 'f'.repeat(32))).toBe(false)
    expect(await c.authorize('demo-other', r.enrollment, a.claim, a.nonce)).toBe(false)
    expect(await c.authorize('demo-linux', r.enrollment, a.claim, a.nonce)).toBe(true)
    await c.finish(a.claim.id, 'demo-linux', r.enrollment, { nonce: a.nonce, ok: true })
    expect(await c.authorize('demo-linux', r.enrollment, a.claim, a.nonce)).toBe(false) // replayed
    const b = await offer()
    clock.t += 30_000
    expect(await c.authorize('demo-linux', r.enrollment, b.claim, b.nonce)).toBe(false) // expired
    expect(await c.claimNext('demo-linux', r.enrollment)).toBeNull()
    c.close()
  })
})

test('at the worker: `worker terminal on` is a person\'s, never from an agent\'s session; off is always taken', async () => {
  const home = await mkdtemp(join(tmpdir(), 'syai-term-cli-'))
  const run = async (args: string[], o: { env?: Record<string, string>; owner?: string | null } = {}) => {
    let out = ''
    const code = await runWorkerCli(['terminal', ...args], { home, tailnet: tailnet(WORKER, []), write: (s: string) => { out += s }, env: o.env ?? {}, ownerCheck: async () => o.owner ?? null } as never)
    return { code, out }
  }
  expect((await run([])).out).toContain('only while the primary marks this computer trusted')
  expect((await run(['on'], { env: { CLAUDECODE: '1' } })).code).toBe(1)
  expect((await run(['on'], { owner: 'not the owner' })).code).toBe(1)
  expect((await run(['status'])).out).toContain('only while')
  expect((await run(['on'])).out).toContain('Terminal: ON')
  expect((await run(['off'], { env: { CLAUDECODE: '1' } })).out).toContain('Terminal: OFF')
  expect((await run(['maybe'])).code).toBe(1)
})
