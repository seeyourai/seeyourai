// Locked by default (access/access-profile, gate, route-kit requireOwner): a new install is
// Locked, an old one stays Home with a banner, and in both what changes trust needs the signed-in
// owner, never a program on this machine (a bot). Every case with invented callers only.

import { afterEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { mkdtemp } from './tmp.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accessProfile, authDir, createSession, enforceMarkerPath, loadAuth, lockedTo, saveAuth, signInMode, terminalOn, updateAuth, type AuthState } from '../src/access/auth-store.ts'
import { homeWasUsed, ignoredWideningNote, looksLikeBrowser, peerAccessFor, settleAccessProfile } from '../src/access/access-profile.ts'
import { settlesProfile } from '../src/cli.ts'
import { createGate, type GateDeps } from '../src/access/gate.ts'
import { HOST_CALL, type HostVerdict } from '../src/access/host-credential.ts'
import { startDaemon } from '../src/commands/daemon.ts'
import { requireOwner, requirePower, type RouteCtx } from '../src/access/require.ts'
import { terminalRefusal } from '../src/commands/terminal-routes.ts'
import { authProfile, authRequire, authTerminal, ownerAtTerminal } from '../src/access/auth-cli.ts'
import { hashPassword } from '../src/access/auth-store.ts'
import { deviceRequestMail } from '../src/access/device-notifier.ts'
import { bannerLine, lockStep } from '../src/ui/access-banner.ts'
import type { AccessInfo } from '../src/ui/access-banner.ts'
import type { VoiceService } from '../src/voice/voice.ts'
import { tlsTestPort } from './fixtures/tls-port.ts'

const LOCAL = '127.0.0.1'
const TAILNET = '100.64.0.9'
const LAN = '192.0.2.7'

const dirs: string[] = []
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }) })
const tmp = async (p: string) => { const d = await mkdtemp(join(tmpdir(), p)); dirs.push(d); return d }

const BROWSER = { accept: 'text/html,application/xhtml+xml', 'user-agent': 'Mozilla/5.0 (demo)', 'sec-fetch-mode': 'navigate' }

// ---------------------------------------------------------------- new or existing install

describe('which profile a home starts with', () => {
  test('a brand-new home is Locked; the installer\'s bin/ does not count as used', async () => {
    for (const setup of [async (_h: string) => {}, async (h: string) => { await mkdir(join(h, 'bin'), { recursive: true }); await writeFile(join(h, 'bin', 'seeyourai'), '') }]) {
      const home = await tmp('syai-new-')
      await setup(home)
      expect(homeWasUsed(home)).toBe(false)
      expect(await settleAccessProfile(home, 'locked')).toEqual({ profile: 'locked', decided: true })
      const s = await loadAuth(authDir(home))
      expect([accessProfile(s), signInMode(s), terminalOn(s)]).toEqual(['locked', 'on', false])
      // The decision is kept: the sign-in marker records it too.
      expect(await Bun.file(enforceMarkerPath(authDir(home))).exists()).toBe(true)
    }
  })

  test('a new install whose dashboard is only being started is Locked too, however slow the dashboard is to look', async () => {
    for (const files of [[], ['daemon-start.lock'], ['daemon-start.lock', 'daemon-start.lock-journal', 'daemon.lock', 'daemon.lock-journal', 'daemon.pid', 'daemon.log']]) {
      const home = await tmp('syai-starting-')
      await mkdir(join(home, '.watchdog'), { recursive: true })
      for (const f of files) await writeFile(join(home, '.watchdog', f), '')
      expect([files, (await settleAccessProfile(home, 'locked')).profile]).toEqual([files, 'locked'])
    }
  })

  test('several processes deciding at once, or one that was cut off while deciding, still give Locked', async () => {
    for (let i = 0; i < 20; i++) {
      const home = await tmp('syai-many-')
      const all = await Promise.all([1, 2, 3, 4].map(() => settleAccessProfile(home, 'locked')))
      expect(all.map(r => r.profile)).toEqual(['locked', 'locked', 'locked', 'locked'])
    }
    const home = await tmp('syai-cut-')
    await mkdir(authDir(home), { recursive: true })
    for (const f of ['auth.json.lock', 'auth.json.lock-journal']) await writeFile(join(authDir(home), f), '')
    expect((await settleAccessProfile(home, 'locked')).profile).toBe('locked')
  })

  test('every command decides it first, by any of its names; the often-run internal ones do not', () => {
    const settles = (...lines: string[]) => lines.map(l => { const [v, ...a] = l.split(' '); return settlesProfile(v!, a) })
    expect(settles('install-cron', 'background on', 'daemon start', 'auth pin', 'setup', 'worker join', 'responsibility on', 'update', 'version')).toEqual(Array(9).fill(true))
    expect(settles('internal daemon', 'uninstall', 'no-such-command')).toEqual([false, false, false])
  })

  test('a home that ran before is Home, whatever it left behind, and nothing about it changes', async () => {
    const traces: [string, (h: string) => Promise<void>][] = [
      ['a bot', async h => { await mkdir(join(h, 'bots'), { recursive: true }); await writeFile(join(h, 'bots', 'helperbot.env'), 'BOT_DIR=/nonexistent\n') }],
      ['the daemon key', async h => { await mkdir(join(h, '.watchdog'), { recursive: true }); await writeFile(join(h, '.watchdog', 'daemon-key'), 'x') }],
      ['the sign-in folder', async h => { await mkdir(authDir(h), { recursive: true }); await writeFile(join(authDir(h), 'short-signin.json'), '{"devices":[]}') }],
      ['a PIN, never required', async h => { await saveAuth(authDir(h), { ...(await loadAuth(authDir(h))), pinHash: 'x' }) }],
      ['the "sign-in required" marker', async h => { await writeFile(enforceMarkerPath(authDir(h)), '') }],
    ]
    for (const [what, leave] of traces) {
      const home = await tmp('syai-old-')
      await leave(home)
      expect([what, homeWasUsed(home)]).toEqual([what, true])
      expect([what, (await settleAccessProfile(home, 'locked')).profile]).toEqual([what, 'home'])
    }
    // Home with sign-in never required: still off, so nobody is locked out by the update.
    const home = await tmp('syai-old-')
    await mkdir(join(home, '.watchdog'), { recursive: true })
    await writeFile(join(home, '.watchdog', 'daemon-key'), 'x')
    await settleAccessProfile(home, 'locked')
    const s = await loadAuth(authDir(home))
    expect([accessProfile(s), signInMode(s), terminalOn(s)]).toEqual(['home', 'off', true])
  })

  test('a profile once chosen is never changed by a start; a damaged file is left alone', async () => {
    const home = await tmp('syai-kept-')
    await settleAccessProfile(home, 'locked')
    await updateAuth(authDir(home), s => lockedTo(s, 'home'))
    expect(await settleAccessProfile(home, 'locked')).toEqual({ profile: 'home', decided: false })
    const bad = await tmp('syai-bad-')
    await mkdir(authDir(bad), { recursive: true })
    await writeFile(join(authDir(bad), 'auth.json'), '{not json')
    expect((await settleAccessProfile(bad, 'locked')).decided).toBe(false)
    expect(signInMode(await loadAuth(authDir(bad)))).toBe('on')
  })

  test('locking turns Terminal off; the owner may turn it on again; going Home keeps the choice', () => {
    const base = { profile: 'home' as const } as AuthState
    expect(terminalOn(base)).toBe(true)
    const locked = lockedTo({ ...base, terminal: true }, 'locked')
    expect(terminalOn(locked)).toBe(false)
    expect(terminalOn({ ...locked, terminal: true })).toBe(true)
    expect(terminalOn(lockedTo({ ...locked, terminal: true }, 'home'))).toBe(true)
  })
})

// ---------------------------------------------------------------- the gate

async function rig(auth: Partial<AuthState>, peerAccess: GateDeps['peerAccess'] = { trustLoopback: true, extraCidrs: '192.0.2.0/24', allowAny: false }) {
  const dir = await tmp('syai-lgate-')
  await saveAuth(dir, { ...(await loadAuth(dir)), ...auth })
  const token = (await createSession(dir, 'test'))!
  const logs: string[] = []
  const verdicts: Record<string, HostVerdict> = {}
  const gate = createGate({
    authDirPath: dir,
    peerAccess,
    loginOnly: { cidrs: [] },
    verifyHost: async ip => verdicts[String(ip)] ?? { kind: 'unknown' },
    tokenOf: req => /sya_session=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1],
    logRefusal: () => {},
    log: l => { logs.push(l) },
  })
  const call = async (peer: string | null, path: string, init: RequestInit = {}) => {
    const req = new Request(`http://localhost:4300${path}`, init)
    // A computer-to-computer call names the address it dialled, as seyourai's own do.
    if (!req.headers.has('host')) req.headers.set('host', peer === LOCAL ? 'localhost:4300' : req.headers.has('x-seeyourai-call') ? '100.64.0.1:4300' : 'demo-host.example.ts.net:4300')
    const r = await gate(req, new URL(req.url), peer)
    if (!('response' in r)) return { in: `${r.access}/${r.via}`, admitted: r, status: 200 }
    return { in: null, status: r.response.status, admitted: null }
  }
  return { dir, call, cookie: { cookie: `sya_session=${token}` }, logs, verdicts }
}

const LOCKED: Partial<AuthState> = { profile: 'locked', pinHash: 'x' }

describe('Locked: the gate', () => {
  test('a browser on this machine signs in; a program on it (a bot, the CLI) keeps the bot-level API', async () => {
    const g = await rig(LOCKED)
    for (const p of ['/', '/api/fleet', '/api/terminal/sessions']) {
      const r = await g.call(LOCAL, p, { headers: BROWSER })
      expect([p, r.in]).toEqual([p, null])
      expect([401, 302, 303]).toContain(r.status)
    }
    // Each browser header alone is enough.
    const each: Record<string, string>[] = [{ origin: 'http://localhost:4300' }, { 'sec-fetch-site': 'same-origin' }, { accept: 'text/html' }, { 'user-agent': 'Mozilla/5.0' }]
    for (const h of each) {
      expect((await g.call(LOCAL, '/api/fleet', { headers: h })).in).toBeNull()
    }
    const prog = await g.call(LOCAL, '/api/fleet')
    expect(prog.in).toBe('full/loopback')
    expect(prog.admitted!.profile).toBe('locked')
    // A signed-in browser is the owner.
    expect((await g.call(LOCAL, '/', { headers: { ...BROWSER, ...g.cookie } })).in).toBe('full/session')
  })

  test('the tailnet and trusted networks sign in: the environment\'s widening is ignored, and the log says so', async () => {
    const g = await rig(LOCKED, { trustLoopback: true, extraCidrs: '192.0.2.0/24', allowAny: true })
    for (const peer of [TAILNET, LAN, '203.0.113.5']) {
      const r = await g.call(peer, '/api/fleet')
      expect([peer, r.in]).toEqual([peer, null])
      expect((await g.call(peer, '/api/fleet', { headers: g.cookie })).in).toBe('full/session')
    }
    const note = g.logs.find(l => l.includes('IGNORED'))!
    expect(note).toContain('SEEYOURAI_TRUSTED_CIDRS')
    expect(note).toContain('SEEYOURAI_ALLOW_ANY_PEER')
    expect(note).not.toContain('192.0.2.0/24') // the setting's name, never its value
    expect(peerAccessFor({ profile: 'locked' } as AuthState, { extraCidrs: '192.0.2.0/24', allowAny: true })).toEqual({ extraCidrs: undefined, allowAny: false })
    expect(peerAccessFor({ profile: 'home' } as AuthState, { extraCidrs: '192.0.2.0/24' }).extraCidrs).toBe('192.0.2.0/24')
    expect(ignoredWideningNote({ profile: 'home' } as AuthState, { allowAny: true })).toBeNull()
  })

  test('the owner\'s computers stay a trusted set: listed ones in, unlisted and older ones told why', async () => {
    const g = await rig(LOCKED)
    g.verdicts[TAILNET] = { kind: 'listed', name: 'demo-host', aliases: ['demo-host', TAILNET], chat: true }
    for (const [method, p] of [['POST', '/api/mail'], ['GET', '/api/identity'], ['GET', '/api/fleet?local=1'], ['GET', '/api/chat/helperbot/threads']] as const) {
      expect([p, (await g.call(TAILNET, p, { method, headers: HOST_CALL })).in]).toEqual([p, 'host/host'])
    }
    // Never the owner's routes or a shell.
    for (const p of ['/api/terminal/sessions', '/api/access/profile', '/api/devices/approve', '/api/bot/helperbot/config']) {
      expect([p, (await g.call(TAILNET, p, { method: 'POST', headers: HOST_CALL })).in]).toEqual([p, null])
    }
    // A machine of the owner's that is not listed, and a stranger on the tailnet: refused.
    const other = '100.64.0.10'
    g.verdicts[other] = { kind: 'unlisted', name: 'demo-host-2' }
    expect((await g.call(other, '/api/mail', { method: 'POST', headers: HOST_CALL })).status).toBe(401)
    expect((await g.call('100.64.0.11', '/api/identity', { headers: HOST_CALL })).status).toBe(401)
    // A listed computer whose seeyourai is too old to send the header: refused, not crashed.
    expect((await g.call(TAILNET, '/api/identity')).status).toBe(401)
  })
})

describe('Home: the gate', () => {
  test('as before: this machine and the tailnet are in without signing in; a session is the owner', async () => {
    const g = await rig({ profile: 'home', pinHash: 'x' })
    expect((await g.call(LOCAL, '/', { headers: BROWSER })).in).toBe('full/perimeter')
    expect((await g.call(TAILNET, '/api/fleet')).in).toBe('full/perimeter')
    expect((await g.call(LAN, '/api/fleet')).in).toBe('full/perimeter')
    expect((await g.call(LAN, '/api/fleet', { headers: g.cookie })).in).toBe('full/session')
  })

  test('the proxy hole: at loopback with another Host or forwarding headers is not this machine', async () => {
    const g = await rig({ profile: 'home' }, { trustLoopback: true })
    // No address said: refused.
    expect((await g.call(LOCAL, '/api/fleet', { headers: { host: 'demo-host.example.ts.net' } })).status).toBe(403)
    expect((await g.call(LOCAL, '/api/fleet', { headers: { host: 'localhost:4300', 'x-forwarded-host': 'demo-host.example.ts.net' } })).status).toBe(403)
    // From a stranger, through the proxy (as a public tunnel would bring it): refused.
    expect((await g.call(LOCAL, '/api/fleet', { headers: { host: 'demo-host.example.ts.net', 'x-forwarded-for': '203.0.113.5' } })).status).toBe(403)
    // From the tailnet, through Tailscale Serve: judged as the tailnet, as before.
    expect((await g.call(LOCAL, '/api/fleet', { headers: { host: 'demo-host.example.ts.net', 'x-forwarded-for': TAILNET } })).in).toBe('full/perimeter')
    // This machine itself.
    expect((await g.call(LOCAL, '/api/fleet')).in).toBe('full/perimeter')
  })
})

// ---------------------------------------------------------------- the routes' own checks

const ctx = (c: Partial<RouteCtx>): RouteCtx => ({ access: 'full', ...c }) as RouteCtx

describe('owner-only and power checks', () => {
  test('the owner is a signed-in session, in either profile; nothing else', () => {
    for (const profile of ['locked', 'home'] as const) {
      expect(requireOwner(ctx({ via: 'session', profile, signIn: true }))).toBeNull()
      expect(requireOwner(ctx({ via: 'session', profile, signIn: false }))).toBeNull()
      for (const via of ['loopback', 'perimeter', 'host', 'login', undefined] as const) {
        const r = requireOwner(ctx({ via, profile }))
        expect([profile, via, r?.status]).toEqual([profile, via, 403])
      }
      expect(requireOwner(ctx({ access: 'host', via: 'host', profile }))?.status).toBe(403)
    }
  })
  test('power (Terminal, writing a bot\'s settings, showing its secrets): full access in Home, the owner in Locked', () => {
    expect(requirePower(ctx({ via: 'loopback', profile: 'home' }))).toBeNull()
    expect(requirePower(ctx({ via: 'perimeter', profile: 'home' }))).toBeNull()
    expect(requirePower(ctx({ via: 'loopback', profile: 'locked' }))?.status).toBe(403)
    expect(requirePower(ctx({ via: 'session', profile: 'locked' }))).toBeNull()
    expect(requirePower(ctx({ access: 'host', via: 'host', profile: 'home' }))?.status).toBe(403)
  })
  test('Terminal off is refused even for the owner', async () => {
    const r = terminalRefusal(ctx({ via: 'session', profile: 'locked', terminal: false }))!
    expect(r.status).toBe(403)
    expect(((await r.json()) as { reason?: string }).reason).toBe('terminal-off')
    expect(terminalRefusal(ctx({ via: 'session', profile: 'locked', terminal: true }))).toBeNull()
    expect(terminalRefusal(ctx({ via: 'loopback', profile: 'locked', terminal: true }))?.status).toBe(403)
  })
})

// ---------------------------------------------------------------- the real daemon, end to end

const fakeVoice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService

async function withDaemon(o: { fresh: boolean; pin?: boolean; env?: { extraCidrs?: string; allowAny?: boolean } }, fn: (h: { port: number; home: string; cookie: string; logs: string[] }) => Promise<void>) {
  const home = await tmp('syai-locked-')
  if (!o.fresh) { await mkdir(join(home, '.watchdog'), { recursive: true }); await writeFile(join(home, '.watchdog', 'daemon-key'), 'x') } // ran before
  await mkdir(join(home, 'bots'), { recursive: true })
  // A new install that has started once and had its PIN set: the profile was settled first.
  if (o.fresh && o.pin) await settleAccessProfile(home, 'locked')
  if (o.pin) await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), pinHash: await hashPassword('482913') })
  const prevTls = process.env.SEEYOURAI_TLS_PORT
  process.env.SEEYOURAI_TLS_PORT = String(tlsTestPort())
  const logs: string[] = []
  const origErr = console.error
  console.error = (...a: unknown[]) => { logs.push(a.map(String).join(' ')) }
  let s: Awaited<ReturnType<typeof startDaemon>>
  try {
    s = await startDaemon({
      port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test',
      tlsAutoRenew: false, voice: fakeVoice, appApiPort: null, peerAccess: { trustLoopback: true, ...o.env }, ownerName: null,
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
      loginOnly: { cidrs: [], invalid: [] },
      freshInstallProfile: 'locked',
    })
  } finally { console.error = origErr }
  // Writing the bot's env after the start: the daemon read the home as it was.
  await writeFile(join(home, 'bots', 'helperbot.env'), 'BOT_DIR=/nonexistent\nTELEGRAM_BOT_TOKEN=123:demo-not-real\n')
  try {
    const token = await createSession(authDir(home), 'test')
    await fn({ port: s.port, home, cookie: `sya_session=${token}`, logs })
  } finally {
    s.stop()
    if (prevTls === undefined) delete process.env.SEEYOURAI_TLS_PORT
    else process.env.SEEYOURAI_TLS_PORT = prevTls
  }
}

const OWNER_ROUTES: [string, string, unknown][] = [
  ['POST', '/api/access/profile', { profile: 'home' }],
  ['POST', '/api/access/terminal', { on: true }],
  ['POST', '/api/devices/approve', { id: 'demo' }],
  ['POST', '/api/devices/deny', { id: 'demo' }],
  ['POST', '/api/devices/revoke', { id: 'demo' }],
  ['POST', '/api/devices/short-signin/add', { ip: '192.0.2.44', label: 'Shared tablet' }],
  ['POST', '/api/devices/short-signin/remove', { ip: '192.0.2.44' }],
  ['POST', '/api/devices/short-signin/init', {}],
  // An outside address the bots' messages are sent to, and who is told about what: a bot must not set them.
  ['POST', '/api/push/subscribe', { subscription: { endpoint: 'https://push.example.com/send/demo', keys: { p256dh: 'p-demo', auth: 'a-demo' } } }],
  ['POST', '/api/push/unsubscribe', { endpoint: 'https://push.example.com/send/demo' }],
  ['POST', '/api/notify/settings', { bot: 'helperbot', mode: 'off' }],
]
const POWER_ROUTES: [string, string, unknown][] = [
  ['GET', '/api/terminal/sessions', undefined],
  ['POST', '/api/terminal/spawn', { name: 'demo', cmd: 'true' }],
  ['POST', '/api/bot/helperbot/config', { key: 'BOT_CMD', value: 'true' }],
  ['GET', '/api/bot/helperbot/config?reveal=1', undefined],
]

const send = (port: number, [method, path, body]: [string, string, unknown], headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${port}${path}`, {
    method, redirect: 'manual',
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })

needs('listen').describe('the daemon, end to end', () => {
  test('new install ⇒ Locked: owner and power routes refuse this machine, a browser here signs in, the owner gets through', async () => {
    await withDaemon({ fresh: true, pin: true, env: { extraCidrs: '192.0.2.0/24', allowAny: true } }, async h => {
      expect(h.logs.join('')).toContain('IGNORED')
      const a = await (await fetch(`http://127.0.0.1:${h.port}/api/access`)).json() as AccessInfo
      expect([a.profile, a.signIn, a.terminal, a.owner]).toEqual(['locked', 'on', false, false])
      expect(a.ignored.sort()).toEqual(['SEEYOURAI_ALLOW_ANY_PEER', 'SEEYOURAI_TRUSTED_CIDRS'])
      for (const r of [...OWNER_ROUTES, ...POWER_ROUTES]) {
        expect([r[1], (await send(h.port, r)).status]).toEqual([r[1], 403])
      }
      // A browser on this machine: the sign-in page, not the dashboard.
      const page = await fetch(`http://127.0.0.1:${h.port}/`, { redirect: 'manual', headers: BROWSER })
      expect(page.status).not.toBe(200)
      // The owner, signed in: Terminal is off until they turn it on, then theirs.
      const owner = { cookie: h.cookie }
      expect((await send(h.port, POWER_ROUTES[0]!, owner)).status).toBe(403)
      expect((await send(h.port, ['POST', '/api/access/terminal', { on: true }], owner)).status).toBe(200)
      expect((await send(h.port, POWER_ROUTES[0]!, owner)).status).toBe(200)
      expect((await send(h.port, POWER_ROUTES[3]!, owner)).status).toBe(200)
      expect((await send(h.port, ['POST', '/api/devices/approve', { id: 'nope' }], owner)).status).not.toBe(403)
      expect((await send(h.port, ['POST', '/api/push/unsubscribe', { endpoint: 'https://push.example.com/send/demo' }], owner)).status).toBe(200)
      expect((await send(h.port, ['POST', '/api/notify/settings', { bot: 'helperbot', mode: 'off' }], owner)).status).not.toBe(403)
      // A program here still has the bot-level API, and the push key a page subscribes with.
      expect((await fetch(`http://127.0.0.1:${h.port}/api/fleet`)).status).toBe(200)
      expect((await fetch(`http://127.0.0.1:${h.port}/api/push/key`)).status).toBe(200)
    })
  }, 30_000)

  test('a brand-new home, first start: Locked, nothing to sign in with yet, and bots still work', async () => {
    await withDaemon({ fresh: true }, async h => {
      expect(h.logs.join('\n')).toContain('LOCKED')
      const a = await (await fetch(`http://127.0.0.1:${h.port}/api/access`)).json() as AccessInfo
      expect([a.profile, a.signIn, a.terminal, a.configured]).toEqual(['locked', 'on', false, false])
      expect((await fetch(`http://127.0.0.1:${h.port}/api/fleet`)).status).toBe(200)
      // A browser here is not let in: it is sent to the sign-in page (which says what to set up), never given JSON.
      const nav = await fetch(`http://127.0.0.1:${h.port}/api/fleet`, { headers: BROWSER, redirect: 'manual' })
      expect([nav.status, nav.headers.get('location')]).toEqual([302, '/login?next=%2Fapi%2Ffleet'])
      for (const r of [...OWNER_ROUTES, ...POWER_ROUTES]) expect([r[1], (await send(h.port, r)).status]).toEqual([r[1], 403])
    })
  }, 30_000)

  test('existing install ⇒ Home: as before, plus the banner; owner routes still refuse this machine', async () => {
    await withDaemon({ fresh: false }, async h => {
      const a = await (await fetch(`http://127.0.0.1:${h.port}/api/access`)).json() as AccessInfo
      expect([a.profile, a.signIn, a.terminal, a.owner, a.configured]).toEqual(['home', 'off', true, false, false])
      expect(bannerLine(a)).toContain('without signing in, including Terminal')
      expect(lockStep(a).kind).toBe('set-pin') // nothing to sign in with yet: never lock the owner out
      for (const r of OWNER_ROUTES) expect([r[1], (await send(h.port, r)).status]).toEqual([r[1], 403])
      // Home keeps the power routes for full access, as before.
      expect((await send(h.port, POWER_ROUTES[0]!)).status).toBe(200)
      // Without a PIN even a signed-in session cannot lock: it would lock the owner out.
      const r = await send(h.port, ['POST', '/api/access/profile', { profile: 'locked' }], { cookie: h.cookie })
      expect(r.status).toBe(409)
      expect(((await r.json()) as { reason?: string }).reason).toBe('no-credential')
    })
  }, 30_000)

  test('Lock it down from Home: the owner, with a PIN set; then this machine\'s browser signs in', async () => {
    await withDaemon({ fresh: false, pin: true }, async h => {
      expect((await send(h.port, ['POST', '/api/access/profile', { profile: 'locked' }])).status).toBe(403)
      const r = await send(h.port, ['POST', '/api/access/profile', { profile: 'locked' }], { cookie: h.cookie })
      expect(r.status).toBe(200)
      const a = (await r.json()) as AccessInfo
      expect([a.profile, a.signIn, a.terminal, bannerLine(a)]).toEqual(['locked', 'on', false, null])
      expect(accessProfile(await loadAuth(authDir(h.home)))).toBe('locked')
      expect((await fetch(`http://127.0.0.1:${h.port}/`, { redirect: 'manual', headers: BROWSER })).status).not.toBe(200)
      expect((await fetch(`http://127.0.0.1:${h.port}/`, { redirect: 'manual', headers: { ...BROWSER, cookie: h.cookie } })).status).toBe(200)
    })
  }, 30_000)
})

// ---------------------------------------------------------------- the CLI

describe('the CLI asks for the owner at a terminal', () => {
  const home = async (pin: string | null) => {
    const h = await tmp('syai-cli-')
    if (pin) await saveAuth(authDir(h), { ...(await loadAuth(authDir(h))), pinHash: await hashPassword(pin) })
    return h
  }
  const noWait = async () => {}
  test('no terminal (a script, a bot): refused, PIN or not', async () => {
    for (const pin of [null, '482913']) {
      const why = await ownerAtTerminal({ seeyouraiHome: await home(pin) }, { isTTY: false, env: {}, ask: async () => '482913', wait: noWait })
      expect(why).toContain('Refusing')
    }
  })
  test('at a terminal: the PIN (or nothing yet, to set the first one)', async () => {
    const h = await home('482913')
    expect(await ownerAtTerminal({ seeyouraiHome: h }, { isTTY: true, env: {}, ask: async () => '482913', wait: noWait })).toBeNull()
    expect(await ownerAtTerminal({ seeyouraiHome: h }, { isTTY: true, env: {}, ask: async () => '000000', wait: noWait })).toContain('Not changed')
    expect(await ownerAtTerminal({ seeyouraiHome: await home(null) }, { isTTY: true, env: {}, ask: async () => '', wait: noWait })).toBeNull()
  })
  test('profile and Terminal; Locked needs a way to sign in, and keeps sign-in required', async () => {
    const empty = await home(null)
    expect(await authProfile('locked', { seeyouraiHome: empty })).toContain('Refusing')
    const h = await home('482913')
    expect(await authProfile('locked', { seeyouraiHome: h })).toContain('LOCKED')
    expect(await authRequire('off', { seeyouraiHome: h })).toContain('Locked')
    expect(signInMode(await loadAuth(authDir(h)))).toBe('on')
    expect(await authTerminal(true, { seeyouraiHome: h })).toContain('on')
    expect(terminalOn(await loadAuth(authDir(h)))).toBe(true)
    expect(await authProfile(null, { seeyouraiHome: h })).toContain('Terminal: on')
  })
})

// ---------------------------------------------------------------- what bots are told

describe('nothing steers a bot to widen access', () => {
  test('the device-request mail asks the bot to tell its human, with no way to approve', () => {
    const m = deviceRequestMail({ id: 'demo-id', code: 'K7P2', ip: '192.0.2.44', hostname: '(none)', device: 'a phone', name: 'demo phone', expiresAt: Date.now() + 60_000 } as never, 4300)
    expect(m.body).not.toContain('curl')
    expect(m.body).not.toContain('/api/devices/approve')
    expect(m.body).toContain('Access page')
    expect(m.body).toContain('belong to your human')
  })
  test('looksLikeBrowser: browsers yes, a plain program no', () => {
    expect(looksLikeBrowser(new Request('http://localhost/', { headers: BROWSER }))).toBe(true)
    expect(looksLikeBrowser(new Request('http://localhost/', { headers: { 'user-agent': 'curl/8.0', accept: '*/*' } }))).toBe(false)
    expect(looksLikeBrowser(new Request('http://localhost/'))).toBe(false)
  })
})
