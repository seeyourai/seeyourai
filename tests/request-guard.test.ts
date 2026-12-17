// Host and Origin, on real daemons with sign-in OFF — the state every existing
// install is in. What must stop working is a web page that is not ours; what must
// keep working is everything else that talks to this daemon today.

import { describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { connect as netConnect } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon } from '../src/commands/daemon.ts'
import { createRequestGuard, isOwnOrigin, isStateChanging } from '../src/lib/access/request-guard.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'
import { tlsTestPort } from './fixtures/tls-port.ts'
import { mkdtemp } from './tmp'

const fakeVoice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService

type H = { port: number; tlsPort: number; home: string }

async function withDaemon(o: { hosts?: string }, fn: (h: H) => Promise<void>) {
  const home = await mkdtemp(join(tmpdir(), 'syai-guard-'))
  const tlsPort = tlsTestPort()
  await mkdir(join(home, 'tls'), { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', 'homebot.env'), 'BOT_DIR=/nonexistent\n')
  const r = Bun.spawnSync(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost',
    '-keyout', join(home, 'tls', 'key.pem'), '-out', join(home, 'tls', 'cert.pem')], { stdout: 'ignore', stderr: 'ignore' })
  if (r.exitCode !== 0) throw new Error('openssl failed')
  const prev = { tls: process.env.SEEYOURAI_TLS_PORT, hosts: process.env.SEEYOURAI_DASHBOARD_HOSTS }
  process.env.SEEYOURAI_TLS_PORT = String(tlsPort)
  if (o.hosts) process.env.SEEYOURAI_DASHBOARD_HOSTS = o.hosts
  const s = await startDaemon({
    port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test',
    tlsAutoRenew: false, voice: fakeVoice, appApiPort: null, peerAccess: {}, ownerName: null,
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    loginOnly: { cidrs: [], invalid: [] },
  })
  try {
    await fn({ port: s.port, tlsPort, home })
  } finally {
    s.stop()
    for (const [k, v] of [['SEEYOURAI_TLS_PORT', prev.tls], ['SEEYOURAI_DASHBOARD_HOSTS', prev.hosts]] as const) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    await rm(home, { recursive: true, force: true })
  }
}

/** A raw request: the exact headers asked for, and nothing a client library adds. Returns the status. */
function raw(port: number, o: { method?: string; path: string; tls?: boolean; headers?: Record<string, string>; body?: string }): Promise<number> {
  const body = o.body ?? ''
  const h: Record<string, string> = { host: `127.0.0.1:${port}`, connection: 'close', ...(body ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) } : {}), ...o.headers }
  return new Promise((resolve, reject) => {
    const on = { host: '127.0.0.1', port, rejectUnauthorized: false }
    const sock = o.tls ? tlsConnect(on) : netConnect(on)
    let buf = ''
    const t = setTimeout(() => { sock.destroy(); reject(new Error(`timeout ${o.path}`)) }, 4000)
    sock.on(o.tls ? 'secureConnect' : 'connect', () =>
      sock.write(`${o.method ?? 'GET'} ${o.path} HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n${body}`))
    sock.on('data', d => {
      buf += d.toString('latin1')
      const m = /^HTTP\/1\.1 (\d{3})/.exec(buf)
      if (m) { clearTimeout(t); sock.destroy(); resolve(Number(m[1])) }
    })
    sock.on('error', e => { clearTimeout(t); reject(e) })
  })
}
/** A request's status and body, over plain http or the self-signed https listener. */
async function fetchOver(port: number, tls: boolean, path: string, init: RequestInit): Promise<string> {
  const res = await fetch(`${tls ? 'https' : 'http'}://127.0.0.1:${port}${path}`, { ...init, ...(tls ? { tls: { rejectUnauthorized: false } } : {}) } as RequestInit)
  return `${res.status} ${await res.text()}`
}
const WS = { upgrade: 'websocket', connection: 'Upgrade', 'sec-websocket-version': '13', 'sec-websocket-key': btoa('the sample nonce') }
const ws = (port: number, path: string, headers: Record<string, string> = {}, tls = false) => raw(port, { path, tls, headers: { ...WS, ...headers } })

// cwd/cmd: should the check ever fail, /api/terminal/spawn starts nothing lasting.
const MAIL = JSON.stringify({ from: 'dashboard', to: 'homebot', body: 'hello', cwd: '/nonexistent-for-tests', cmd: 'true' })
const inbox = (h: H) => readdir(join(h.home, 'mail', 'homebot', 'inbox')).catch(() => [] as string[])

needs('listen').describe('sign-in off: another web page cannot act on the dashboard', () => {
  test('state-changing requests and sockets with a foreign Origin are refused on both listeners, and change nothing', async () => {
    await withDaemon({}, async h => {
      for (const origin of ['https://evil.example', 'null', `http://127.0.0.1:${h.port + 1}`, 'http://127.0.0.1', `http://127.0.0.1:${h.port}.evil.example`, 'chrome-extension://abc', 'garbage', 'file://']) {
        const headers = { origin, 'content-type': 'text/plain' }
        for (const path of ['/api/mail', '/api/mailgraph/send', '/api/new-bot', '/api/bot/homebot/config', '/mcp', '/auth/password', '/api/devices/request', '/api/terminal/spawn']) {
          expect([origin, path, await raw(h.port, { method: 'POST', path, headers, body: MAIL })]).toEqual([origin, path, 403])
          expect([origin, path, await raw(h.tlsPort, { method: 'POST', path, headers, body: MAIL, tls: true })]).toEqual([origin, path, 403])
        }
        for (const method of ['PUT', 'DELETE', 'PATCH']) expect(await raw(h.port, { method, path: '/api/mail', headers })).toBe(403)
        expect(await raw(h.port, { method: 'DELETE', path: '/api/access/hosts/x', headers })).toBe(403)
        for (const path of ['/ws/chat/homebot/main', '/ws/chat/homebot%40otherhost/main']) {
          expect([origin, await ws(h.port, path, { origin })]).toEqual([origin, 403])
          expect([origin, await ws(h.tlsPort, path, { origin }, true)]).toEqual([origin, 403])
        }
      }
      expect(await inbox(h)).toEqual([])
    })
  }, 30_000)

  test('a name that is not this machine is refused whatever it asks for (DNS rebinding), /mcp and sockets included; /healthz still answers', async () => {
    await withDaemon({}, async h => {
      for (const host of ['attacker.example', `attacker.example:${h.port}`, 'ts.net.attacker.example', 'local', 'localhost.attacker.example', '127.0.0.1.attacker.example', 'someotherbox']) {
        for (const path of ['/', '/api/schedules', '/api/mail', '/api/applog', '/login', '/manifest.webmanifest', '/mcp']) {
          expect([host, path, await raw(h.port, { path, headers: { host } })]).toEqual([host, path, 403])
          expect([host, path, await raw(h.tlsPort, { path, headers: { host }, tls: true })]).toEqual([host, path, 403])
        }
        // Same-origin from the rebound page's point of view.
        expect(await raw(h.port, { method: 'POST', path: '/api/mail', headers: { host, origin: `http://${host}` }, body: MAIL })).toBe(403)
        expect(await raw(h.port, { method: 'POST', path: '/mcp', headers: { host, origin: `http://${host}` }, body: '{}' })).toBe(403)
        expect(await ws(h.port, '/ws/chat/homebot/main', { host, origin: `http://${host}` })).toBe(403)
        expect(await ws(h.tlsPort, '/ws/chat/homebot/main', { host, origin: `https://${host}` }, true)).toBe(403)
        expect(await raw(h.port, { path: '/healthz', headers: { host } })).toBe(200)
      }
      // A forwarded host cannot talk its way past the Host check.
      expect(await raw(h.port, { path: '/api/mail', headers: { host: 'attacker.example', 'x-forwarded-host': 'host.tail1234.ts.net' } })).toBe(403)
      expect(await inbox(h)).toEqual([])
    })
  }, 30_000)
})

// These tests reach the daemon at 127.0.0.1 and send the Host another caller would. A request
// at loopback that names another host can only have come through a proxy here, and with sign-in
// off that is judged by the address the proxy says it came from (lib/access/gate): so these say
// it came from the tailnet, as Tailscale Serve does.
const FROM_TAILNET = { 'x-forwarded-for': '100.101.102.103' }
const fromTailnet = (host: string): Record<string, string> => ({ host, ...FROM_TAILNET })

needs('listen').describe('sign-in off: everything that talks to it today keeps working', () => {
  test('callers with no Origin: mail delivery, phone, CLI, MCP client, sockets', async () => {
    await withDaemon({}, async h => {
      // A state-changing POST from a phone or CLI through a proxy here (the dashboard's send).
      expect(await raw(h.port, { method: 'POST', path: '/api/mailgraph/send', headers: fromTailnet('100.101.102.103:4300'), body: MAIL })).toBe(200)
      expect((await inbox(h)).length).toBe(1)
      // Mail delivery itself is another daemon's call, made directly: through a proxy it is no computer this one trusts (lib/access/mail-trust).
      expect(await raw(h.port, { method: 'POST', path: '/api/mail', headers: fromTailnet('100.101.102.103:4300'), body: MAIL })).toBe(403)
      expect((await inbox(h)).length).toBe(1)
      expect(await raw(h.tlsPort, { method: 'POST', path: '/api/applog', tls: true, body: JSON.stringify({ level: 'info', msg: 'hi' }) })).not.toBe(403)
      expect(await ws(h.port, '/ws/chat/homebot/main')).toBe(101)
      expect(await ws(h.tlsPort, '/ws/chat/homebot/main', {}, true)).toBe(101)
      // A remote address gets its socket too, and a bad one its 400, as on plain http.
      for (const [port, tls] of [[h.port, false], [h.tlsPort, true]] as const) {
        expect(await ws(port, '/ws/chat/homebot%40otherhost/main', {}, tls)).toBe(101)
        expect(await ws(port, '/ws/chat/homebot%40other%20host/main', {}, tls)).toBe(400)
      }
      const mcp = await raw(h.port, { method: 'POST', path: '/mcp', headers: { accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
      expect(mcp).not.toBe(403)
    })
  })

  test('the HTTPS listener does not serve /mcp, nor /healthz past its GET; the plain one does both', async () => {
    await withDaemon({}, async h => {
      const mcp = (port: number, tls: boolean) => fetchOver(port, tls, '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
      expect(await mcp(h.port, false)).toContain('"jsonrpc"')
      expect(await mcp(h.tlsPort, true)).not.toContain('"jsonrpc"')
      const health = (port: number, tls: boolean) => fetchOver(port, tls, '/healthz', { method: 'POST', body: '{}' })
      expect(await health(h.port, false)).toContain('"service":"seeyourai"')
      expect(await health(h.tlsPort, true)).not.toContain('"service":"seeyourai"')
    })
  })

  test('our own pages, by every name the machine answers to', async () => {
    const names = (port: number) => [`127.0.0.1:${port}`, `localhost:${port}`, '192.168.50.7:4300', '[fd7a:115c:a1e0::1]:4300', 'host.tail1234.ts.net:4300', 'host.tail1234.ts.net', 'host.tail1234.ts.net.',
      'homebot-mac.local:4300', `${hostname()}:4300`, hostname().split('.')[0]!, `${hostname().split('.')[0]}.lan:4300`, 'dash.example.com']
    await withDaemon({ hosts: 'dash.example.com' }, async h => {
      for (const host of names(h.port)) {
        expect([host, await raw(h.port, { path: '/api/schedules', headers: fromTailnet(host) })]).toEqual([host, 200])
        expect([host, await raw(h.port, { method: 'POST', path: '/api/mailgraph/send', headers: { ...fromTailnet(host), origin: `http://${host}` }, body: MAIL })]).toEqual([host, 200])
        expect([host, await ws(h.port, '/ws/chat/homebot/main', { ...fromTailnet(host), origin: `http://${host}` })]).toEqual([host, 101])
        expect([host, await raw(h.tlsPort, { method: 'POST', path: '/api/mailgraph/send', headers: { ...fromTailnet(host), origin: `https://${host}` }, body: MAIL, tls: true })]).toEqual([host, 200])
        expect([host, await ws(h.tlsPort, '/ws/chat/homebot/main', { ...fromTailnet(host), origin: `https://${host}` }, true)]).toEqual([host, 101])
      }
      // No page of ours is on plain http at the TLS port.
      expect(await raw(h.tlsPort, { method: 'POST', path: '/api/mail', headers: { host: 'dash.example.com', origin: 'http://dash.example.com' }, body: MAIL, tls: true })).toBe(403)
      expect(await ws(h.tlsPort, '/ws/chat/homebot/main', { host: 'dash.example.com', origin: 'http://dash.example.com' }, true)).toBe(403)
    })
  }, 30_000)

  test('behind a local proxy: tailscale serve (Host kept or rewritten, forwarded host), and a declared name a proxy rewrote', async () => {
    await withDaemon({ hosts: 'dash.example.com' }, async h => {
      const post = (headers: Record<string, string>) => raw(h.port, { method: 'POST', path: '/api/mailgraph/send', headers: { ...FROM_TAILNET, ...headers }, body: MAIL })
      const ts = 'host.tail1234.ts.net'
      expect(await post({ host: ts, origin: `https://${ts}`, 'x-forwarded-host': ts, 'x-forwarded-proto': 'https' })).toBe(200)
      expect(await post({ origin: `https://${ts}`, 'x-forwarded-host': ts, 'x-forwarded-proto': 'https' })).toBe(200)
      expect(await ws(h.port, '/ws/chat/homebot/main', { host: ts, origin: `https://${ts}`, 'x-forwarded-host': ts, 'x-forwarded-proto': 'https', ...FROM_TAILNET })).toBe(101)
      // The same proxied request that does not say where it came from is not this machine: refused.
      expect(await raw(h.port, { method: 'POST', path: '/api/mail', headers: { host: ts, origin: `https://${ts}`, 'x-forwarded-host': ts, 'x-forwarded-proto': 'https' }, body: MAIL })).toBe(403)
      expect(await raw(h.port, { path: '/api/schedules', headers: { host: '192.0.2.7:4300' } })).toBe(403)
      expect(await post({ origin: 'https://dash.example.com' })).toBe(200)
      // …but another app on another port, or on plain http, of the same name is not ours.
      expect(await post({ host: ts, origin: `https://${ts}:8443`, 'x-forwarded-host': ts, 'x-forwarded-proto': 'https' })).toBe(403)
      expect(await post({ host: ts, origin: `http://${ts}`, 'x-forwarded-host': ts, 'x-forwarded-proto': 'https' })).toBe(403)
      expect(await post({ host: 'dash.example.com:4300', origin: 'https://dash.example.com' })).toBe(403)
      expect(await post({ origin: 'https://dash.example.com:8443' })).toBe(403)
    })
  })

  test('an opaque origin may read, and may not post or open a socket', async () => {
    await withDaemon({}, async h => {
      for (const path of ['/next.js', '/icon.svg', '/']) {
        expect([path, await raw(h.port, { path, headers: { origin: 'null' } })]).toEqual([path, 200])
      }
      const own = `http://127.0.0.1:${h.port}`
      expect(await raw(h.port, { method: 'POST', path: '/api/mail', headers: { origin: own }, body: MAIL })).toBe(200)
      expect(await raw(h.port, { method: 'POST', path: '/api/mail', headers: { origin: 'null' }, body: MAIL })).toBe(403)
      expect(await ws(h.port, '/ws/chat/homebot/voice', { origin: own })).toBe(101)
      expect(await ws(h.port, '/ws/chat/homebot/voice', { origin: 'null' })).toBe(403)
    })
  })
})

describe('the pieces', () => {
  const req = (headers: Record<string, string>, url = 'http://127.0.0.1:4300/x', method = 'POST') => new Request(url, { method, headers })

  test('a forwarded host counts only from a proxy on this machine', () => {
    const h = { host: '127.0.0.1:4300', origin: 'https://evil.example', 'x-forwarded-host': 'evil.example' }
    expect(isOwnOrigin(req(h), '100.101.102.3')).toBe(false)
    expect(isOwnOrigin(req({ host: 'a.ts.net', origin: 'https://a.ts.net:443' }), '100.101.102.3')).toBe(true)
    expect(isOwnOrigin(req({ host: 'a.ts.net:443', origin: 'https://a.ts.net' }), '100.101.102.3')).toBe(true)
    expect(isOwnOrigin(req({ origin: 'https://a.ts.net' }), '100.101.102.3')).toBe(false) // no Host to compare
  })

  test('a read is not state-changing; an upgrade is, however it is spelled', () => {
    expect(isStateChanging(req({}, undefined, 'GET'))).toBe(false)
    expect(isStateChanging(req({ upgrade: 'WebSocket' }, undefined, 'GET'))).toBe(true)
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(isStateChanging(req({}, undefined, m))).toBe(true)
  })

  test('the tailnet short name counts as this machine; it is asked for only when nothing else decides', async () => {
    let asked = 0
    const lines: string[] = []
    const guard = createRequestGuard({ declared: [], tailnetName: async () => { asked++; return 'HomeBot' }, log: l => lines.push(l) })
    expect(await guard(req({ host: 'homebot:4300' }, undefined, 'GET'), '100.101.102.3')).toBeNull()
    expect(asked).toBe(1)
    expect(await guard(req({ host: '127.0.0.1:4300' }, undefined, 'GET'), '127.0.0.1')).toBeNull()
    expect(await guard(req({ host: 'attacker.example' }, undefined, 'GET'), '127.0.0.1')).not.toBeNull()
    expect(asked).toBe(1)
    expect((await guard(req({ host: 'other' }, undefined, 'GET'), '127.0.0.1'))?.status).toBe(403)
    // A refusal is said once per name, not per request.
    for (let i = 0; i < 5; i++) await guard(req({ host: 'other' }, undefined, 'GET'), '127.0.0.1')
    expect(lines.length).toBe(2)
    const broken = createRequestGuard({ declared: [], tailnetName: async () => { throw new Error('no tailscale') }, log: () => {} })
    expect((await broken(req({ host: 'other' }, undefined, 'GET'), '127.0.0.1'))?.status).toBe(403)
  })
})
