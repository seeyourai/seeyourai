// Home's Update button for ANOTHER computer, both halves:
//   - the asking side, POST /api/peers/update (commands/peer-update-routes.ts): who may press it,
//     which computer is dialled (only one found here), what is sent (nothing that chooses), and
//     how the other computer's answer comes back;
//   - the asked side, POST /api/peer/update-to-latest (commands/update-routes.ts): only another
//     computer's seeyourai may ask, never a web page; the body is never read; it looks the latest
//     release up itself and runs its own update, refused with a reason otherwise; one at a time,
//     and at most one accepted request per few minutes.
// The release lookup, the job start, the network and the clock are injected: nothing is
// updated, installed, started or dialled.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PEER_UPDATE_EVERY_MS, updateRoutes, type UpdateRouteDeps } from '../src/commands/update-routes.ts'
import { peerUpdateRoutes, type PeerUpdateOpts } from '../src/commands/peer-update-routes.ts'
import { refuseHiddenCaller } from '../src/commands/remote-services.ts'
import { takeUpdateLocks, lockHolderMe, releaseUpdateLocks } from '../src/commands/update-lock.ts'
import { writeUpdateState } from '../src/commands/update-state.ts'
import { HOST_CALL, hostRoute } from '../src/lib/access/host-credential.ts'
import { createGate } from '../src/lib/access/gate.ts'
import { loadAuth, saveAuth } from '../src/lib/access/auth-store.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'

const PEER_IP = '100.64.0.3'
const PATH = '/api/peer/update-to-latest'

let root: string
let home: string
let bin: string
let clock: number
let spawned: string[][]
let asked: number
let latest: { version: string | null; why?: string }
let latestGate: Promise<void> | null
let logs: string[]

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-peerupd-')))
  home = join(root, 'home')
  mkdirSync(home, { recursive: true })
  mkdirSync(join(root, 'harness'), { recursive: true })
  writeFileSync(join(root, 'harness', 'VERSION'), '9.9.9\n')
  // A fresh binary path per test: the route's memory (cache, single-flight, last accepted) is per binary.
  mkdirSync(join(root, 'bin'), { recursive: true })
  bin = join(root, 'bin', 'seeyourai')
  writeFileSync(bin, '#!/bin/sh\necho seeyourai 0.0.0-dev\n', { mode: 0o755 })
  // Near the real time: the home's record of a run is stamped with it.
  clock = Date.now()
  spawned = []
  asked = 0
  latest = { version: '2026.12.2' }
  latestGate = null
  logs = []
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const deps = (): UpdateRouteDeps => ({
  latest: async () => { asked++; if (latestGate) await latestGate; return latest },
  start: async cmd => { spawned.push(cmd); return { how: 'launchd', name: 'ai.seeyour.update.test' } },
  now: () => clock,
  log: l => { logs.push(l) },
})
const opts = (binary: string | null = bin) => ({ harnessDir: join(root, 'harness'), seeyouraiHome: home, port: 4399, runner: ['/x/bin/seeyourai'], deps: deps(), binary })

/** A daemon's call, as another computer's seeyourai makes it (lib/access/host-credential HOST_CALL, an IP as Host). */
const daemonHeaders = (): Record<string, string> => ({ host: '100.64.0.1:4300', 'content-type': 'application/json', ...HOST_CALL })
const fromPeer: RouteCtx = { peerIp: PEER_IP, access: 'full', via: 'perimeter', signIn: false }
const fromListedHost: RouteCtx = { peerIp: PEER_IP, access: 'host', via: 'host', host: { name: 'studio', aliases: [PEER_IP] }, signIn: true }

async function ask(o: { ctx?: RouteCtx; headers?: Record<string, string>; body?: string; method?: string; binary?: string | null } = {}) {
  const url = new URL(`http://100.64.0.1:4300${PATH}`)
  const method = o.method ?? 'POST'
  const req = new Request(url.href, { method, headers: o.headers ?? daemonHeaders(), body: method === 'POST' ? (o.body ?? '{}') : undefined })
  const r = (await updateRoutes(req, url, o.ctx ?? fromPeer, opts(o.binary === undefined ? bin : o.binary)))!
  return { status: r.status, body: (await r.json()) as any }
}
/** The job the accepted request started has ended: its locks are let go. */
const jobEnded = (id: string) => releaseUpdateLocks(home, bin, id)

describe('asked by another computer: who may', () => {
  test('a peer the network let in, and a listed host with sign-in on: accepted, the update to the latest release starts', async () => {
    for (const ctx of [fromPeer, fromListedHost]) {
      bin = join(root, 'bin', `s-${ctx.via}`)
      writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 })
      spawned = []
      const r = await ask({ ctx })
      expect(r.status).toBe(202)
      expect(r.body).toMatchObject({ ok: true, accepted: true, from: '0.0.0-dev', to: '2026.12.2' })
      expect(spawned).toEqual([['/x/bin/seeyourai', 'update', '--yes', '--version', 'v2026.12.2', '--run-id', r.body.id]])
      jobEnded(r.body.id)
    }
    expect(logs.filter(l => l.includes('ACCEPTED'))).toHaveLength(2)
    expect(logs.every(l => l.includes(PEER_IP))).toBe(true)
    expect(logs[1]).toContain('(studio)')
  })

  test('what the body says is never used: a hostile version, URL, checksum or command installs the latest release and nothing else', async () => {
    const hostile = JSON.stringify({ version: 'v2020.1.1', url: 'http://evil.example/seeyourai', sha256: 'f'.repeat(64), expect: 'b'.repeat(40), cmd: ['sh', '-c', 'id'], force: true })
    const r = await ask({ body: hostile })
    expect(r.status).toBe(202)
    expect(spawned).toEqual([['/x/bin/seeyourai', 'update', '--yes', '--version', 'v2026.12.2', '--run-id', r.body.id]])
    expect(JSON.stringify(spawned)).not.toContain('evil')
    expect(JSON.stringify(spawned)).not.toContain('2020')
    // Not even JSON: the same.
    jobEnded(r.body.id)
    clock += PEER_UPDATE_EVERY_MS + 1000
    bin = join(root, 'bin', 'other')
    writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 })
    expect((await ask({ body: 'not json at all' })).status).toBe(202)
  })

  test('not another computer: a signed-in browser, this machine, a request no gate looked at, a sign-in-only caller', async () => {
    const cases: RouteCtx[] = [
      { peerIp: PEER_IP, access: 'full', via: 'session', signIn: true },
      { peerIp: '127.0.0.1', access: 'full', via: 'loopback', signIn: true },
      { peerIp: '127.0.0.1', access: 'full', via: 'perimeter', signIn: false }, // this machine, sign-in off
      { peerIp: '::1', access: 'full', via: 'perimeter', signIn: false },
      { peerIp: PEER_IP }, // no gate
      {},
      { peerIp: PEER_IP, access: 'login', via: 'login', signIn: true },
    ]
    for (const ctx of cases) {
      const r = await ask({ ctx })
      expect([ctx, r.status, r.body.reason]).toEqual([ctx, 403, 'not-a-peer'])
    }
    expect(spawned).toEqual([])
    expect(asked).toBe(0)
    expect(logs.filter(l => l.includes('REFUSED'))).toHaveLength(cases.length)
  })

  test('a web page cannot: Origin, Sec-Fetch, no call header, a name as Host, a cookie: each refused, nothing looked up', async () => {
    const variants: Record<string, string>[] = [
      { ...daemonHeaders(), origin: 'http://evil.example' },
      { ...daemonHeaders(), origin: 'http://100.64.0.1:4300' }, // even "our own" page
      { ...daemonHeaders(), 'sec-fetch-site': 'cross-site' },
      { ...daemonHeaders(), 'sec-fetch-mode': 'no-cors' },
      { host: '100.64.0.1:4300', 'content-type': 'text/plain' }, // a form post: no call header
      { ...daemonHeaders(), host: 'studio.example.ts.net:4300' },
      { ...daemonHeaders(), cookie: 'sya_session=abc' },
    ]
    for (const headers of variants) {
      const r = await ask({ headers })
      expect([headers, r.status, r.body.reason]).toEqual([headers, 403, 'not-a-daemon'])
    }
    expect(spawned).toEqual([])
    expect(asked).toBe(0)
  })

  test('POST only', async () => {
    expect((await ask({ method: 'GET' })).status).toBe(405)
    expect(spawned).toEqual([])
  })
})

describe('asked by another computer: why not', () => {
  test('a source checkout is not updated from another computer', async () => {
    const r = await ask({ binary: null })
    expect(r).toMatchObject({ status: 409, body: { accepted: false, reason: 'source-checkout' } })
    expect(r.body.error).toContain('source checkout')
    expect(asked).toBe(0)
  })

  test('already updating: an update holds the lock (the command line, this dashboard)', async () => {
    const got = takeUpdateLocks(home, bin, lockHolderMe('cli-run'))
    expect(got.ok).toBe(true)
    const r = await ask()
    expect(r).toMatchObject({ status: 409, body: { reason: 'updating' } })
    expect(spawned).toEqual([])
    if (got.ok) got.release()
  })

  test('already on the latest, the latest is older (a downgrade), the lookup failed: each said, nothing started', async () => {
    // This test binary runs 0.0.0-dev (no tag in a tree with none).
    latest = { version: null, why: 'GitHub answered 503' }
    let r = await ask()
    expect(r).toMatchObject({ status: 503, body: { reason: 'lookup-failed' } })
    expect(r.body.error).toContain('GitHub answered 503')
    clock += 2 * 60_000 // past the one-minute cache
    latest = { version: '0.0.0-dev' }
    r = await ask()
    expect(r).toMatchObject({ status: 409, body: { reason: 'up-to-date' } })
    clock += 2 * 60_000
    latest = { version: '0.0.0-alpha' }
    r = await ask()
    expect(r).toMatchObject({ status: 409, body: { reason: 'downgrade' } })
    expect(spawned).toEqual([])
  })

  test('one accepted request per few minutes: the next is refused until then, even after the run ended', async () => {
    const first = await ask()
    expect(first.status).toBe(202)
    jobEnded(first.body.id)
    const again = await ask()
    expect(again).toMatchObject({ status: 429, body: { reason: 'too-soon' } })
    expect(again.body.error).toContain('ask again in 5 min')
    clock += PEER_UPDATE_EVERY_MS - 60_000
    expect((await ask()).status).toBe(429)
    clock += 2 * 60_000
    expect((await ask()).status).toBe(202)
    expect(spawned).toHaveLength(2)
  })

  test('the few minutes outlive a restart: a run the home recorded a minute ago counts', async () => {
    await writeUpdateState(home, { id: 'x', pid: 1, state: 'done', startedAt: new Date(clock - 60_000).toISOString(), from: 'dashboard', dir: bin, outcome: 'rolled-back' })
    const r = await ask()
    expect(r).toMatchObject({ status: 429, body: { reason: 'too-soon' } })
    expect(asked).toBe(0)
    // Another binary's run is not this one's.
    await writeUpdateState(home, { id: 'y', pid: 1, state: 'done', startedAt: new Date(clock - 60_000).toISOString(), from: 'cli', dir: join(root, 'elsewhere') })
    expect((await ask()).status).toBe(202)
  })

  test('one at a time: a second request while the first is still looking up the release is refused', async () => {
    let open!: () => void
    latestGate = new Promise(r => { open = r })
    const first = ask()
    await Bun.sleep(0)
    const second = await ask()
    expect(second).toMatchObject({ status: 409, body: { reason: 'updating' } })
    open()
    expect((await first).status).toBe(202)
    expect(spawned).toHaveLength(1)
    expect(asked).toBe(1)
  })
})

describe('the gate', () => {
  test('it is a machine route, POST only, so a listed host is let in with sign-in on and nobody else is', async () => {
    expect(hostRoute('POST', new URL(`http://x${PATH}`))).toBe('update')
    expect(hostRoute('GET', new URL(`http://x${PATH}`))).toBeNull()
    expect(hostRoute('POST', new URL('http://x/api/harness/update'))).toBeNull()

    const dir = mkdtempSync(join(tmpdir(), 'syai-peerupd-gate-'))
    try {
      await saveAuth(dir, { ...(await loadAuth(dir)), enforce: true, pinHash: 'x' })
      const verdicts: Record<string, any> = { [PEER_IP]: { kind: 'listed', name: 'studio', aliases: [], chat: false }, '100.64.0.4': { kind: 'unlisted', name: 'attic' } }
      const gate = createGate({
        authDirPath: dir, peerAccess: { trustLoopback: true }, loginOnly: { cidrs: [] },
        verifyHost: async ip => verdicts[String(ip)] ?? { kind: 'unknown' }, tokenOf: () => undefined, logRefusal: () => {}, log: () => {},
      })
      const at = (ip: string, headers: Record<string, string>) => {
        const req = new Request(`http://100.64.0.1:4300${PATH}`, { method: 'POST', headers })
        return gate(req, new URL(req.url), ip)
      }
      const listed = await at(PEER_IP, daemonHeaders())
      expect('response' in listed ? null : listed.via).toBe('host')
      const unlisted = await at('100.64.0.4', daemonHeaders())
      expect('response' in unlisted ? unlisted.response.status : null).toBe(401)
      // A browser on a listed machine: no call header, so not a host call.
      const browser = await at(PEER_IP, { host: '100.64.0.1:4300', origin: 'http://100.64.0.1:4300' })
      expect('response' in browser ? browser.response.status : null).toBe(401)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a computer hidden here is refused before the route', async () => {
    const req = new Request(`http://100.64.0.1:4300${PATH}`, { method: 'POST', headers: daemonHeaders() })
    const r = await refuseHiddenCaller(req, new URL(req.url), fromPeer, ref => (ref.ip === PEER_IP ? { name: 'studio', ip: PEER_IP } as never : undefined))
    expect(r?.status).toBe(403)
  })
})

// ------------------------------------------------------------------ the asking side

type Sent = { url: string; init: RequestInit }
const PEERS = [
  { name: 'laptop', ip: '100.64.0.1', port: 4300, reachable: true, self: true, online: true, os: 'darwin', version: '2026.12.2' },
  { name: 'studio', ip: PEER_IP, port: 4300, reachable: true, self: false, online: true, os: 'linux', version: '2026.12.1' },
  { name: 'attic', ip: '100.64.0.5', port: 4300, reachable: false, self: false, online: false, os: 'linux', version: '2026.12.1' },
  { name: 'den', ip: '100.64.0.6', port: 4300, reachable: true, self: false, online: true, os: 'linux', version: '2026.12.1' },
]
const remote = (hidden: string[] = []): PeerUpdateOpts['remote'] => ({
  computers: {
    get: async () => ({ peers: PEERS as never, hidden: [] }),
    hiddenAs: ref => (hidden.includes(String(ref.name)) ? ({ name: String(ref.name), ip: '' } as never) : undefined),
    forget: async () => 'unknown',
    setHidden: async () => 'unknown',
  },
})

async function press(o: { name?: unknown; access?: 'full' | 'login'; origin?: string; method?: string; reply?: (s: Sent) => Promise<Response>; hidden?: string[]; body?: unknown } = {}) {
  const sent: Sent[] = []
  const url = new URL('http://100.64.0.1:4300/api/peers/update')
  const headers: Record<string, string> = { host: '100.64.0.1:4300', 'content-type': 'application/json', ...(o.origin ? { origin: o.origin } : {}) }
  const method = o.method ?? 'POST'
  const req = new Request(url.href, { method, headers, body: method === 'POST' ? JSON.stringify(o.body ?? { name: o.name ?? 'studio' }) : undefined })
  const r = (await peerUpdateRoutes(req, url, { access: o.access ?? 'full', peerIp: '127.0.0.1' }, {
    remote: remote(o.hidden),
    fetch: async (u, init) => { const s = { url: u, init: init ?? {} }; sent.push(s); return o.reply ? o.reply(s) : Response.json({ ok: true, accepted: true, from: '2026.12.1', to: '2026.12.2', id: 'r1' }, { status: 202 }) },
    log: l => { logs.push(l) },
  }))!
  return { status: r.status, body: (await r.json()) as any, sent }
}

describe('asking another computer: who may press it', () => {
  test('full access from this dashboard\'s own page only, POST only', async () => {
    expect((await press({ access: 'login' })).status).toBe(403)
    expect((await press({ origin: 'http://evil.example' })).status).toBe(403)
    expect((await press({ origin: 'null' })).status).toBe(403)
    expect((await press({ method: 'GET' })).status).toBe(405)
    const ok = await press({ origin: 'http://100.64.0.1:4300' })
    expect(ok.status).toBe(200)
    expect((await press({ access: 'login' })).sent).toEqual([])
  })

  test('only a computer found here is dialled: not a made-up name, an IP, a URL, this one, an offline or a hidden one', async () => {
    for (const name of ['', 'nowhere', '100.64.0.9', 'http://evil.example', 'studio.evil.example', 7]) {
      const r = await press({ name })
      expect([name, r.sent.length]).toEqual([name, 0])
      expect([400, 404]).toContain(r.status)
    }
    expect((await press({ name: 'laptop' })).status).toBe(404)
    expect((await press({ name: 'attic' })).status).toBe(404)
    const hidden = await press({ name: 'den', hidden: ['den'] })
    expect(hidden.status).toBe(409)
    expect(hidden.sent).toEqual([])
  })
})

describe('asking another computer: what is sent', () => {
  test('one POST to its discovered address, as a host call with an empty body: a version the page sent is not passed on', async () => {
    const r = await press({ body: { name: 'studio', version: 'v2020.1.1', url: 'http://evil.example' } })
    expect(r.sent).toHaveLength(1)
    const s = r.sent[0]!
    expect(s.url).toBe(`http://${PEER_IP}:4300/api/peer/update-to-latest`)
    expect(s.init.method).toBe('POST')
    expect(s.init.body).toBe('{}')
    expect(s.init.redirect).toBe('manual')
    const h = s.init.headers as Record<string, string>
    expect(h['x-seeyourai-call']).toBe('host')
    expect(Object.keys(h).map(k => k.toLowerCase())).not.toContain('cookie')
    expect(Object.keys(h).map(k => k.toLowerCase())).not.toContain('origin')
    expect(r.body).toEqual({ peer: 'studio', accepted: true, text: 'updating', from: '2026.12.1', to: '2026.12.2' })
  })
})

describe('asking another computer: its answer', () => {
  const answer = (status: number, body: unknown) => async () => Response.json(body, { status })

  test('a refusal comes back as an answer with its reason, never as an error the page throws on', async () => {
    const r = await press({ reply: answer(409, { ok: false, accepted: false, reason: 'up-to-date', error: 'already on the latest release (2026.12.2)' }) })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ peer: 'studio', accepted: false, reason: 'up-to-date', text: 'already on the latest release (2026.12.2)' })
    expect(r.body.error).toBeUndefined()
    const soon = await press({ reply: answer(429, { reason: 'too-soon', error: 'ask again in 3 min' }) })
    expect(soon.body).toMatchObject({ accepted: false, reason: 'too-soon' })
    // A reason it does not know is not repeated as one; its words are tidied.
    const odd = await press({ reply: answer(403, { reason: '<script>', error: 'no\u0007 way\n' }) })
    expect(odd.body).toMatchObject({ accepted: false, reason: 'refused', text: 'no  way' })
  })

  test('too old to know the endpoint: 404, or the plain sign-in answer its gate gives an unknown path', async () => {
    for (const reply of [answer(404, { error: 'not found' }), async () => new Response('Not Found', { status: 404 }), answer(401, { error: 'sign-in is required', login: '/login' })]) {
      const r = await press({ reply })
      expect(r.body).toMatchObject({ accepted: false, reason: 'too-old' })
      expect(r.body.text).toContain('too old to be updated from here')
    }
    // A newer one's sign-in refusal names what to do: that is passed on, not "too old".
    const unlisted = await press({ reply: answer(401, { error: "sign-in is required here, and this host does not know 'laptop' yet. On this host run: seeyourai auth hosts add laptop" }) })
    expect(unlisted.body).toMatchObject({ accepted: false, reason: 'refused' })
    expect(unlisted.body.text).toContain('auth hosts add laptop')
  })

  test('a redirect is not followed; not reaching it at all is the only error', async () => {
    expect((await press({ reply: async () => new Response(null, { status: 302, headers: { location: 'http://evil.example' } }) })).body).toMatchObject({ accepted: false, reason: 'refused' })
    const slow = await press({ reply: async () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }) } })
    expect(slow.status).toBe(504)
    const down = await press({ reply: async () => { throw new Error('ECONNREFUSED') } })
    expect(down.status).toBe(502)
    expect(down.body.error).toContain('could not be reached')
  })

  test('both halves together: the press reaches the other computer\'s route, which installs ITS latest release', async () => {
    const r = await press({
      body: { name: 'studio', version: 'v2020.1.1' },
      reply: async s => {
        const u = new URL(s.url)
        const headers = { ...(s.init.headers as Record<string, string>), host: u.host }
        const req = new Request(s.url, { method: s.init.method, headers, body: s.init.body as string })
        return (await updateRoutes(req, u, fromPeer, opts()))!
      },
    })
    expect(r.body).toMatchObject({ peer: 'studio', accepted: true, from: '0.0.0-dev', to: '2026.12.2' })
    expect(spawned).toEqual([['/x/bin/seeyourai', 'update', '--yes', '--version', 'v2026.12.2', '--run-id', expect.any(String)]])
    expect(logs.some(l => l.includes('asked studio') && l.includes('accepted'))).toBe(true)
  })
})
