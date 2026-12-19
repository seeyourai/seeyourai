import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, createSession, hashPassword, httpsOnlyOn, loadAuth, saveAuth, updateAuth } from '../src/lib/access/auth-store.ts'
import { settleAccessProfile } from '../src/lib/access/access-profile.ts'
import { HOST_CALL } from '../src/lib/access/host-credential.ts'
import { provisionSelfSigned } from '../src/lib/access/tls-cert.ts'
import { accessRoutes } from '../src/commands/access-routes.ts'
import { authHttpsOnly, ownerAtTerminal } from '../src/commands/auth.ts'
import { startDaemon } from '../src/commands/daemon.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'

const dirs: string[] = []
async function makeHome(prefix = 'sya-https-only-'): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(d)
  return d
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true })))
})

const FIXED_NOW = new Date('2026-12-01T12:00:00.000Z')

const fakeVoice = {
  ready: () => false,
  status: () => ({ ready: false, missing: [], engine: 'none', stt: false, tts: false }),
  transcribe: async () => '',
  speak: async () => new Uint8Array(),
  voices: () => [],
} as unknown as VoiceService

async function withDaemon(
  o: { fresh: boolean; withTls: boolean; httpsOnly?: boolean; verifyHost?: () => Promise<{ kind: 'listed'; name: string; aliases: string[]; chat: boolean }> },
  fn: (h: { port: number; tlsPort?: number; home: string; cookie: string }) => Promise<void>,
) {
  const home = await makeHome()
  await mkdir(join(home, 'bots'), { recursive: true })
  if (!o.fresh) {
    // Existing install: had bots/auth from before.
    await writeFile(join(home, 'bots', 'helperbot.env'), 'BOT_DIR=/nonexistent\n')
    await settleAccessProfile(home, 'locked')
  } else {
    await settleAccessProfile(home, 'locked')
  }
  await updateAuth(authDir(home), async s => ({
    ...s,
    profile: 'locked',
    enforce: true,
    pinHash: await hashPassword('482917'),
    ...(o.httpsOnly !== undefined ? { httpsOnly: o.httpsOnly } : {}),
  }))

  if (o.withTls) {
    await provisionSelfSigned({
      tlsDir: join(home, 'tls'),
      now: FIXED_NOW,
      lanIps: ['192.0.2.10'],
      hostname: 'demo-host',
    })
  }

  const prevTls = process.env.SEEYOURAI_TLS_PORT
  process.env.SEEYOURAI_TLS_PORT = '0'
  const origErr = console.error
  console.error = () => {}
  let s: Awaited<ReturnType<typeof startDaemon>>
  try {
    s = await startDaemon({
      port: 0,
      hostname: '127.0.0.1',
      botsDir: join(home, 'bots'),
      seeyouraiHome: home,
      hasSession: async () => false,
      version: 'test',
      tlsAutoRenew: false,
      voice: fakeVoice,
      appApiPort: null,
      peerAccess: { trustLoopback: true },
      ownerName: null,
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
      loginOnly: { cidrs: [], invalid: [] },
      freshInstallProfile: 'locked',
      verifyHost: o.verifyHost ?? (async () => ({ kind: 'unknown' })),
    })
  } finally {
    console.error = origErr
  }

  try {
    const token = await createSession(authDir(home), 'owner', { now: FIXED_NOW.getTime() })
    await fn({ port: s.port, tlsPort: s.tlsPort, home, cookie: `sya_session=${token}` })
  } finally {
    s.stop()
    if (prevTls === undefined) delete process.env.SEEYOURAI_TLS_PORT
    else process.env.SEEYOURAI_TLS_PORT = prevTls
  }
}

describe('httpsOnly defaults', () => {
  test('ON for new installs, OFF for existing installs', async () => {
    const freshHome = await makeHome('sya-fresh-')
    const freshRes = await settleAccessProfile(freshHome, 'locked')
    expect(freshRes.profile).toBe('locked')
    expect(httpsOnlyOn(await loadAuth(authDir(freshHome)))).toBe(true)

    const existingHome = await makeHome('sya-existing-')
    await mkdir(join(existingHome, 'bots'), { recursive: true })
    await writeFile(join(existingHome, 'bots', 'helperbot.env'), 'BOT_DIR=/nonexistent\n')
    const existingRes = await settleAccessProfile(existingHome, 'locked')
    expect(existingRes.profile).toBe('home')
    expect(httpsOnlyOn(await loadAuth(authDir(existingHome)))).toBe(false)

    // Pre-existing auth.json without httpsOnly field loads as false
    const legacyHome = await makeHome('sya-legacy-')
    await saveAuth(authDir(legacyHome), { ...(await loadAuth(authDir(legacyHome))), profile: 'locked', enforce: true })
    expect(httpsOnlyOn(await loadAuth(authDir(legacyHome)))).toBe(false)
  })
})

needs('listen').describe('httpsOnly enforcement on plain HTTP vs HTTPS', () => {
  test('loopback allowed; remote page GET -> 308 redirect; remote API/POST/WS -> 403; /healthz allowed; HTTPS unchanged + Secure cookie', async () => {
    await withDaemon({
      fresh: true,
      withTls: true,
      verifyHost: async () => ({ kind: 'listed', name: 'demo-mac', aliases: ['demo-mac'], chat: false }),
    }, async h => {
      expect(h.tlsPort).toBeDefined()
      const tlsPort = h.tlsPort!

      // 1. Direct loopback on HTTP -> allowed
      const localApi = await fetch(`http://127.0.0.1:${h.port}/api/fleet`)
      expect(localApi.status).toBe(200)
      const localPage = await fetch(`http://127.0.0.1:${h.port}/login`, { redirect: 'manual' })
      expect(localPage.status).toBe(200)

      // 2. /healthz on HTTP from non-direct-local -> 200 (version only, no proof/tls)
      const healthz = await fetch(`http://127.0.0.1:${h.port}/healthz`, {
        redirect: 'manual',
        headers: { host: `demo-host.local:${h.port}`, 'x-forwarded-for': '100.64.0.5' },
      })
      expect(healthz.status).toBe(200)
      const healthBody = (await healthz.json()) as Record<string, unknown>
      expect(healthBody.version).toBe('test')
      expect(healthBody.proof).toBeUndefined()
      expect(healthBody.tls).toBeUndefined()

      // 3. Remote page GET (non-direct-local via x-forwarded-for + Host) -> 308 redirect to https://<host>:<tlsPort>
      const remotePage = await fetch(`http://127.0.0.1:${h.port}/access?tab=devices`, {
        redirect: 'manual',
        headers: {
          host: `demo-host.local:${h.port}`,
          'x-forwarded-for': '192.0.2.44',
        },
      })
      expect(remotePage.status).toBe(308)
      expect(remotePage.headers.get('location')).toBe(`https://demo-host.local:${tlsPort}/access?tab=devices`)

      // 4. Remote API GET -> 403 { reason: 'https-only' } naming the https address
      const remoteApi = await fetch(`http://127.0.0.1:${h.port}/api/bots`, {
        headers: {
          host: `192.0.2.10:${h.port}`,
          'x-forwarded-for': '192.0.2.44',
          cookie: h.cookie,
        },
      })
      expect(remoteApi.status).toBe(403)
      const apiErr = (await remoteApi.json()) as { reason?: string; error?: string; httpsUrl?: string }
      expect(apiErr.reason).toBe('https-only')
      expect(apiErr.error).toContain(`https://192.0.2.10:${tlsPort}`)

      // 5. Remote POST -> 403 { reason: 'https-only' }
      const remotePost = await fetch(`http://127.0.0.1:${h.port}/auth/pin`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: `192.0.2.10:${h.port}`,
          'x-forwarded-for': '192.0.2.44',
        },
        body: JSON.stringify({ pin: '482917' }),
      })
      expect(remotePost.status).toBe(403)
      expect(((await remotePost.json()) as { reason?: string }).reason).toBe('https-only')

      // 6. Remote WebSocket upgrade -> 403 { reason: 'https-only' }
      const remoteWs = await fetch(`http://127.0.0.1:${h.port}/ws/chat/helperbot/main`, {
        headers: {
          host: `192.0.2.10:${h.port}`,
          'x-forwarded-for': '192.0.2.44',
          upgrade: 'websocket',
          connection: 'Upgrade',
          cookie: h.cookie,
        },
      })
      expect(remoteWs.status).toBe(403)
      expect(((await remoteWs.json()) as { reason?: string }).reason).toBe('https-only')

      // 7. Host-to-host calls over HTTP 4300 still work
      const hostIdentity = await fetch(`http://127.0.0.1:${h.port}/api/identity`, {
        headers: {
          host: `127.0.0.1:${h.port}`,
          'x-forwarded-for': '100.64.0.9',
          ...HOST_CALL,
        },
      })
      expect(hostIdentity.status).toBe(200)

      const hostMail = await fetch(`http://127.0.0.1:${h.port}/api/mail`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: `127.0.0.1:${h.port}`,
          'x-forwarded-for': '100.64.0.9',
          ...HOST_CALL,
        },
        body: JSON.stringify({ to: 'helperbot', from: 'notesbot@demo-mac', subject: 'hi', body: 'hello' }),
      })
      expect(hostMail.status).not.toBe(403)

      // 8. HTTPS listener works normally and sets Secure on session cookie
      const httpsAccess = await fetch(`https://127.0.0.1:${tlsPort}/api/access`, {
        headers: { cookie: h.cookie },
        tls: { rejectUnauthorized: false },
      })
      expect(httpsAccess.status).toBe(200)
      const accessData = (await httpsAccess.json()) as { httpsOnly: boolean; tlsServing: boolean }
      expect(accessData.httpsOnly).toBe(true)
      expect(accessData.tlsServing).toBe(true)

      const httpsPin = await fetch(`https://127.0.0.1:${tlsPort}/auth/pin`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: `127.0.0.1:${tlsPort}` },
        body: JSON.stringify({ pin: '482917' }),
        tls: { rejectUnauthorized: false },
      })
      expect(httpsPin.status).toBe(200)
      const setCookie = httpsPin.headers.get('set-cookie') ?? ''
      expect(setCookie).toContain('sya_session=')
      expect(setCookie).toContain('; Secure')
    })
  }, 30_000)

  test('when TLS is NOT serving and httpsOnly is on, remote page GET gets 403 (not broken 308)', async () => {
    await withDaemon({ fresh: true, withTls: false }, async h => {
      expect(h.tlsPort).toBeUndefined()
      const r = await fetch(`http://127.0.0.1:${h.port}/`, {
        redirect: 'manual',
        headers: { host: `192.0.2.10:${h.port}`, 'x-forwarded-for': '192.0.2.44' },
      })
      expect(r.status).toBe(403)
      const body = (await r.json()) as { reason?: string; error?: string }
      expect(body.reason).toBe('https-only')
      expect(body.error).toContain('seeyourai tls setup')
    })
  }, 30_000)
})

describe('owner-only toggle: API and CLI', () => {
  test('POST /api/access/https-only refuses loopback programs, limited scopes, sign-in-off sessions, and no-TLS', async () => {
    const home = await makeHome()
    await updateAuth(authDir(home), async s => ({
      ...s,
      profile: 'locked',
      enforce: true,
      pinHash: await hashPassword('482917'),
      httpsOnly: false,
    }))

    const call = (ctx: RouteCtx, body: unknown, tlsServing = true) =>
      accessRoutes(
        new Request('http://127.0.0.1:4300/api/access/https-only', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
        new URL('http://127.0.0.1:4300/api/access/https-only'),
        ctx,
        { seeyouraiHome: home, tlsServing: () => tlsServing, log: () => {} },
      )

    // 1. Loopback program -> 403
    expect((await call({ access: 'full', via: 'loopback', signIn: true }, { on: true }))!.status).toBe(403)

    // 2. Limited scopes -> 403
    expect((await call({ access: 'full', via: 'session', signIn: true, scope: 'no-terminal' }, { on: true }))!.status).toBe(403)
    expect((await call({ access: 'full', via: 'session', signIn: true, scope: 'chat' }, { on: true }))!.status).toBe(403)

    // 3. Sign-in-off session -> 403
    expect((await call({ access: 'full', via: 'session', signIn: false, scope: 'owner' }, { on: true }))!.status).toBe(403)

    // 4. Owner session without TLS serving -> 409 no-tls
    const noTls = await call({ access: 'full', via: 'session', signIn: true, scope: 'owner' }, { on: true }, false)
    expect(noTls!.status).toBe(409)
    expect(((await noTls!.json()) as { reason?: string }).reason).toBe('no-tls')

    // 5. Owner session with TLS serving -> 200, toggles on and off
    const onRes = await call({ access: 'full', via: 'session', signIn: true, scope: 'owner' }, { on: true }, true)
    expect(onRes!.status).toBe(200)
    expect(((await onRes!.json()) as { httpsOnly: boolean }).httpsOnly).toBe(true)
    expect(httpsOnlyOn(await loadAuth(authDir(home)))).toBe(true)

    const offRes = await call({ access: 'full', via: 'session', signIn: true, scope: 'owner' }, { on: false }, true)
    expect(offRes!.status).toBe(200)
    expect(((await offRes!.json()) as { httpsOnly: boolean }).httpsOnly).toBe(false)
    expect(httpsOnlyOn(await loadAuth(authDir(home)))).toBe(false)
  })

  test('CLI authHttpsOnly + ownerAtTerminal checks', async () => {
    const home = await makeHome()
    await updateAuth(authDir(home), async s => ({
      ...s,
      profile: 'locked',
      enforce: true,
      pinHash: await hashPassword('482917'),
      httpsOnly: false,
    }))

    // Non-TTY refused by ownerAtTerminal
    const nonTty = await ownerAtTerminal({ seeyouraiHome: home }, { isTTY: false, env: {}, ask: async () => '' })
    expect(nonTty).toContain('Refusing:')

    // Cannot turn on without TLS serving
    const noTls = await authHttpsOnly(true, { seeyouraiHome: home, tlsServing: () => false })
    expect(noTls.ok).toBe(false)
    expect(noTls.text).toContain('no TLS listener is serving')
    expect(httpsOnlyOn(await loadAuth(authDir(home)))).toBe(false)

    // Can turn on when TLS serving
    const on = await authHttpsOnly(true, { seeyouraiHome: home, tlsServing: () => true })
    expect(on.ok).toBe(true)
    expect(httpsOnlyOn(await loadAuth(authDir(home)))).toBe(true)

    // Status line
    const status = await authHttpsOnly(null, { seeyouraiHome: home })
    expect(status.ok).toBe(true)
    expect(status.text).toContain('on')

    // Can turn off
    const off = await authHttpsOnly(false, { seeyouraiHome: home })
    expect(off.ok).toBe(true)
    expect(httpsOnlyOn(await loadAuth(authDir(home)))).toBe(false)
  })
})
