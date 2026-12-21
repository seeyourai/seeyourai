// PIN SIGN-IN on real daemons: both listeners, sockets, /mcp, every route named in
// the source; and the sign-in itself. Whose mail is whose: mail-origin.test.ts.
//
// A test can only dial from this machine. With `trustLoopback: false` that is not
// enough to be let in, so 127.0.0.1 stands in for any other device.

import { expect, spyOn } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { authDir, createSession, loadAuth, saveAuth, updateAuth } from '../src/access/auth-store.ts'
import type { PinGuard } from '../src/access/pin-guard.ts'
import { cookieOf, DEVICE, get, PIN, post, PW, said, signIn, withDaemon } from './fixtures/live-daemon.ts'
import { mkdtemp } from './tmp'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe } = needs('listen')

/** Does a chat socket open? */
const opens = (url: string, headers: Record<string, string> = {}) => new Promise<boolean>(done => {
  const ws = new WebSocket(url, { headers, tls: { rejectUnauthorized: false } } as unknown as string[])
  ws.onopen = () => { ws.close(); done(true) }
  ws.onerror = () => done(false)
})

async function routes(): Promise<string[]> {
  const paths = new Set<string>()
  // Found, not listed: a route file that is new or moved is checked without anyone remembering to add it here.
  const src = join(import.meta.dir, '..', 'src')
  const files = ['commands/daemon.ts', ...[...new Bun.Glob('**/*routes.ts').scanSync(src)].sort()]
  expect(files.length).toBeGreaterThan(50)
  for (const f of files) {
    const text = await readFile(join(src, f), 'utf8')
    for (const m of text.matchAll(/(['"`])(\/[A-Za-z][^'"`\s<>{}$\\]*)\1/g)) paths.add(m[2]!)
  }
  for (const p of ['/', '/bot/alphabot', '/fleet', '/api/terminal/alphabot', '/api/terminal/alphabot/send', '/api/chat/alphabot/threads', '/api/bot/alphabot/config', '/api/bot/alphabot/board', '/api/bot/alphabot/start', '/ws/chat/alphabot/voice', '/mcp', '/healthz/x', '/anything']) paths.add(p)
  const open = new Set(['/healthz', '/login', '/auth/state', '/auth/pin', '/auth/password', '/auth/logout', '/auth/login/begin', '/auth/login/finish', '/auth/register/begin', '/auth/register/finish', '/auth/local/', '/icon.svg', '/icon-small.svg', '/manifest.webmanifest', '/api/devices/request', '/api/devices/status'])
  return [...paths].filter(p => !open.has(p) && !p.startsWith('/api/app'))
}

describe('the gate, on both listeners', () => {
  test('on: every route, /mcp and sockets want a session; the sign-in page does not', async () => {
    await withDaemon({ mode: 'on', ...DEVICE }, async h => {
      const all = await routes()
      expect(all.length).toBeGreaterThan(45)
      for (const base of [h.http, h.https]) {
        for (const p of all) for (const method of ['GET', 'POST']) {
          const r = await get(base + p, { method })
          expect([base === h.http, method, p, r.status]).toEqual([base === h.http, method, p, 401])
        }
        for (const p of ['/healthz', '/login', '/auth/state', '/icon.svg', '/manifest.webmanifest']) expect([p, (await get(base + p)).status]).toEqual([p, 200])
        // Fleet names are not for someone who has not signed in.
        expect(await (await get(`${base}/manifest.webmanifest`)).text()).not.toContain('alphabot')
        expect(await opens(`${base.replace('http', 'ws')}/ws/chat/alphabot/voice`)).toBe(false)
      }
      const c = await signIn(h.http)
      for (const base of [h.http, h.https]) {
        expect((await get(`${base}/api/fleet`, { headers: c })).status).toBe(200)
        expect(await opens(`${base.replace('http', 'ws')}/ws/chat/alphabot/voice`, c)).toBe(true)
      }
      const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }
      expect((await post(`${h.http}/mcp`, init, { accept: 'application/json, text/event-stream' })).status).toBe(401)
      expect((await post(`${h.http}/mcp`, init, { accept: 'application/json, text/event-stream', ...c })).status).toBe(200)
    })
  }, 60_000)

  test('off, and watch: the same doors stay open', async () => {
    for (const mode of [undefined, 'watch'] as const) {
      await withDaemon({ ...(mode ? { mode } : {}), ...DEVICE }, async h => {
        for (const p of ['/', '/api/fleet', '/api/identity', '/api/devices']) expect([p, (await get(h.http + p)).status]).toEqual([p, 200])
        expect(await opens(`${h.ws}/ws/chat/alphabot/voice`)).toBe(true)
        expect(h.logs.some(l => l.includes('SIGN-IN WATCH'))).toBe(mode === 'watch')
      })
    }
  }, 30_000)

  test('someone at this machine is let in; a proxy on it (Tailscale Serve) is not', async () => {
    await withDaemon({ mode: 'on' }, async h => {
      await updateAuth(join(h.home, 'auth'), s => ({ ...s, remoteSignIn: { pin: true } }))
      expect((await get(`${h.http}/api/fleet`)).status).toBe(200)
      const serve = { host: 'homebot.example.ts.net', 'x-forwarded-for': '100.64.0.9', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'homebot.example.ts.net' }
      for (const base of [h.http, h.https]) {
        expect((await get(`${base}/api/fleet`, { headers: serve })).status).toBe(401)
        expect((await get(`${base}/api/fleet`, { headers: { 'tailscale-user-login': 'owner@example.com' } })).status).toBe(401)
        expect(await opens(`${base.replace('http', 'ws')}/ws/chat/alphabot/voice`, { 'x-forwarded-for': '100.64.0.9' })).toBe(false)
      }
      const ok = await post(`${h.http}/auth/pin`, { pin: PIN }, { 'x-forwarded-for': '100.64.0.9', 'x-forwarded-proto': 'https' })
      expect(ok.headers.get('set-cookie')).toContain('Secure')
      expect((await get(`${h.http}/api/fleet`, { headers: { ...serve, cookie: cookieOf(ok) } })).status).toBe(200)
    })
  }, 30_000)
})

describe('the PIN', () => {
  test('once, for 12 hours here (this computer is loopback), in a cookie a page cannot read', async () => {
    await withDaemon({ mode: 'on', ...DEVICE }, async h => {
      expect(await (await get(`${h.http}/auth/state`)).json()).toMatchObject({ configured: true, hasPin: true, hasPassword: false, authenticated: false })
      for (const bad of [{}, { pin: 482913 }, { pin: '12345' }, { pin: 'abcdef' }, null]) expect([bad, (await post(`${h.http}/auth/pin`, bad)).status]).toEqual([bad, 400])
      expect((await get(`${h.http}/auth/pin`, { method: 'POST', body: `pin=${PIN}` })).status).toBe(415)
      expect((await post(`${h.http}/auth/pin`, { pin: '482914' })).status).toBe(403)
      const r = await post(`${h.http}/auth/pin`, { pin: PIN })
      expect(r.status).toBe(200)
      const set = r.headers.get('set-cookie')!
      expect(set).toContain('HttpOnly')
      expect(set).toMatch(/SameSite=(Lax|Strict)/)
      expect(set).toContain(`Max-Age=${12 * 3600}`)
      expect(set).not.toContain('Secure')
      expect((await post(`${h.https}/auth/pin`, { pin: PIN })).headers.get('set-cookie')).toContain('Secure')
      const cookie = cookieOf(r)
      const s = Object.values((await loadAuth(authDir(h.home))).sessions)[0]!
      expect(s.expiresAt - s.createdAt).toBe(12 * 3600_000)
      expect(s.local).toBe(true)
      const d = (await (await get(`${h.http}/api/devices`, { headers: { cookie } })).json()) as { signIn: unknown; sessions: { label: string }[] }
      expect(d.signIn).toEqual({ mode: 'on', pin: true, password: false, passkeys: 0, hosts: [] })
      expect(d.sessions[0]!.label).toContain('PIN')
      expect(JSON.stringify(d)).not.toContain('$argon2')
      // Signed out everywhere, at once.
      await post(`${h.http}/auth/logout`, {}, { cookie })
      expect((await get(`${h.http}/api/fleet`, { headers: { cookie } })).status).toBe(401)
    })
  }, 30_000)

  test('a thirty-day session from the password keeps working', async () => {
    await withDaemon({ mode: 'on', password: true, ...DEVICE }, async h => {
      const dir = authDir(h.home)
      const token = await createSession(dir, 'password')
      expect((await get(`${h.http}/api/fleet`, { headers: { cookie: `sya_session=${token}` } })).status).toBe(200)
    })
  })

  test('a short sign-in device gets two hours', async () => {
    await withDaemon({ mode: 'on', ...DEVICE }, async h => {
      await writeFile(join(h.home, 'auth', 'short-signin.json'), JSON.stringify({ devices: [{ ip: '127.0.0.1', label: 'shared' }] }))
      expect((await post(`${h.http}/auth/pin`, { pin: PIN })).headers.get('set-cookie')).toContain('Max-Age=7200')
    })
  })

  test('guessing locks the PIN, and nothing else: not the password, not this machine, not who is signed in', async () => {
    await withDaemon({ mode: 'on', password: true }, async h => {
      await updateAuth(join(h.home, 'auth'), s => ({ ...s, remoteSignIn: { pin: true, password: true } }))
      const { cookie } = await signIn(h.http)
      const proxied = (n: number) => ({ 'x-forwarded-for': `203.0.113.${n}` })
      for (let i = 0; i < 4; i++) expect((await post(`${h.http}/auth/pin`, { pin: '000000' }, proxied(1))).status).toBe(403)
      const locked = await post(`${h.http}/auth/pin`, { pin: '000000' }, proxied(1))
      expect(locked.status).toBe(429)
      expect(await said(locked)).toContain('wait 15 minutes')
      expect((await post(`${h.http}/auth/pin`, { pin: PIN }, proxied(1))).status).toBe(429)
      // Someone else behind the same proxy is someone else.
      expect((await post(`${h.http}/auth/pin`, { pin: PIN }, proxied(2))).status).toBe(200)
      for (let i = 3; i < 8; i++) await post(`${h.http}/auth/pin`, { pin: '000000' }, proxied(i))
      const all = await post(`${h.http}/auth/pin`, { pin: PIN }, proxied(99))
      expect(all.status).toBe(429)
      expect(await said(all)).toContain('closed for everyone')
      expect((await post(`${h.http}/auth/password`, { password: PW }, proxied(1))).status).toBe(200)
      expect((await get(`${h.http}/api/fleet`)).status).toBe(200)
      expect((await get(`${h.http}/api/fleet`, { headers: { cookie, ...proxied(1) } })).status).toBe(200)
      expect(h.logs.some(l => l.includes('PIN LOCKED for everyone'))).toBe(true)
      expect(h.logs.join('\n')).not.toContain(PIN)
    })
  }, 30_000)

  test('changed while it is being checked: the old one does not get in', async () => {
    let home = ''
    const pinGuard: PinGuard = {
      async attempt(_ip, verify) {
        expect(await verify()).toBe(true)
        const dir = authDir(home)
        await saveAuth(dir, { ...(await loadAuth(dir)), pinHash: 'other' })
        return { ok: true }
      },
    }
    await withDaemon({ mode: 'on', pinGuard, ...DEVICE }, async h => {
      home = h.home
      const r = await post(`${h.http}/auth/pin`, { pin: PIN })
      expect([r.status, r.headers.get('set-cookie')]).toEqual([403, null])
    })
  })

  test('no PIN: no such route, and no way to set one over the network', async () => {
    await withDaemon({ pin: false, password: true, ...DEVICE }, async h => {
      expect((await post(`${h.http}/auth/pin`, { pin: PIN })).status).toBe(404)
      for (const p of ['/api/devices/pin', '/api/auth/pin', '/auth/pin/set']) await post(h.http + p, { pin: PIN })
      expect((await loadAuth(authDir(h.home))).pinHash).toBe(null)
    })
  })

  test('the page asks for the PIN first and keeps the other ways in', async () => {
    await withDaemon({ mode: 'on', ...DEVICE }, async h => {
      const html = await (await get(`${h.http}/login`)).text()
      for (const id of ['id="pin"', 'id="pw"', 'id="askForm"', 'seeyourai auth pin']) expect([id, html.includes(id)]).toEqual([id, true])
      expect(html.indexOf('id="pinbox"')).toBeLessThan(html.indexOf('id="signin"'))
      const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!
      expect(() => new Function(script)).not.toThrow()
      expect(script).toContain('replace(/[\\s-]/g')
    })
  })
})

test('a damaged entry in auth.json: the daemon starts, and only this machine is in', async () => {
  const home = await mkdtemp(join(tmpdir(), 'syai-pin-'))
  const write = spyOn(process.stderr, 'write').mockImplementation((() => true) as typeof process.stderr.write)
  try {
    await mkdir(join(home, 'auth'), { recursive: true })
    await writeFile(join(home, 'auth', 'auth.json'), '{"pinHash":"x","hosts":[null]}')
    const s = await startDaemon({ port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test', appApiPort: null, ownerName: null, tlsAutoRenew: false, remotePeers: async () => [], deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) } } as DaemonOpts)
    try {
      expect((await get(`http://127.0.0.1:${s.port}/api/fleet?local=1`)).status).toBe(200)
      expect((await get(`http://127.0.0.1:${s.port}/api/fleet?local=1`, { headers: { 'x-forwarded-for': '203.0.113.9' } })).status).toBe(401)
    } finally { s.stop() }
  } finally { write.mockRestore(); await rm(home, { recursive: true, force: true }) }
})

test('a next that names another site does not survive the server', async () => {
  await withDaemon({ ...DEVICE }, async h => {
    for (const bad of ['//evil.example', '/%5Cevil.example', '/%09/evil.example', 'https://evil.example', 'javascript:alert(1)']) {
      const r = await get(`${h.http}/login?next=${bad}`)
      expect([bad, r.status, r.headers.get('location')]).toEqual([bad, 302, '/login'])
    }
    for (const ok of ['/', '/terminal?bot=x', '/.//evil.example']) expect([ok, (await get(`${h.http}/login?next=${encodeURIComponent(ok)}`)).status]).toEqual([ok, 200])
  })
})
