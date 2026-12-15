// A stale localhost session is no dead end (its refusal asks to confirm, so the page opens the sign-in
// sheet), and an open terminal is not cut when it turns 5 minutes old. Injected clock; temp homes.

import { afterEach, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { mkdtemp } from './tmp.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SESSION_COOKIE } from '../src/commands/auth-routes.ts'
import { terminalPermission } from '../src/commands/terminal-access.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { ownerRefusalOf } from '../src/ui/owner-signin.ts'
import { createSession, hashPassword, loadAuth, saveAuth, updateAuth } from '../src/lib/access/auth-store.ts'
import { createGate } from '../src/lib/access/gate.ts'
import { FRESH_PROOF_MS } from '../src/lib/access/scope-policy.ts'

const dirs: string[] = []
const home = async () => { const d = await mkdtemp(join(tmpdir(), 'sya-localux-')); dirs.push(d); return d }
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

const T0 = 1_800_000_000_000

async function setUp(now: number) {
  const dir = await home()
  await saveAuth(dir, { ...(await loadAuth(dir)), enforce: true, pinHash: await hashPassword('482913') })
  const cookie = (await createSession(dir, 'PIN', { now, ttlMs: 12 * 3600_000, meta: { method: 'PIN', local: true } }))!
  let clock = now
  const gate = createGate({ authDirPath: dir, peerAccess: { trustLoopback: false } as never, loginOnly: { cidrs: [] }, tokenOf: () => cookie, verifyHost: async () => ({ kind: 'unknown' }), logRefusal: () => {}, log: () => {}, now: () => clock })
  const at = (method: string, path: string, o?: { held?: boolean }) => { const r = new Request(`http://localhost:4300${path}`, { method, headers: { host: 'localhost:4300' } }); return gate(r, new URL(r.url), '127.0.0.1', o) }
  return { dir, cookie, at, tick: (ms: number) => { clock = now + ms } }
}

describe('a stale localhost session asks to confirm, with how to sign in', () => {
  test('Full and Owner routes answer confirm-it-is-you with the sign-in info; the page can open its sheet', async () => {
    const t = await setUp(T0)
    t.tick(FRESH_PROOF_MS + 1000)
    for (const [m, p] of [['POST', '/api/bot/helperbot/send-command'], ['POST', '/api/schedules/change'], ['POST', '/api/devices/approve'], ['POST', '/mcp']] as const) {
      const g = await t.at(m, p)
      expect('response' in g).toBe(true)
      const res = (g as { response: Response }).response
      expect(res.status).toBe(403)
      const body = await res.json() as { reason: string; signIn: { methods: string[] } }
      expect(body.reason).toBe('confirm-it-is-you')
      expect(body.signIn.methods).toContain('pin')
      // The page turns this into its sign-in sheet.
      expect(ownerRefusalOf(403, body, 'do this')).not.toBeNull()
    }
  })

  test('a fresh one is admitted, and chat-level routes still work when stale', async () => {
    const t = await setUp(T0)
    t.tick(60_000)
    expect('response' in (await t.at('POST', '/api/bot/helperbot/send-command'))).toBe(false)
    t.tick(FRESH_PROOF_MS + 1000)
    expect('response' in (await t.at('GET', '/healthz'))).toBe(false)
  })
})

describe('an open terminal is not cut at 5 minutes', () => {
  const ctx: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner' }

  test('freshness counts when it opens, not when the sweep asks again', async () => {
    const t = await setUp(T0)
    const req = () => new Request('http://localhost:4300/x', { headers: { cookie: `${SESSION_COOKIE}=${t.cookie}` } })
    const late = T0 + FRESH_PROOF_MS + 1000
    expect((await terminalPermission(req(), ctx, t.dir, T0 + 60_000)).ok).toBe(true)
    expect((await terminalPermission(req(), ctx, t.dir, late)).ok).toBe(false) // opening late: refused
    expect((await terminalPermission(req(), ctx, t.dir, late, { held: true })).ok).toBe(true) // already open: kept
    // The gate's question for an open socket likewise.
    t.tick(FRESH_PROOF_MS + 1000)
    expect('response' in (await t.at('GET', '/ws/terminal/helperbot', { held: true }))).toBe(false)
    expect('response' in (await t.at('GET', '/ws/terminal/helperbot'))).toBe(true)
  })

  test('sign-out, revocation and expiry still close it', async () => {
    const t = await setUp(T0)
    const req = new Request('http://localhost:4300/x', { headers: { cookie: `${SESSION_COOKIE}=${t.cookie}` } })
    t.tick(FRESH_PROOF_MS + 1000)
    // Expired (12 hours on).
    expect((await terminalPermission(req, ctx, t.dir, T0 + 13 * 3600_000, { held: true })).ok).toBe(false)
    // Signed out everywhere.
    await updateAuth(t.dir, s => ({ ...s, sessions: {} }))
    expect((await terminalPermission(req, ctx, t.dir, T0 + 60_000, { held: true })).ok).toBe(false)
    expect('response' in (await t.at('GET', '/ws/terminal/helperbot', { held: true }))).toBe(true)
  })
})
