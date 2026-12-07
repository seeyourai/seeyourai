// The one decision (lib/access/gate), with every kind of caller, at any address, and no
// daemon: who gets in, as what, and what the rest are told.

import { afterEach, describe, expect, test } from 'bun:test'
import { rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSession, enforceMarkerPath, loadAuth, markEnforced, pinProblem, saveAuth, signInMode, type AuthState } from '../src/lib/access/auth-store.ts'
import { clientAddress, isDirectLocal, isLoopbackHost, wasForwarded } from '../src/lib/access/caller.ts'
import { createGate, type GateDeps } from '../src/lib/access/gate.ts'
import { HOST_CALL, type HostVerdict } from '../src/lib/access/host-credential.ts'
import { mkdtemp } from './tmp'

const LOCAL = '127.0.0.1'
const TAILNET = '100.64.0.9'
const LAN = '192.0.2.7'
const STRANGER = '203.0.113.5'

const homes: string[] = []
afterEach(async () => { for (const h of homes.splice(0)) await Promise.all([rm(h, { recursive: true, force: true }), rm(enforceMarkerPath(h), { force: true })]) })

async function rig(auth: Partial<AuthState> | string | null, over: Partial<GateDeps> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'syai-gate-'))
  homes.push(dir)
  let token = ''
  if (typeof auth === 'string') await writeFile(join(dir, 'auth.json'), auth)
  else if (auth) {
    await saveAuth(dir, { ...(await loadAuth(dir)), ...auth })
    token = (await createSession(dir, 'test'))!
  }
  const logs: string[] = []
  const refused: string[] = []
  const clock = { t: Date.now() }
  const asked: string[] = []
  const verdicts: Record<string, HostVerdict> = {}
  const gate = createGate({
    authDirPath: dir,
    peerAccess: { trustLoopback: true, extraCidrs: '192.0.2.0/24' },
    loginOnly: { cidrs: ['198.51.100.0/24'] },
    verifyHost: async ip => { asked.push(String(ip)); return verdicts[String(ip)] ?? { kind: 'unknown' } },
    tokenOf: req => /sya_session=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1],
    logRefusal: (p, path) => { refused.push(`${p} ${path}`) },
    log: l => { logs.push(l) },
    now: () => clock.t,
    ...over,
  })
  const call = async (peer: string | null, path: string, init: RequestInit = {}) => {
    const req = new Request(`http://localhost:4300${path}`, init)
    if (!req.headers.has('host')) req.headers.set('host', peer === LOCAL ? 'localhost:4300' : req.headers.has('x-seeyourai-call') ? '100.64.0.1:4300' : 'homebot.example.ts.net:4300')
    const r = await gate(req, new URL(req.url), peer)
    if (!('response' in r)) return { in: `${r.access}/${r.via}`, admitted: r }
    return { in: null, status: r.response.status, to: r.response.headers.get('location'), body: await r.response.clone().json().catch(() => null) as { error?: string; login?: string } | null }
  }
  return { dir, gate, call, token, cookie: { cookie: `sya_session=${token}` }, logs, refused, clock, verdicts, asked }
}

const ON: Partial<AuthState> = { enforce: true, pinHash: 'x' }
const PATHS = ['/', '/api/fleet', '/api/fleet?local=1', '/api/identity', '/api/peers', '/api/devices', '/api/terminal/alphabot', '/api/terminal/alphabot/send', '/api/new-bot',
  '/api/bot/alphabot/config', '/api/chat/alphabot/threads', '/api/mail', '/api/mailgraph', '/api/mailgraph/send', '/api/applog', '/api/harness/update', '/mcp', '/ws/chat/alphabot/voice', '/next.js']

describe('off', () => {
  test('with no auth file, and with a PIN set and never required: everyone the network trusts is in, and nothing is asked', async () => {
    for (const auth of [null, { pinHash: 'x' }, { passwordHash: 'x' }]) {
      const g = await rig(auth)
      for (const peer of [LOCAL, TAILNET, LAN]) for (const p of PATHS) {
        const r = await g.call(peer, p)
        expect([peer, p, r.in]).toEqual([peer, p, 'full/perimeter'])
        expect(r.admitted!.signIn).toBe(false)
      }
      expect(g.asked).toEqual([])
      expect(g.logs).toEqual([])
    }
  })
  test('outside the network: refused, or the sign-in page when there is something to sign in with', async () => {
    const none = await rig(null)
    for (const p of [...PATHS, '/login', '/auth/state']) expect((await none.call(STRANGER, p)).status).toBe(403)
    const pw = await rig({ passwordHash: 'x' })
    for (const p of PATHS) expect((await pw.call(STRANGER, p)).status).toBe(403)
    for (const p of ['/login', '/auth/state', '/auth/password', '/icon.svg', '/api/devices/request', '/api/devices/status']) expect((await pw.call(STRANGER, p)).in).toBe('login/login')
    expect((await pw.call(STRANGER, '/auth/pin')).status).toBe(403)
    expect((await pw.call(STRANGER, '/auth/login/begin')).status).toBe(403)
    expect((await pw.call(STRANGER, '/x', { headers: { accept: 'text/html' } })).to).toBe('/login?next=%2Fx')
    expect((await pw.call(STRANGER, '/', { headers: pw.cookie })).in).toBe('full/session')
    const pin = await rig({ pinHash: 'x' })
    expect((await pin.call(STRANGER, '/auth/pin')).in).toBe('login/login')
    expect((await pin.call('198.51.100.3', '/api/fleet')).status).toBe(403)
    expect(pin.refused.length).toBeGreaterThan(0)
  })
})

describe('on', () => {
  test('no device is exempt but the machine itself', async () => {
    const g = await rig(ON)
    for (const p of PATHS) {
      expect([p, (await g.call(LOCAL, p)).in]).toEqual([p, 'full/loopback'])
      for (const peer of [TAILNET, LAN]) {
        const r = await g.call(peer, p)
        expect([peer, p, r.in, r.status]).toEqual([peer, p, null, 401])
        expect(r.body!.login).toBe('/login')
        expect((await g.call(peer, p, { headers: g.cookie })).in).toBe('full/session')
        expect((await g.call(peer, p, { headers: { cookie: 'sya_session=made-up' } })).status).toBe(401)
      }
    }
    // A page load is sent to the sign-in page and back.
    expect((await g.call(TAILNET, '/bot/a?x=1', { headers: { accept: 'text/html' } })).to).toBe('/login?next=%2Fbot%2Fa%3Fx%3D1')
    // What the sign-in page needs, and no more.
    for (const p of ['/login', '/auth/state', '/auth/pin', '/auth/password', '/auth/login/begin', '/icon.svg', '/manifest.webmanifest', '/api/devices/request']) expect([p, (await g.call(TAILNET, p)).in]).toEqual([p, 'login/login'])
    for (const p of ['/login/', '/LOGIN', '/auth/pin/', '/auth/', '/api/devices/approve', '/auth/enroll', '//api/fleet']) expect([p, (await g.call(TAILNET, p)).in]).toEqual([p, null])
  })

  test('an expired session is none', async () => {
    const g = await rig(ON)
    g.clock.t += 400 * 24 * 3600_000
    expect((await g.call(TAILNET, '/api/fleet', { headers: g.cookie })).status).toBe(401)
  })

  test('a proxy on this machine is not the machine', async () => {
    const g = await rig(ON)
    const headers: Record<string, string>[] = [
      { 'x-forwarded-for': TAILNET }, { 'x-forwarded-proto': 'https' }, { 'x-forwarded-host': 'homebot.example.ts.net' }, { forwarded: `for=${TAILNET}` },
      { 'tailscale-user-login': 'someone@example.com' }, { 'x-real-ip': TAILNET }, { via: '1.1 proxy' }, { 'x-forwarded-for': '' },
      { host: 'homebot.example.ts.net' }, { host: '192.0.2.1:4300' }, { host: 'localhost.example.com' }, { host: '127.0.0.1.example.com' },
    ]
    for (const h of headers) for (const peer of [LOCAL, '::1', '::ffff:127.0.0.1']) {
      expect([h, (await g.call(peer, '/api/fleet', { headers: h })).status]).toEqual([h, 401])
      expect((await g.call(peer, '/api/mail', { method: 'POST', headers: h })).status).toBe(401)
      expect((await g.call(peer, '/api/fleet', { headers: { ...h, ...g.cookie } })).in).toBe('full/session')
    }
    for (const host of ['localhost', 'localhost:4300', 'bots.localhost', '127.0.0.1:4300', '[::1]:4300', '[::1]']) expect([host, (await g.call(LOCAL, '/api/fleet', { headers: { host } })).in]).toEqual([host, 'full/loopback'])
  })

  test('nobody gains anything by saying they were forwarded', async () => {
    const g = await rig(ON)
    const claims: Record<string, string>[] = [{ 'x-forwarded-for': LOCAL }, { forwarded: 'for=127.0.0.1' }, { host: 'localhost:4300' }, { 'x-real-ip': LOCAL }, { 'tailscale-user-login': 'owner@example.com' }, { 'x-forwarded-host': 'localhost' }]
    for (const h of claims) {
      for (const peer of [TAILNET, LAN]) expect([h, (await g.call(peer, '/api/fleet', { headers: h })).status]).toEqual([h, 401])
    }
  })

  test('trustLoopback off: a local caller signs in too', async () => {
    const g = await rig(ON, { peerAccess: { trustLoopback: false, allowAny: true } })
    expect((await g.call(LOCAL, '/api/fleet')).status).toBe(401)
  })

  test('a listed host gets the machine routes and nothing else', async () => {
    const g = await rig(ON)
    g.verdicts[TAILNET] = { kind: 'listed', name: 'linuxbox', aliases: ['linuxbox', TAILNET], chat: true }
    const yes: [string, string][] = [['POST', '/api/mail'], ['GET', '/api/identity'], ['GET', '/api/fleet?local=1'], ['GET', '/api/chat/alphabot/threads'], ['POST', '/api/chat/alphabot/threads'],
      ['GET', '/api/chat/alphabot/threads/voice'], ['POST', '/api/chat/alphabot/threads/voice/send'], ['POST', '/api/chat/alphabot/threads/voice/attach'], ['POST', '/api/chat/alphabot/threads/voice/react'], ['GET', '/api/chat/alphabot/attachments/a.png'],
      ['GET', '/api/bot/alphabot/activity']]
    for (const [method, p] of yes) {
      const r = await g.call(TAILNET, p, { method, headers: HOST_CALL })
      expect([method, p, r.in]).toEqual([method, p, 'host/host'])
      expect(r.admitted!.host).toEqual({ name: 'linuxbox', aliases: ['linuxbox', TAILNET], chat: true })
      // A browser on that machine is a person, who has a PIN. One over http sends
      // neither of these on a GET, only never the daemon's own header.
      const bare = await g.call(TAILNET, p, { method })
      expect([method, p, bare.in, bare.status]).toEqual([method, p, null, 401])
      expect(bare.body!.error).toContain('update seeyourai there')
      expect((await g.call(TAILNET, p, { method, headers: { ...HOST_CALL, origin: 'http://homebot.example.ts.net:4300' } })).in).toBe(null)
      expect((await g.call(TAILNET, p, { method, headers: { ...HOST_CALL, 'sec-fetch-site': 'none' } })).in).toBe(null)
      // A name may be a page's own, pointed at us after it loaded; a daemon dials an address.
      for (const host of ['homebot.example.ts.net:4300', 'evil.local:4300', 'localhost', '1.2.3.4.evil.local', '']) expect([host, (await g.call(TAILNET, p, { method, headers: { ...HOST_CALL, host } })).in]).toEqual([host, null])
      expect((await g.call(TAILNET, p, { method, headers: { ...HOST_CALL, host: '[fd7a::1]:4300' } })).in).toBe('host/host')
      // Not through a proxy, and not from anywhere else.
      expect((await g.call(LOCAL, p, { method, headers: { ...HOST_CALL, 'x-forwarded-for': TAILNET } })).status).toBe(401)
      expect((await g.call(LAN, p, { method, headers: HOST_CALL })).status).toBe(401)
    }
    const no: [string, string][] = [['GET', '/api/mail'], ['POST', '/api/identity'], ['GET', '/api/fleet'], ['GET', '/api/fleet?local=0'], ['DELETE', '/api/chat/alphabot/threads/voice'], ['POST', '/api/chat/alphabot/threads/voice'],
      ['GET', '/api/chat/alphabot@third/threads'], ['GET', '/api/chat/alphabot%40third/threads'], ['GET', '/api/chat/alphabot/threads/../../x'], ['POST', '/api/chat/alphabot/threads/voice/send/x'], ['GET', '/api/chat/alphabot/attachments/a%2fb'],
      ['POST', '/api/terminal/alphabot/send'], ['POST', '/api/new-bot'], ['POST', '/api/bot/alphabot/config'], ['GET', '/api/devices'], ['POST', '/api/harness/update'], ['GET', '/api/harness/update'], ['POST', '/mcp'], ['GET', '/ws/chat/alphabot/voice'], ['POST', '/api/mailgraph/send'], ['GET', '/'], ['POST', '/api/devices/approve'],
      ['POST', '/api/bot/alphabot/activity'], ['GET', '/api/bot/alphabot%40third/activity'], ['GET', '/api/bot/alphabot@third/activity'], ['GET', '/api/bot/alphabot/model']]
    for (const [method, p] of no) expect([method, p, (await g.call(TAILNET, p, { method, headers: HOST_CALL })).in]).toEqual([method, p, null])
  })

  test('listed for mail is not listed for chat', async () => {
    const g = await rig(ON)
    g.verdicts[TAILNET] = { kind: 'listed', name: 'linuxbox', aliases: ['linuxbox'], chat: false }
    for (const [method, p] of [['POST', '/api/mail'], ['GET', '/api/identity'], ['GET', '/api/fleet?local=1']] as const) expect((await g.call(TAILNET, p, { method, headers: HOST_CALL })).in).toBe('host/host')
    for (const [method, p] of [['GET', '/api/chat/alphabot/threads'], ['POST', '/api/chat/alphabot/threads/voice/send'], ['POST', '/api/chat/alphabot/threads/voice/attach'], ['GET', '/api/chat/alphabot/attachments/a.png'], ['GET', '/api/bot/alphabot/activity']] as const) {
      const r = await g.call(TAILNET, p, { method, headers: HOST_CALL })
      expect([p, r.status]).toEqual([p, 401])
      expect(r.body!.error).toContain('auth hosts add linuxbox --chat')
    }
  })

  test('this machine by its own tailnet address: only what discovery asks', async () => {
    const g = await rig(ON)
    g.verdicts[TAILNET] = { kind: 'self', name: 'homebot' }
    expect((await g.call(TAILNET, '/api/identity', { headers: HOST_CALL })).in).toBe('host/host')
    expect((await g.call(TAILNET, '/api/identity')).status).toBe(401)
    expect((await g.call(TAILNET, '/api/mail', { method: 'POST', headers: HOST_CALL })).status).toBe(401)
    expect((await g.call(TAILNET, '/api/chat/alphabot/threads', { headers: HOST_CALL })).status).toBe(401)
  })

  test('a host that is not listed is told what to do, and it is logged once a day', async () => {
    const g = await rig(ON)
    g.verdicts[TAILNET] = { kind: 'unlisted', name: 'linuxbox' }
    const r = await g.call(TAILNET, '/api/mail', { method: 'POST' })
    expect(r.status).toBe(401)
    expect(r.body!.error).toContain('seeyourai auth hosts add linuxbox')
    await g.call(TAILNET, '/api/mail', { method: 'POST' })
    expect(g.logs.filter(l => l.includes('linuxbox'))).toHaveLength(1)
    g.clock.t += 24 * 3600_000
    await g.call(TAILNET, '/api/mail', { method: 'POST' })
    expect(g.logs.filter(l => l.includes('linuxbox'))).toHaveLength(2)
  })

  test('a file that cannot be read counts as on', async () => {
    for (const bad of ['', '{', '[]', '"x"', 'null', '{"sessions":[]}', '{"hosts":{}}', '{"credentials":1}', '{"hosts":[null]}', '{"hosts":[{"name":"a","nodeId":1,"addedAt":1}]}', '{"hosts":[{"name":"a","nodeId":"n","addedAt":1,"chat":"yes"}]}', '{"credentials":[null]}', '{"sessions":{"k":null}}', '{"sessions":{"k":{"createdAt":1,"expiresAt":"never","label":"x"}}}', '{"enrollments":{"k":null}}', '{"pinHash":5}', '{"enforce":"no"}']) {
      const g = await rig(bad)
      expect([bad, signInMode(await loadAuth(g.dir))]).toEqual([bad, 'on'])
      expect([bad, (await g.call(TAILNET, '/api/fleet')).status]).toEqual([bad, 401])
      expect((await g.call(LOCAL, '/api/fleet')).in).toBe('full/loopback')
      expect(g.logs.some(l => l.includes('damaged'))).toBe(true)
      await expect(saveAuth(g.dir, await loadAuth(g.dir))).rejects.toThrow('damaged')
    }
  })
  test('a folder where the file should be counts too; a missing one, on a host that never required sign-in, does not', async () => {
    const g = await rig(null)
    expect(signInMode(await loadAuth(g.dir))).toBe('off')
    await mkdir(join(g.dir, 'auth.json'))
    expect((await g.call(TAILNET, '/api/fleet')).status).toBe(401)
  })
  test('a file that has gone missing while sign-in was required counts as on, and is not written over', async () => {
    const g = await rig(ON)
    expect((await g.call(TAILNET, '/api/fleet')).status).toBe(401)
    await rm(join(g.dir, 'auth.json'))
    const s = await loadAuth(g.dir)
    expect([s.damaged, signInMode(s)]).toEqual([true, 'on'])
    expect((await g.call(TAILNET, '/api/fleet')).status).toBe(401)
    expect((await g.call(LOCAL, '/api/fleet')).in).toBe('full/loopback')
    await expect(saveAuth(g.dir, s)).rejects.toThrow('damaged')
    // The whole directory too.
    await rm(g.dir, { recursive: true })
    expect(signInMode(await loadAuth(g.dir))).toBe('on')
  })
  test('turning sign-in off takes the marker away, so a missing file is then just "not set up"', async () => {
    const g = await rig(ON)
    expect(await Bun.file(enforceMarkerPath(g.dir)).exists()).toBe(true)
    await saveAuth(g.dir, { ...(await loadAuth(g.dir)), enforce: false })
    expect(await Bun.file(enforceMarkerPath(g.dir)).exists()).toBe(false)
    await rm(join(g.dir, 'auth.json'))
    expect(signInMode(await loadAuth(g.dir))).toBe('off')
  })
  test('a host from before the marker existed gets one when the daemon starts (markEnforced)', async () => {
    const g = await rig(null)
    await writeFile(join(g.dir, 'auth.json'), JSON.stringify({ enforce: true, pinHash: 'x' }))
    expect(await Bun.file(enforceMarkerPath(g.dir)).exists()).toBe(false)
    await markEnforced(g.dir, true)
    await markEnforced(g.dir, true) // again: nothing to say
    await rm(join(g.dir, 'auth.json'))
    expect(signInMode(await loadAuth(g.dir))).toBe('on')
  })
})

describe('watch', () => {
  test('refuses nobody and says who would be, once a day for each caller and path', async () => {
    const g = await rig({ watch: true, pinHash: 'x' })
    for (let i = 0; i < 2; i++) for (const p of PATHS) {
      const r = await g.call(TAILNET, p)
      expect([p, r.in, r.admitted!.signIn]).toEqual([p, 'full/perimeter', false])
      expect((await g.call(LOCAL, p)).in).toBe('full/perimeter')
      // A signed-in browser is the owner, even while sign-in is only watched.
      expect((await g.call(LAN, p, { headers: g.cookie })).in).toBe('full/session')
    }
    // /api/fleet and /api/fleet?local=1 are one path.
    expect(g.logs).toHaveLength(PATHS.length - 1)
    expect(g.logs.every(l => l.startsWith('daemon: SIGN-IN WATCH: would refuse') && l.includes(TAILNET))).toBe(true)
    g.clock.t += 24 * 3600_000
    await g.call(TAILNET, '/api/fleet')
    expect(g.logs).toHaveLength(PATHS.length)
    await g.call(LOCAL, '/api/fleet', { headers: { 'x-forwarded-for': '100.64.0.44' } })
    expect(g.logs.at(-1)).toContain('100.64.0.44 through a proxy here')
    // `on` wins.
    expect(signInMode({ ...(await loadAuth(g.dir)), enforce: true })).toBe('on')
  })
  test('the log cannot be filled, or written into', async () => {
    const g = await rig({ watch: true, pinHash: 'x' })
    for (let i = 0; i < 2100; i++) await g.call(TAILNET, `/x${i}`)
    expect(g.logs.length).toBe(2001)
    const h = await rig({ watch: true, pinHash: 'x' })
    await h.call(TAILNET, '/a%0Afake-line' + 'y'.repeat(500))
    expect(h.logs[0]!.includes('\n')).toBe(false)
    expect(h.logs[0]!.length).toBeLessThan(300)
  }, 30_000)
})

test('who is really calling', () => {
  const req = (h: Record<string, string>) => new Request('http://localhost/', { headers: h })
  expect(wasForwarded(req({ 'x-forwarded-anything': '' }))).toBe(true)
  expect(wasForwarded(req({ accept: 'x' }))).toBe(false)
  expect(isLoopbackHost(null)).toBe(true)
  expect(isLoopbackHost('127.1.example')).toBe(false)
  expect(isDirectLocal(req({ host: 'localhost' }), TAILNET)).toBe(false)
  expect(isDirectLocal(req({ host: 'localhost' }), null)).toBe(false)
  // The last entry is the proxy's; the ones before it are the caller's own text.
  expect(clientAddress(req({ 'x-forwarded-for': '203.0.113.9, 100.64.0.3' }), LOCAL)).toBe('100.64.0.3')
  expect(clientAddress(req({ 'x-forwarded-for': '127.0.0.1' }), LOCAL)).toBe(null)
  expect(clientAddress(req({ 'x-forwarded-for': 'x' }), LOCAL)).toBe(null)
  expect(clientAddress(req({ 'x-forwarded-for': '203.0.113.9' }), TAILNET)).toBe(TAILNET)
  expect(clientAddress(req({ host: 'localhost' }), LOCAL)).toBe(LOCAL)
})

test('what a PIN may be', () => {
  for (const p of ['482913', '112233', '000001', '12345678901'.slice(0, 10) + '0']) expect([p, pinProblem(p)]).toEqual([p, null])
  for (const p of ['', '12345', '48291a', '1234567890123', '111111', '123456', '987654', ' 482913', '121212', '123123', '482482', '12341234', '48294829', '1231231231', '890123', '210987', '7654321']) expect([p, pinProblem(p) !== null]).toEqual([p, true])
})
