// LOGIN-ONLY NETWORKS, on real daemons: a caller on a network that may only sign
// in gets the sign-in page and what it needs, and NOTHING else — every route,
// every method, both listeners, sockets included. The route list is read out of
// the source, so a route added later is walked without anyone remembering to.

import { describe, expect, spyOn, test } from 'bun:test'
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { authSetPassword } from '../src/commands/auth.ts'
import { SESSION_COOKIE } from '../src/commands/auth-routes.ts'
import { isLoginOnlyPeer, loginOnlyFromEnv } from '../src/lib/access/login-only.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'
import { tlsTestPort } from './fixtures/tls-port.ts'
import { mkdtemp } from './tmp'

const PW = 'correct horse battery'
const LAN = '192.0.2.0/24'

// ------------------------------------------------------------------ the setting

describe('the setting', () => {
  test('who is held to the sign-in page', () => {
    const o = loginOnlyFromEnv({ SEEYOURAI_LOGIN_ONLY_CIDRS: `198.51.100.7/32, ${LAN} # office` })
    expect(o).toEqual({ cidrs: ['198.51.100.7/32', LAN], invalid: [] })
    for (const ip of ['192.0.2.1', '192.0.2.255', '::ffff:192.0.2.9', '198.51.100.7']) expect([ip, isLoginOnlyPeer(ip, o)]).toEqual([ip, true])
    for (const ip of ['192.0.3.1', '198.51.100.8', '127.0.0.1', '100.64.0.1', '::1']) expect([ip, isLoginOnlyPeer(ip, o)]).toEqual([ip, false])
    // On, and no address to judge: held.
    for (const ip of [null, undefined, '']) expect(isLoginOnlyPeer(ip, o)).toBe(true)
    // Off: nobody is held by this (the perimeter still decides).
    for (const ip of [null, '192.0.2.1', '127.0.0.1']) expect(isLoginOnlyPeer(ip, loginOnlyFromEnv({}))).toBe(false)
  })
})

// ------------------------------------------------------------------ the daemon

const fakeVoice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService

// 127.0.0.1 is the caller under test. [::1] is a trusted caller, for contrast.
type H = { lan: string; trusted: string; lanTls: string; home: string; logs: string[] }

async function withDaemon(o: Partial<DaemonOpts> & { password?: boolean; enforce?: boolean }, fn: (h: H) => Promise<void>) {
  const { password = true, enforce, ...daemon } = o
  const home = await mkdtemp(join(tmpdir(), 'syai-login-only-'))
  const tlsPort = tlsTestPort()
  await mkdir(join(home, 'tls'), { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await mkdir(join(home, 'bot', 'memory'), { recursive: true })
  await writeFile(join(home, 'bots', 'alphabot.env'), `BOT_DIR=${join(home, 'bot')}\nBOT_CMD=true\n`)
  const r = Bun.spawnSync(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost',
    '-keyout', join(home, 'tls', 'key.pem'), '-out', join(home, 'tls', 'cert.pem')], { stdout: 'ignore', stderr: 'ignore' })
  if (r.exitCode !== 0) throw new Error('openssl failed')
  if (password) await authSetPassword(PW, { seeyouraiHome: home })
  if (enforce) {
    const p = join(home, 'auth', 'auth.json')
    await writeFile(p, JSON.stringify({ ...JSON.parse(await readFile(p, 'utf8')), enforce: true }))
  }
  const prev = process.env.SEEYOURAI_TLS_PORT
  process.env.SEEYOURAI_TLS_PORT = String(tlsPort)
  const logs: string[] = []
  const err = spyOn(console, 'error').mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')) })
  const write = spyOn(process.stderr, 'write').mockImplementation(((c: unknown) => { logs.push(String(c)); return true }) as typeof process.stderr.write)
  let s: ReturnType<typeof startDaemon> extends Promise<infer T> ? T : ReturnType<typeof startDaemon>
  try {
    s = await startDaemon({
      port: 0, hostname: '::', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test',
      tlsAutoRenew: false, voice: fakeVoice, appApiPort: null, ownerName: null, remotePeers: async () => [],
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
      ...daemon,
    } as DaemonOpts)
  } finally {
    if (prev === undefined) delete process.env.SEEYOURAI_TLS_PORT
    else process.env.SEEYOURAI_TLS_PORT = prev
  }
  try {
    await fn({ lan: `http://127.0.0.1:${s.port}`, trusted: `http://[::1]:${s.port}`, lanTls: `https://127.0.0.1:${tlsPort}`, home, logs })
  } finally {
    err.mockRestore()
    write.mockRestore()
    s.stop()
    await rm(home, { recursive: true, force: true })
  }
}

const get = (url: string, init: RequestInit = {}) =>
  fetch(url, { redirect: 'manual', tls: { rejectUnauthorized: false }, signal: AbortSignal.timeout(20_000), ...init } as RequestInit)

// ------------------------------------------------------------------ every route

const SURFACE = ['/login', '/auth/state', '/auth/password', '/icon.svg', '/api/devices/request', '/api/devices/status']

/** Every path the daemon's route code names, an example for each pattern it matches, and the client's pages. */
async function everyRoute(): Promise<string[]> {
  const src = join(import.meta.dir, '..', 'src')
  const files = ['commands/daemon.ts', 'commands/web-routes.ts', 'commands/insight-routes.ts', 'commands/history-routes.ts', 'commands/mail-routes.ts', 'commands/terminal-routes.ts', 'commands/voice-routes.ts', 'commands/chat-routes.ts', 'commands/static-routes.ts', 'commands/bot-admin-routes.ts', 'commands/board-routes.ts', 'commands/auth-routes.ts', 'commands/device-routes.ts', 'commands/access-routes.ts', 'commands/chat-ws.ts', 'commands/app-api.ts', 'ui/App.tsx']
  const paths = new Set<string>()
  let patterns = 0
  for (const f of files) {
    const text = await readFile(join(src, f), 'utf8')
    for (const m of text.matchAll(/(['"`])(\/[A-Za-z][^'"`\s<>{}$\\]*)\1/g)) paths.add(m[2]!)
    if (f !== 'commands/app-api.ts') patterns += [...text.matchAll(/(?:=|\(|\s)\/\^\\\/(?:api|ws|bot)/g)].length
  }
  // Patterns (regexes) need an example by hand. If this count changes, a pattern
  // route was added or removed: add its example below, then update the number.
  expect(patterns).toBe(PATTERN_ROUTES)
  for (const p of [
    '/api/terminal/alphabot', '/api/terminal/alphabot/send', '/api/terminal/alphabot/kill',
    '/api/chat/alphabot', '/api/chat/alphabot/threads', '/api/chat/alphabot/threads/voice', '/api/chat/alphabot/threads/voice/send',
    '/api/chat/alphabot/attachments/a.png', '/api/chat/alphabot/attach', '/api/chat/alphabot%40otherhost/threads',
    '/api/devices/short-signin/add', '/api/devices/short-signin/remove', '/api/devices/short-signin/init',
    '/ws/chat/alphabot/voice', '/ws/chat/alphabot%40otherhost/voice',
    '/api/bot/alphabot/restart', '/api/bot/alphabot/restart-when-idle', '/api/bot/alphabot/send-command', '/api/bot/alphabot/config', '/api/bot/alphabot/provider', '/api/bot/alphabot/provider/models', '/api/bot/alphabot/harness', '/api/bot/alphabot/harness/preflight', '/api/bot/alphabot/harness/switch', '/api/bot/alphabot/telegram', '/api/bot/alphabot/billing', '/api/bot/alphabot/permission-mode', '/api/bot/alphabot/activity', '/api/bot/alphabot%40otherhost/activity', '/api/bot/alphabot/history', '/api/bot/alphabot/model', '/api/bot/alphabot/helpers', '/api/bot/alphabot/board', '/api/bot/alphabot/board/feed', '/api/bot/alphabot%40otherhost/board', '/api/bot/alphabot%40otherhost/board/feed', '/api/board/waiting', '/api/board/feed',
    '/api/bot/alphabot/state', '/api/bot/alphabot/start', '/api/bot/alphabot/stop', '/api/bot/alphabot/remove', '/api/new-bot', '/api/new-bot/plan', '/api/new-bot/models', '/api/machine', '/new',
    '/bot/alphabot', '/bot/alphabot/task/task-1', '/bot/alphabot/clone/i-3f9a0c21', '/talk', '/talk/alphabot', '/fleet', '/access', '/terminal', '/mail', '/anything-else',
    '/', '/index.html', '/favicon.ico', '/mcp/', '/mcp/x', '/healthz/x',
    // Ways of spelling a sign-in path that are not that path.
    '/login/', '/login/..%2fapi%2ffleet', '/login%2f..%2fapi/fleet', '//api/devices', '/login/../api/fleet', '/LOGIN', '/login;/api/fleet', '/auth/password/', '/auth/state/x', '/icon.svg/x',
    '/api/devices/request/x', '/api/devices/request/', '/api/devices/status/..', '/auth/', '/api/',
  ]) paths.add(p)
  return [...paths].filter(p => !SURFACE.includes(p) && p !== '/healthz').sort()
}
const PATTERN_ROUTES = 26

/** Only a refusal: 403, the sign-in redirect, or (the app API's own rule, for every caller) its 404. */
async function expectRefused(label: string, r: Response, navigation: boolean, canSignIn: boolean, path: string) {
  const body = await r.text()
  if (/^\/api\/app\/v1(\/|$)/.test(path)) {
    expect([label, r.status]).toEqual([label, 404])
    expect(body).toContain('not_found')
  } else if (navigation && canSignIn) {
    expect([label, r.status]).toEqual([label, 302])
    expect(r.headers.get('location')!.startsWith('/login?next=')).toBe(true)
    expect(body).toBe('')
  } else {
    expect([label, r.status]).toEqual([label, 403])
    expect(body).not.toContain('alphabot')
    expect(body.length).toBeLessThan(700)
  }
  expect(r.headers.get('set-cookie')).toBeNull()
}

// A path as written: fetch would normalise `..` and `//` away before sending.
async function walk(base: string, canSignIn: boolean) {
  const routes = await everyRoute()
  expect(routes.length).toBeGreaterThan(80)
  // GET first, on its own: if a gate is ever missing this fails before anything
  // that could act on a POST is sent.
  for (const p of routes) {
    await expectRefused(`GET ${p}`, await get(base + p), false, canSignIn, p)
    await expectRefused(`GET(page) ${p}`, await get(base + p, { headers: { accept: 'text/html' } }), true, canSignIn, p)
  }
  for (const p of routes) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      await expectRefused(`${method} ${p}`, await get(base + p, { method, headers: { 'content-type': 'application/json', accept: 'text/html' }, body: method === 'OPTIONS' ? undefined : '{}' }), false, canSignIn, p)
    }
  }
}

type Frame = { type: string; message?: { id: string } }
/** Open a socket, run `then` at the first message, wait for `want` of them. */
const frames = (url: string, cookie?: string, want = 0, then?: () => Promise<unknown>): Promise<{ opened: boolean; got: Frame[] }> => new Promise(resolve => {
  const ws = new WebSocket(url, { tls: { rejectUnauthorized: false }, ...(cookie ? { headers: { cookie } } : {}) } as unknown as string[])
  const r = { opened: false, got: [] as Frame[] }
  const done = () => { clearTimeout(t); resolve(r); try { ws.close() } catch { /* already */ } }
  const t = setTimeout(done, 10_000)
  ws.onopen = () => { r.opened = true; if (!want) done() }
  ws.onmessage = e => {
    r.got.push(JSON.parse(String(e.data)))
    if (r.got.length === 1) void then?.()
    if (r.got.length >= want) done()
  }
  ws.onerror = done
  ws.onclose = done
})
const socketOpens = (url: string): Promise<boolean> => new Promise(resolve => {
  const ws = new WebSocket(url.replace(/^http/, 'ws'))
  const done = (v: boolean) => { try { ws.close() } catch { /* already */ } resolve(v) }
  ws.onopen = () => done(true)
  ws.onerror = () => done(false)
  ws.onclose = () => done(false)
})

/** One raw GET, path exactly as written (fetch would tidy `..` away first). Returns the whole answer. */
const rawGet = (base: string, path: string): Promise<string> => new Promise((resolve, reject) => {
  const u = new URL(base)
  const sock = connect(Number(u.port), u.hostname.replace(/[[\]]/g, ''), () => sock.write(`GET ${path} HTTP/1.1\r\nhost: ${u.host}\r\nconnection: close\r\n\r\n`))
  let out = ''
  sock.on('data', d => { out += d }); sock.on('end', () => resolve(out)); sock.on('error', reject)
  setTimeout(() => { sock.destroy(); resolve(out) }, 5000).unref()
})

/** What the sign-in page itself needs does answer. */
async function signInWorks(base: string) {
  const page = await get(`${base}/login`, { headers: { accept: 'text/html' } })
  expect(page.status).toBe(200)
  const html = await page.text()
  expect(html).not.toContain('/next.js') // not the app's shell
  expect((await get(`${base}/icon.svg`)).status).toBe(200)
  const state = await (await get(`${base}/auth/state`)).text()
  expect(state).not.toContain('alphabot')
  // Judged by the password check itself (its own answer), not refused by the gate.
  const wrong = await get(`${base}/auth/password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"wrong"}' })
  expect(await wrong.json()).toEqual({ error: 'incorrect' })
  expect((await get(`${base}/healthz`)).status).toBe(200)
}

const HELD = { cidrs: ['127.0.0.1/32'], invalid: [] }
const NONE = { cidrs: [], invalid: [] }
const CASES: [string, Partial<DaemonOpts> & { password?: boolean; enforce?: boolean }][] = [
  // Everything that could admit the caller says yes; the login-only list still wins.
  ['listed, though loopback, a trusted CIDR and allow-any would all admit it', { loginOnly: HELD, peerAccess: { trustLoopback: true, allowAny: true, extraCidrs: '127.0.0.0/8' } }],
  ['listed, sign-in required of everyone', { loginOnly: HELD, peerAccess: { trustLoopback: true }, enforce: true }],
  ['not listed anywhere (the setting removed): still outside the perimeter', { loginOnly: NONE, peerAccess: { trustLoopback: false } }],
  ['listed, and no password configured: not even the sign-in page', { loginOnly: HELD, peerAccess: { trustLoopback: true }, password: false }],
]

describe('every route, as a caller that may only sign in', () => {
  for (const [name, o] of CASES) {
    test(`HTTP: ${name}`, async () => {
      await withDaemon(o, async h => {
        await walk(h.lan, o.password !== false)
        if (o.password !== false) await signInWorks(h.lan)
        else for (const p of SURFACE) expect([p, (await get(h.lan + p)).status]).toEqual([p, 403])
        expect(await socketOpens(`${h.lan}/ws/chat/alphabot/voice`)).toBe(false)
        expect(await socketOpens(`${h.lan}/ws/chat/alphabot%40otherhost/voice`)).toBe(false)
      })
    }, 120_000)
  }

  test('HTTPS listener: the same', async () => {
    await withDaemon(CASES[0]![1], async h => {
      await walk(h.lanTls, true)
      await signInWorks(h.lanTls)
    })
    await withDaemon(CASES[2]![1], async h => { await walk(h.lanTls, true) })
  }, 240_000)

  test('HTTPS listener: the chat socket only after signing in, and then it carries the thread', async () => {
    for (const access of [CASES[0]![1], CASES[2]![1]]) await withDaemon(access, async h => {
      const base = h.lanTls.replace('https', 'wss')
      const local = `${base}/ws/chat/alphabot/voice`
      const remote = `${base}/ws/chat/alphabot%40otherhost/voice`
      for (const url of [local, remote]) {
        expect([url, (await frames(url)).opened]).toEqual([url, false])
        for (const cookie of [`${SESSION_COOKIE}=`, `${SESSION_COOKIE}=${'a'.repeat(43)}`]) expect([url, (await frames(url, cookie)).opened]).toEqual([url, false])
      }
    })
    await withDaemon(CASES[0]![1], async h => {
      const base = h.lanTls.replace('https', 'wss')
      const r = await get(`${h.lanTls}/auth/password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PW }) })
      const cookie = r.headers.get('set-cookie')!.split(';')[0]!
      const dir = join(h.home, 'channels', 'alphabot', 'web', 'threads')
      const line = (id: string) => JSON.stringify({ direction: 'out', text: `text ${id}`, ts: '2030-01-01T00:00:00Z', id }) + '\n'
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'voice.jsonl'), line('b1'))
      const live = await frames(`${base}/ws/chat/alphabot/voice`, cookie, 2, () => appendFile(join(dir, 'voice.jsonl'), line('b2')))
      expect(live.opened).toBe(true)
      expect(live.got.map(f => [f.type, f.message?.id])).toEqual([['message', 'b1'], ['message', 'b2']])
      expect((await frames(`${base}/ws/chat/alphabot%40otherhost/voice`, cookie)).opened).toBe(true)
    })
  }, 120_000)

  test('paths exactly as written: no spelling of a sign-in path reaches anything else', async () => {
    await withDaemon(CASES[0]![1], async h => {
      for (const p of ['/login/../api/devices', '/login/%2e%2e/api/devices', '/login/..%2fapi/devices', '/login/..\\api\\devices', '//login/../api/devices', '/./api/devices', `${h.lan}/api/devices`, '/api/devices#/login', '/api/devices?/login']) {
        expect([p, (await rawGet(h.lan, p)).split('\r\n')[0]]).toEqual([p, 'HTTP/1.1 403 Forbidden'])
      }
      // The same spelling from a trusted caller does name a real route.
      expect(await rawGet(h.trusted, '/login/../api/devices')).toStartWith('HTTP/1.1 200')
    })
  }, 60_000)

  test('a bad session cookie lifts nothing; a real one lifts everything, for two hours', async () => {
    await withDaemon(CASES[0]![1], async h => {
      // The walk is not refusing for some other reason: a trusted caller is answered.
      expect((await get(`${h.trusted}/`)).status).toBe(200)
      expect((await get(`${h.trusted}/api/devices`)).status).toBe(200)
      expect(await socketOpens(`${h.trusted}/ws/chat/alphabot/voice`)).toBe(true)
      for (const cookie of [`${SESSION_COOKIE}=`, `${SESSION_COOKIE}=${'a'.repeat(43)}`, `${SESSION_COOKIE}=%E0%A4%A`, `${SESSION_COOKIE}=null`, 'sya_other_alphabot=x']) {
        expect([cookie, (await get(`${h.lan}/api/devices`, { headers: { cookie } })).status]).toEqual([cookie, 403])
      }
      const r = await get(`${h.lan}/auth/password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PW }) })
      expect(r.status).toBe(200)
      const set = r.headers.get('set-cookie')!
      expect(/Max-Age=(\d+)/.exec(set)![1]).toBe(String(2 * 3600))
      const cookie = set.split(';')[0]!
      expect((await get(`${h.lan}/api/devices`, { headers: { cookie } })).status).toBe(200)
      expect((await get(`${h.lan}/`, { headers: { cookie } })).status).toBe(200)
      expect((await get(`${h.lanTls}/api/devices`, { headers: { cookie } })).status).toBe(200)
    })
  }, 60_000)
})
