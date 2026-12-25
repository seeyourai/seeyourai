// A worker's own sign-in page says it is a worker and leads to the main dashboard, whose address comes from the stored one
// only; and it tells somebody who has not signed in nothing else. In-process: no port, no Tailscale.

import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { authDir, createSession, hashPassword, updateAuth } from '../src/access/auth-store.ts'
import { someoneCanApprove } from '../src/access/device-requests.ts'
import { loginPage } from '../src/access/login-page.ts'
import { isNearCaller } from '../src/access/near-caller.ts'
import { type DashboardOpts, webRoute } from '../src/commands/web-routes.ts'
import { createMainDashboard, mainDashboardAt, WORKER_WORDS } from '../src/workers/main-dashboard.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { mkdtempSync } from './tmp.ts'

const root = mkdtempSync('/tmp/sya-wlogin-')
const PHONE = '100.64.0.9'
const MAIN = 'http://100.64.0.2:4300'
let home = ''
let n = 0
beforeEach(() => {
  if (home) rmSync(home, { recursive: true, force: true })
  home = join(root, String(++n))
  mkdirSync(join(home, 'bots'), { recursive: true })
})

const joined = (over: Record<string, unknown> = {}) => {
  mkdirSync(join(home, 'worker'), { recursive: true })
  writeFileSync(join(home, 'worker', 'primary.json'), JSON.stringify({ url: 'https://100.64.0.2:4303', pin: 'sha256-x', cert: 'CERT', token: 'syaw_secret', privateKey: 'KEY', primaryNodeId: 'n-main', name: 'demo-linux', joinedAt: 1, ...over }))
}
const agent = (name: string, more = '') => writeFileSync(join(home, 'bots', `${name}.env`), `BOT_DIR=${join(home, name)}\n${more}`)
const isMain = () => {
  mkdirSync(authDir(home), { recursive: true })
  writeFileSync(join(authDir(home), 'workers.json'), JSON.stringify({ workers: [{ name: 'demo-mac', tokenHash: 'a'.repeat(43), nodeId: 'nw', createdAt: 1, publicKey: newWorkerKeys().publicKey }], invites: [] }))
}
const pin = async () => { const pinHash = await hashPassword('482917'); await updateAuth(authDir(home), s => ({ ...s, profile: 'locked', enforce: true, pinHash })) }

const route = (o: Partial<DashboardOpts> = {}) => webRoute({ port: 4300, seeyouraiHome: home, hasSession: async () => false, remotePeers: async () => [], ownerName: null, ...o } as DashboardOpts)
async function page(o: { path?: string; headers?: Record<string, string>; peer?: string; opts?: Partial<DashboardOpts> } = {}): Promise<string> {
  const req = new Request(`http://100.64.0.3:4300${o.path ?? '/login'}`, { headers: { host: '100.64.0.3:4300', ...o.headers } })
  const r = await route(o.opts)(req, { peerIp: o.peer ?? PHONE, access: 'login', via: 'login', signIn: true })
  expect(r!.status).toBe(200)
  return r!.text()
}
const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map(m => m[1])
const button = (href: string) => `<a class="go" href="${href}" rel="noreferrer">Open the main dashboard</a>`

describe('the four states', () => {
  test('a worker with no agents of its own: the main dashboard first, signing in here after it', async () => {
    await pin(); joined()
    agent('steward', 'BOT_ROLE=maintainer\n')
    const html = await page()
    expect(html).toContain(WORKER_WORDS)
    expect(html).toContain(button(`${MAIN}/machines/demo-linux`))
    expect(html).toContain('<main id="main" class="worker-first">')
    expect(html.indexOf(WORKER_WORDS)).toBeLessThan(html.indexOf('id="pinForm"'))
    expect(html).toContain('const WORKER_FIRST = true')
  })

  test('a worker with agents of its own, or workers of its own: its sign-in stays the main thing, with one line and the link', async () => {
    await pin(); joined(); agent('helperbot')
    const check = (html: string) => {
      expect(html).not.toContain('worker-first">')
      expect(html).not.toContain(WORKER_WORDS)
      expect(html).toContain('This computer is also a worker for another one.')
      expect(links(html)).toEqual([`${MAIN}/machines/demo-linux`])
      expect(html.indexOf('also a worker')).toBeGreaterThan(html.indexOf('id="pinForm"'))
      expect(html).not.toContain('helperbot')
    }
    check(await page())
    rmSync(join(home, 'bots', 'helperbot.env'))
    isMain()
    check(await page())
  })

  test('a main computer, and one that is neither: no word of a worker', async () => {
    await pin()
    const neither = await page()
    isMain()
    const main = await page()
    expect(main).toBe(neither)
    expect(main).toBe(loginPage({ ownerName: null, noApprover: true }))
    expect(links(main)).toEqual([])
    expect(main).not.toMatch(/main dashboard|is also a worker|is a worker/)
  })

  test('a worker whose name is not one it could have: the start page', async () => {
    joined({ name: '../x?y' })
    expect(links(await page())).toEqual([`${MAIN}/`])
  })
})

describe('the link comes from the stored address only', () => {
  test('a forged Host, forwarding header, or query changes nothing', async () => {
    joined()
    const plain = await page()
    expect(await page({ headers: { host: 'evil.example.com' } })).toBe(plain)
    expect(await page({ headers: { origin: 'https://evil.example.com', referer: 'https://evil.example.com/' } })).toBe(plain)
    expect(await page({ path: '/login?main=https://evil.example.com&href=javascript:alert(1)&url=https://evil.example.com' })).toBe(plain)
    const passedOn = await page({ peer: '127.0.0.1', headers: { 'x-forwarded-for': PHONE, 'x-forwarded-host': 'evil.example.com', 'x-forwarded-proto': 'https' } })
    expect(passedOn).toBe(plain)
  })

  test('a stored address that is not http(s) to an IP gives no link', async () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://100.64.0.2', 'https://user:pw@100.64.0.2:4303', 'https://evil.example.com:4303', 'https://100.64.0.2"><script>', '']) {
      expect(mainDashboardAt(bad, 4300), bad).toBeNull()
      joined({ url: bad })
      const html = await page()
      expect(links(html), bad).toEqual([])
      expect(html, bad).not.toContain('evil.example.com')
    }
    expect(mainDashboardAt('https://100.64.0.2:4303/x?y#z', 4300)).toBe(MAIN)
    expect(mainDashboardAt('https://[fd7a:115c:a1e0::2]:4303', 4300)).toBe('http://[fd7a:115c:a1e0::2]:4300')
  })

  test('its name is used only when Tailscale gives it for that address and that machine; https only when it answers there', async () => {
    joined()
    const asked: string[] = []
    const at = (who: { nodeId: string; dns: string } | null, https = false) =>
      createMainDashboard({ home, port: 4300, tlsPort: 4301, nameAt: async ip => { asked.push(ip); return who }, answers: async () => https }).at()
    expect(await at({ nodeId: 'n-main', dns: 'demo-host.example.ts.net' }, true)).toBe('https://demo-host.example.ts.net:4301/machines/demo-linux')
    expect(await at({ nodeId: 'n-main', dns: 'demo-host.example.ts.net' })).toBe('http://demo-host.example.ts.net:4300/machines/demo-linux')
    expect(await at({ nodeId: 'n-other', dns: 'other.example.ts.net' }, true)).toBe(`${MAIN}/machines/demo-linux`)
    expect(await at({ nodeId: 'n-main', dns: 'x.net/evil?a' }, true)).toBe(`${MAIN}/machines/demo-linux`)
    expect(await at(null)).toBe(`${MAIN}/machines/demo-linux`)
    expect(new Set(asked)).toEqual(new Set(['100.64.0.2']))
  })

  test('the name is asked for once in a while, not on every look, and a slow answer does not hold the page', async () => {
    joined()
    let asked = 0
    let t = 0
    const d = createMainDashboard({ home, port: 4300, tlsPort: 4301, now: () => t, answers: async () => true, nameAt: async () => { asked++; return { nodeId: 'n-main', dns: 'demo-host.example.ts.net' } } })
    for (let i = 0; i < 5; i++) await d.at()
    expect(asked).toBe(1)
    t = 11 * 60_000
    await d.at()
    expect(asked).toBe(2)
    joined({ url: 'https://100.64.0.7:4303' })
    await d.at()
    expect(asked).toBe(3)
    expect(await createMainDashboard({ home, port: 4300, tlsPort: 4301, waitMs: 5, nameAt: () => new Promise(() => {}) }).at()).toBe('http://100.64.0.7:4300/machines/demo-linux')
  })
})

describe('what is told before a sign-in', () => {
  test('the page of a worker is exactly the page made from these fields, and holds nothing of the join', async () => {
    await pin(); joined({ otherAccount: { login: 'owner@example.com' } })
    const html = await page({ opts: { version: '9.9.9' } })
    // A new field told by the route makes this differ.
    expect(html).toBe(loginPage({ ownerName: null, noApprover: true, worker: { words: WORKER_WORDS, href: `${MAIN}/machines/demo-linux`, first: true } }))
    for (const secret of ['syaw_secret', 'sha256-x', 'CERT', 'n-main', '4303', 'owner@example.com', '9.9.9']) expect(html, secret).not.toContain(secret)
  })

  test('/auth/state says the same on a worker as anywhere, field by field', async () => {
    await pin()
    const state = async () => (await route()(new Request('http://100.64.0.3:4300/auth/state', { headers: { host: '100.64.0.3:4300' } }), { peerIp: PHONE, access: 'login', via: 'login', signIn: true }))!.json()
    const before = await state()
    joined()
    expect(await state()).toEqual(before)
    expect(Object.keys(before as object).sort()).toEqual([
      'approvedDevice', 'authenticated', 'configured', 'hasPassword', 'hasPin', 'local', 'localPasskey', 'passkeyBlockedReason', 'passkeyCapable', 'passkeyUrl',
      'passkeys', 'passwordAllowed', 'pinAllowed', 'remoteSignIn', 'shortSignIn',
    ])
  })

  test('a caller through a public front door gets the page as it was', async () => {
    await pin(); joined()
    const today = loginPage({ ownerName: null })
    expect(today).toContain('Approve from your phone')
    expect(await page({ peer: '203.0.113.5' })).toBe(today)
    expect(await page({ peer: '127.0.0.1', headers: { 'x-forwarded-for': '203.0.113.5' } })).toBe(today)
  })

  test('who is near', () => {
    const near = (peer: string | null, headers: Record<string, string> = {}, host = 'demo-host') => isNearCaller(new Request('http://demo-host/login', { headers: { host, ...headers } }), peer)
    expect(near('127.0.0.1', {}, 'localhost:4300')).toBe(true)
    for (const ip of [PHONE, '192.168.1.5', '10.0.0.4', '172.20.0.1', '::ffff:192.168.1.5', 'fd7a:115c:a1e0::9', 'fd00::1', 'fe80::1']) expect(near(ip), ip).toBe(true)
    for (const ip of [null, '', '203.0.113.5', '172.32.0.1', '100.128.0.1', '2001:db8::1', 'nonsense']) expect(near(ip), String(ip)).toBe(false)
    // Passed on: by a proxy here, with every address near; never by a proxy elsewhere, whatever it says.
    expect(near('127.0.0.1', { 'x-forwarded-for': PHONE })).toBe(true)
    expect(near('127.0.0.1', { 'x-forwarded-for': `203.0.113.5, ${PHONE}` })).toBe(false)
    expect(near('127.0.0.1', { via: '1.1 proxy' })).toBe(false)
    expect(near('127.0.0.1', { 'x-forwarded-for': PHONE, 'tailscale-funnel-request': '?1' })).toBe(false)
    expect(near('192.168.1.2', { 'x-forwarded-for': '203.0.113.5' })).toBe(false)
    expect(near('192.168.1.2', { 'x-forwarded-for': PHONE })).toBe(false)
    // A proxy that names the caller in another header and passes a forged X-Forwarded-For on.
    const forged = { 'x-forwarded-for': PHONE }
    for (const h of ['x-real-ip', 'cf-connecting-ip', 'cf-connecting-ipv6', 'true-client-ip', 'x-client-ip', 'x-cluster-client-ip', 'x-azure-clientip', 'x-azure-socketip', 'x-envoy-external-address', 'x-originating-ip']) {
      expect(near('127.0.0.1', { ...forged, [h]: h.endsWith('6') ? '2001:db8::1' : '203.0.113.5' }), h).toBe(false)
      expect(near('127.0.0.1', { [h]: '203.0.113.5' }, 'localhost:4300'), h).toBe(false)
    }
    expect(near('127.0.0.1', { ...forged, 'x-real-ip': PHONE })).toBe(true)
    for (const [h, v] of [['forwarded', 'for=203.0.113.5'], ['forwarded', `for=${PHONE}`], ['via', '1.1 proxy']] as const) expect(near('127.0.0.1', { ...forged, [h]: v }), h).toBe(false)
  })
})

describe('"Approve from your phone" needs someone who could', () => {
  test('no device here: it is not offered, and the page says what approves instead; one signed in: it is', async () => {
    await pin(); joined()
    const none = await page()
    expect(none).not.toContain('Approve from your phone')
    expect(none.slice(0, none.indexOf('<script>'))).not.toContain('signed-in phone')
    expect(none).toContain('approve it in a terminal on the worker.')
    await createSession(authDir(home), 'PIN')
    expect(await page()).toContain('Approve from your phone')
  })

  test('an ended session, a low one and a person\'s do not count; a Full device does only where it could sign in as the owner', async () => {
    const now = 1_700_000_000_000
    const s = (over: Record<string, unknown>) => ({ createdAt: now, expiresAt: now + 1000, label: 'x', ...over })
    const can = (over: Record<string, unknown>, more: Record<string, unknown> = {}) => someoneCanApprove({ sessions: { k: s(over) }, credentials: [], pinHash: 'h', passwordHash: null, ...more } as never, now)
    expect(can({ scope: 'owner' })).toBe(true)
    expect(can({ scope: 'owner', expiresAt: now - 1 })).toBe(false)
    expect(can({ kind: 'device', scope: 'no-terminal' })).toBe(false)
    expect(can({ kind: 'device', scope: 'no-terminal' }, { remoteSignIn: { pin: true } })).toBe(true)
    expect(can({ kind: 'device', scope: 'chat' }, { remoteSignIn: { pin: true } })).toBe(false)
    // The computer's own browser is no phone.
    expect(can({ scope: 'owner', local: true })).toBe(false)
    expect(can({ scope: 'owner', local: true }, { remoteSignIn: { pin: true } })).toBe(false)
    expect(can({ kind: 'device', scope: 'full' })).toBe(false)
    expect(can({ kind: 'device', scope: 'full' }, { remoteSignIn: { pin: true } })).toBe(true)
    expect(can({ kind: 'device', scope: 'full' }, { credentials: [{ id: 'a' }] })).toBe(true)
    expect(can({ kind: 'device', scope: 'full' }, { credentials: [{ id: 'a', localOnly: true }] })).toBe(false)
    expect(someoneCanApprove({ sessions: {}, personSessions: { p: s({ personId: 'per_x' }) }, credentials: [{ id: 'a' }], pinHash: null, passwordHash: null } as never, now)).toBe(false)
  })
})

test('seeyourai worker status says the same, with the same address', async () => {
  joined()
  const out: string[] = []
  expect(await runWorkerCli(['status'], { home, port: 4300, env: {}, tailnet: { whois: async () => null, status: async () => null }, write: s => { out.push(s) } })).toBe(0)
  expect(out.join('')).toContain(`${WORKER_WORDS} Open it: ${MAIN}/machines/demo-linux\n`)
})
