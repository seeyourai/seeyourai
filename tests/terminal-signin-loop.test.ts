// The Full terminal's "Sign in first" loop. At the computer, a localhost Owner sign-in past its first 5 minutes but
// inside the window (gate `localWindow`, scope-policy LOCAL_WINDOW_MS, window key sent) is let through by the gate as
// Owner, terminal routes included. The terminal's own check must agree, or the page says "Sign in first", /login sees
// a signed-in browser and sends it straight back, and the same refusal shows again. Real gate over a temp home, injected
// clock; no daemon, no port.

import { afterEach, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { SESSION_COOKIE } from '../src/access/cookie.ts'
import { terminalPermission } from '../src/access/terminal-access.ts'
import { createSession, hashPassword, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { createGate, type Admitted, type GateResult } from '../src/access/gate.ts'
import { WINDOW_HEADER } from '../src/access/window-key.ts'
import { refusalButton } from '../src/ui/terminal-signin.ts'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

const T0 = 1_800_000_000_000
const MIN = 60_000
const HOUR = 60 * MIN
const KEY = 'k'.repeat(43)

async function setUp(o: { age: number; scope?: string; kind?: 'device'; local?: boolean }) {
  const dir = await mkdtemp(join(tmpdir(), 'sya-term-loop-'))
  dirs.push(dir)
  await saveAuth(dir, { ...(await loadAuth(dir)), profile: 'locked', pinHash: await hashPassword('482913') })
  const meta = { method: 'passkey', ...(o.local === false ? {} : { local: true }), windowDigest: await digest(KEY), ...(o.scope ? { scope: o.scope } : {}), ...(o.kind ? { kind: o.kind } : {}) }
  const token = (await createSession(dir, 'passkey', { now: T0, ttlMs: 12 * HOUR, meta: meta as never }))!
  const now = T0 + o.age
  const gate = createGate({ authDirPath: dir, peerAccess: { trustLoopback: true } as never, loginOnly: { cidrs: [] }, tokenOf: () => token, verifyHost: async () => ({ kind: 'unknown' }), logRefusal: () => {}, log: () => {}, now: () => now })
  const ask = async (path: string, headers: Record<string, string | null> = {}) => {
    const h: Record<string, string> = { host: 'localhost:4300', origin: 'http://localhost:4300', 'user-agent': 'Mozilla/5.0', cookie: `${SESSION_COOKIE}=${token}`, [WINDOW_HEADER]: KEY }
    for (const [k, v] of Object.entries(headers)) { if (v === null) delete h[k]; else h[k] = v }
    const req = new Request(`http://localhost:4300${path}`, { headers: h })
    const g = await gate(req, new URL(req.url), '127.0.0.1')
    return { req, g }
  }
  return { dir, now, ask }
}

const admitted = (g: GateResult): g is Admitted => !('response' in g)

describe('the terminal agrees with the gate at the computer', () => {
  test('an Owner sign-in here, 1 hour old, with the window key: the gate lets it in, and so does the terminal', async () => {
    const t = await setUp({ age: HOUR })
    for (const path of ['/api/terminal-access', '/ws/terminal/helperbot']) {
      const { req, g } = await t.ask(path)
      expect(admitted(g) && g.localWindow).toBe(true)
      if (!admitted(g)) throw new Error('refused')
      const v = await terminalPermission(req, { ...g, peerIp: '127.0.0.1' }, t.dir, t.now)
      expect(`${path} ${v.ok}`).toBe(`${path} true`)
    }
  })

  test('a fresh sign-in (under 5 minutes) opens it, as before', async () => {
    const t = await setUp({ age: 2 * MIN })
    const { req, g } = await t.ask('/api/terminal-access')
    if (!admitted(g)) throw new Error('refused')
    expect((await terminalPermission(req, { ...g, peerIp: '127.0.0.1' }, t.dir, t.now)).ok).toBe(true)
  })

  test('no window key (another localhost port replaying the cookie): still no terminal', async () => {
    const t = await setUp({ age: HOUR })
    const { req, g } = await t.ask('/api/terminal-access', { [WINDOW_HEADER]: null })
    // The gate refuses it itself (confirm it is you); were it ever admitted, the terminal still says no.
    if (admitted(g)) expect((await terminalPermission(req, { ...g, peerIp: '127.0.0.1' }, t.dir, t.now)).ok).toBe(false)
    else expect(g.response.status).toBe(403)
    // A context that claims the window without the gate having said so is not enough on its own either.
    const forged = await terminalPermission(req, { access: 'full', via: 'session', signIn: true, scope: 'owner', local: true }, t.dir, t.now)
    expect(forged).toMatchObject({ ok: false, reason: 'no-session' })
  })

  test('past the window (13 hours): no terminal', async () => {
    const t = await setUp({ age: 13 * HOUR - 1 })
    const { req, g } = await t.ask('/api/terminal-access')
    if (admitted(g)) {
      expect(g.localWindow).toBeFalsy()
      expect((await terminalPermission(req, { ...g, peerIp: '127.0.0.1' }, t.dir, t.now)).ok).toBe(false)
    }
  })

  test('an approved device made here gets no window: no terminal past 5 minutes', async () => {
    const t = await setUp({ age: HOUR, kind: 'device', scope: 'full' })
    const { req, g } = await t.ask('/api/terminal-access')
    if (admitted(g)) {
      expect(g.localWindow).toBeFalsy()
      expect((await terminalPermission(req, { ...g, peerIp: '127.0.0.1' }, t.dir, t.now)).ok).toBe(false)
    }
  })
})

describe('the Sign in button really signs in', () => {
  test('it asks /login to confirm, so a browser that already has a session is not sent straight back', () => {
    const b = refusalButton('no-session', '/terminal', '?bot=helperbot')!
    const u = new URL(b.href, 'http://demo-host')
    expect(u.pathname).toBe('/login')
    expect(u.searchParams.get('confirm')).toBe('1')
    expect(u.searchParams.get('next')).toBe('/terminal?bot=helperbot&term=full')
  })
})
