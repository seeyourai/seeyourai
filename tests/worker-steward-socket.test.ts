// The live chat socket at a worker's address, on the real daemon (docs/STEWARD.md#from-your-primary): what it sends is asked again at
// every read and every sweep, never decided once when it opened. The daemon's own handlers are called directly: no port, no
// browser, no clock (a sweep runs when the test says so). Invented names.
import { afterAll, expect, spyOn, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authPin, authRequire } from '../src/access/auth-cli.ts'
import { authDir, createSession } from '../src/access/auth-store.ts'
import { accessAt } from '../src/access/index.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { createRemoteServices } from '../src/computers/app.ts'
import { createWorkerStewards } from '../src/workers/steward-hub.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'

const quiet = [spyOn(console, 'error').mockImplementation(() => {}), spyOn(process.stderr, 'write').mockImplementation((() => true) as never)]
const ends: (() => Promise<void>)[] = []
afterAll(async () => { for (const e of ends) await e(); for (const q of quiet) q.mockRestore() })

async function until(get: () => unknown, what: string): Promise<void> {
  const end = performance.now() + 4_000
  while (!get()) {
    if (performance.now() > end) throw new Error(`never: ${what}`)
    await new Promise(r => setTimeout(r, 2))
  }
}

type Served = { fetch: (req: Request, s: unknown) => Promise<Response | undefined>; websocket: { open(ws: unknown): void; close(ws: unknown): void } }
const SECRET = 'said by the Steward'
const PEER = 'said by the agent of that name'

/** `pollMs`: how often an open socket reads; an hour leaves the sweep alone with it. */
async function rig(o: { trusted: boolean; pollMs?: number }) {
  const home = await mkdtemp(join(tmpdir(), 'syai-wss-'))
  await mkdir(join(home, 'bots'), { recursive: true })
  await mkdir(join(home, 'bot'), { recursive: true })
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${join(home, 'bot')}\nBOT_CMD=true\n`)
  await authPin('482913', { seeyouraiHome: home })
  await authRequire('on', { seeyouraiHome: home })
  const dir = authDir(home)
  const inv = await createInvite(dir, 'demo-linux')
  if (!inv.ok) throw new Error(inv.error)
  const got = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: newWorkerKeys().publicKey }, Date.now())
  if (!got.ok) throw new Error(got.error)
  const enrollment = got.worker.tokenHash
  const trust = (on: boolean) => on ? saveTrustedComputers(home, ['demo-linux'], { 'demo-linux': enrollment }) : saveTrustedComputers(home, [])
  const real = createWorkerStewards({ home, authDirPath: dir, connected: async () => false })
  const n = { reads: 0 }
  const stewards = { ...real, look: (w: string) => { n.reads++; return real.look(w) } }
  let sig = 0
  /** The worker sends its chat up; false when it is not taken. */
  const says = async (...texts: string[]) => {
    const messages = texts.map((text, i) => ({ direction: 'out', text, ts: '2026-01-01T00:00:00.000Z', id: `aaaa000${i}` }))
    const r = await real.keep('demo-linux', enrollment, { state: { allowed: true, made: true, running: true }, messages, more: false, sig: (++sig).toString(16).padStart(16, '0') })
    return r.ok
  }
  const remote = createRemoteServices({ seeyouraiHome: home, remotePeers: async () => [] } as never)
  remote.proxy.read = async () => [{ direction: 'out', text: PEER, ts: '2026-01-01T00:00:00.000Z', id: 'bbbb0001' }]
  let sweepFn = () => {}
  const served: Served[] = []
  const serve = spyOn(Bun, 'serve').mockImplementation(((s: Served) => { served.push(s); return { port: 40000, stop() {} } }) as never)
  try {
    const d = await startDaemon({
      port: 4300, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test',
      tlsAutoRenew: false, appApiPort: null, brainSocket: false, ownerName: null, remote, stewards, remoteChatPollMs: o.pollMs ?? 5, peerAccess: { trustLoopback: true },
      loopbackRisks: async () => [], verifyHost: async () => ({ kind: 'unknown' }), log: () => {}, workerService: false, localRunner: false, instanceTickMs: 0, telegramSleepWatchMs: 0,
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
      socketSweepClock: { setInterval: (fn: () => void) => { sweepFn = fn; return 1 }, clearInterval: () => {} },
    } as unknown as DaemonOpts)
    ends.push(async () => { d.stop(); await rm(home, { recursive: true, force: true }) })
  } finally {
    serve.mockRestore()
  }
  if (o.trusted) { await trust(true); await says(SECRET) }

  const headers = (cookie?: string) => ({ host: '127.0.0.1:4300', ...(cookie ? { cookie } : {}) })
  const call = (path: string, cookie?: string, body?: unknown, server: object = {}) =>
    served[0]!.fetch(new Request(`http://127.0.0.1:4300${path}`, body === undefined ? { headers: headers(cookie) } : { method: 'POST', body: JSON.stringify(body), headers: { ...headers(cookie), 'content-type': 'application/json' } }),
      { requestIP: () => ({ address: '127.0.0.1' }), timeout() {}, upgrade: () => false, ...server })
  const session = async () => `sya_session=${await createSession(dir, 'PIN', { meta: { method: 'PIN' } })}`
  /** Open the chat socket; `refused` is the answer when it was not opened. */
  const dial = async (cookie?: string) => {
    let data: unknown
    const refused = await call('/ws/chat/steward%40demo-linux/voice', cookie, undefined, { upgrade: (_r: Request, u: { data: unknown }) => { data = u.data; return true } })
    const frames: { type: string; message?: { text: string } }[] = []
    const s = { refused, closed: null as number | null, texts: () => frames.flatMap(f => (f.message ? [f.message.text] : [])) }
    if (data) {
      const ws = { data, send: (f: string) => { if (s.closed === null) frames.push(JSON.parse(f)) }, close: (code: number) => { if (s.closed === null) { s.closed = code; served[0]!.websocket.close(ws) } }, terminate() {} }
      served[0]!.websocket.open(ws)
      ends.unshift(async () => ws.close(1000))
    }
    return s
  }
  type Socket = Awaited<ReturnType<typeof dial>>
  return {
    home, dir, trust, says, call, session, dial,
    /** The socket had several more turns to read (or has ended). */
    turns: async (s: Socket) => { const from = n.reads; await until(() => s.closed !== null || n.reads >= from + 4, 'more reads') },
    swept: async (s: Socket) => { sweepFn(); await until(() => s.closed !== null, 'the sweep closes it') },
    sweep: async () => { sweepFn(); await new Promise(r => setTimeout(r, 50)) },
  }
}

const HOUR = 3_600_000

test('opened by a program on this computer before the worker was trusted: nothing of its Steward, and the sweep ends it', async () => {
  const r = await rig({ trusted: false })
  const s = await r.dial()
  expect(s.refused).toBeUndefined()
  await until(() => s.texts().includes(PEER), 'the other computer answers')
  await r.sweep()
  expect(s.closed).toBeNull()
  await r.trust(true)
  await r.says(SECRET)
  await r.turns(s)
  expect(s.texts()).toEqual([PEER])
  if (s.closed === null) await r.swept(s)
  expect((await r.dial()).refused!.status).toBe(403)
})

test('the same order, swept before it reads again: the sweep alone ends it', async () => {
  const r = await rig({ trusted: false, pollMs: HOUR })
  const program = await r.dial()
  const owner = await r.dial(await r.session())
  await until(() => program.texts().length && owner.texts().length, 'the other computer answers')
  await r.trust(true)
  await r.says(SECRET)
  await r.swept(program)
  expect(program).toMatchObject({ closed: 4401 })
  expect(program.texts()).toEqual([PEER])
  // The owner's page opened its socket for the other computer: it ends too, and the next one is the Steward's.
  await until(() => owner.closed !== null, 'the owner\'s ends')
  const again = await r.dial(await r.session())
  await until(() => again.texts().includes(SECRET), 'the Steward\'s messages')
  await r.sweep()
  expect(again.closed).toBeNull()
})

const losses: [string, (r: Awaited<ReturnType<typeof rig>>, cookie: string) => Promise<unknown>][] = [
  ['the owner signs out', async (r, cookie) => expect((await r.call('/auth/logout', cookie, {}))!.status).toBe(200)],
  ['its device is revoked', async (r, cookie) => {
    const id = await accessAt(r.home).sessionHandleOf(new Request('http://127.0.0.1:4300/', { headers: { cookie } }))
    expect((await r.call('/api/devices/revoke', await r.session(), { id }))!.status).toBe(200)
  }],
  ['the worker is no longer trusted', r => r.trust(false)],
  ['sign-in is turned off', r => authRequire('off', { seeyouraiHome: r.home })],
]
test.each(losses)('open, then %s: nothing more is sent, before any sweep', async (what, lose) => {
  const r = await rig({ trusted: true })
  const cookie = await r.session()
  const s = await r.dial(cookie)
  await until(() => s.texts().includes(SECRET), 'the Steward\'s messages')
  await r.sweep()
  expect(s.closed).toBeNull()
  await lose(r, cookie)
  // Something new to say, before any sweep.
  expect(await r.says(SECRET, 'and something new')).toBe(what !== 'the worker is no longer trusted')
  await r.turns(s)
  expect(s.texts()).toEqual([SECRET]) // nor what another computer of that name says
})

test.each(losses)('open and quiet, then %s: the sweep ends it', async (_what, lose) => {
  const r = await rig({ trusted: true, pollMs: HOUR })
  const cookie = await r.session()
  const s = await r.dial(cookie)
  await until(() => s.texts().includes(SECRET), 'the Steward\'s messages')
  await r.sweep()
  expect(s.closed).toBeNull()
  await lose(r, cookie)
  await r.swept(s)
  expect(s.closed).toBe(4401)
})
