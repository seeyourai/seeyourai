// Two tiers of owner action for a localhost sign-in at the computer itself. EVERYDAY ones (start and stop a clone here,
// read the settings pages) count a sign-in for 12 hours in Locked and as long as it lasts in Home; DANGEROUS ones
// (granting Owner, bypass, Terminal, loosening sign-in, adding devices, people or computers, recovery codes, adding a
// passkey) still want a sign-in under 5 minutes old. Real gate over a temp home, injected clock; no daemon, no port.

import { afterEach, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { mkdtemp } from './tmp.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accessSummary } from '../src/commands/access-routes.ts'
import { instanceRoutes } from '../src/commands/instance-routes.ts'
import { isFullSession, isOwnerSession, requireFreshProof, requireOwner, requirePower, type RouteCtx } from '../src/commands/route-kit.ts'
import { createSession, hashPassword, loadAuth, saveAuth } from '../src/lib/access/auth-store.ts'
import { createGate, type Admitted, type GateResult } from '../src/lib/access/gate.ts'
import { classifyRoute, EVERYDAY_OWNER_RULES, FRESH_PROOF_MS, isEverydayOwnerRoute, LOCAL_EVERYDAY_MS } from '../src/lib/access/scope-policy.ts'
import { hasReadToConfirm, noteRefusedRead, ownerRefusalOf, passkeyOffer, reaskLine, resetReadAsks } from '../src/ui/owner-signin.ts'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

const T0 = 1_800_000_000_000
const MIN = 60_000
const HOUR = 60 * MIN

type Setup = { profile?: 'locked' | 'home'; enforce?: boolean; age: number; scope?: string; trustLoopback?: boolean; ttlMs?: number }

async function setUp(o: Setup) {
  const dir = await mkdtemp(join(tmpdir(), 'sya-everyday-'))
  dirs.push(dir)
  await saveAuth(dir, { ...(await loadAuth(dir)), profile: o.profile ?? 'locked', ...(o.enforce ? { enforce: true } : {}), pinHash: await hashPassword('482913') })
  const meta = { method: 'PIN', local: true, ...(o.scope ? { scope: o.scope } : {}) }
  const cookie = (await createSession(dir, 'PIN', { now: T0, ttlMs: o.ttlMs ?? 30 * 24 * HOUR, meta: meta as never }))!
  const gate = createGate({ authDirPath: dir, peerAccess: { trustLoopback: o.trustLoopback ?? true } as never, loginOnly: { cidrs: [] }, tokenOf: () => cookie, verifyHost: async () => ({ kind: 'unknown' }), logRefusal: () => {}, log: () => {}, now: () => T0 + o.age })
  const local = (method: string, path: string, headers: Record<string, string> = {}) => {
    const r = new Request(`http://localhost:4300${path}`, { method, headers: { host: 'localhost:4300', origin: 'http://localhost:4300', 'user-agent': 'Mozilla/5.0', ...headers } })
    return gate(r, new URL(r.url), '127.0.0.1')
  }
  const remote = (method: string, path: string) => {
    const r = new Request(`http://demo-host:4300${path}`, { method, headers: { host: 'demo-host:4300', origin: 'http://demo-host:4300', 'user-agent': 'Mozilla/5.0' } })
    return gate(r, new URL(r.url), '100.64.0.9')
  }
  return { dir, local, remote, now: T0 + o.age }
}

const admitted = (g: GateResult): g is Admitted => !('response' in g)
const status = (g: GateResult) => ('response' in g ? g.response.status : 'admitted')
const reason = async (g: GateResult) => ('response' in g ? ((await g.response.clone().json().catch(() => ({}))) as { reason?: string }).reason : undefined)
const ctxOf = (g: GateResult): RouteCtx => { if (!admitted(g)) throw new Error('refused'); return { ...g, peerIp: '127.0.0.1' } }

const CLONE = 'i-0000abcd'
/** The everyday owner actions done all day at this computer. */
const EVERYDAY: [string, string][] = [
  ['POST', '/api/instances'], ['GET', '/api/instances'], ['POST', `/api/instances/${CLONE}/end`], ['POST', `/api/instances/${CLONE}/interrupt`],
  ['POST', `/api/instances/${CLONE}/say`], ['POST', `/api/instances/${CLONE}/restart`],
  ['GET', '/api/setup'], ['GET', '/api/access'], ['GET', '/api/install-defaults'], ['GET', '/api/daemon-service'], ['GET', '/api/channels-check'],
  ['GET', '/api/bot/helperbot/state'], ['GET', '/api/bot/helperbot/inheritance'], ['GET', '/api/bot/helperbot/permission-mode'], ['GET', '/api/people'],
  ['GET', '/api/bot-groups'], ['GET', '/api/bot/helperbot/permissions'],
]
/** What must stay behind a sign-in under 5 minutes old, everyday window or not. */
const DANGEROUS: [string, string][] = [
  ['POST', '/api/access/profile'], ['POST', '/api/access/terminal'], ['POST', '/api/access/require-signin'], ['POST', '/api/access/remote-signin'],
  ['POST', '/api/access/pin'], ['POST', '/api/access/recovery-code'], ['POST', '/api/access/logout-all'], ['POST', '/api/access/hosts'],
  ['POST', '/api/devices/approve'], ['POST', '/api/devices/grant-owner'], ['POST', '/api/devices/scope'], ['POST', '/api/people'],
  ['POST', '/auth/register/begin'], ['POST', '/api/bot/helperbot/send-command'], ['GET', '/api/terminal/sessions'], ['GET', '/ws/terminal/helperbot'],
  ['GET', `/api/instances/${CLONE}/terminal`], ['GET', '/api/bot/helperbot/history'], ['POST', '/mcp'], ['GET', '/ws/browser/helperbot'], ['POST', `/api/instances/${CLONE}/continue`], ['POST', '/api/queue/work'],
  ['POST', '/api/buzz'], ['POST', '/api/bot/helperbot/service'], ['POST', '/api/local-jobs'], ['PUT', '/api/install-defaults'],
]
/** Close to an everyday route but not one: the route itself still wants a fresh sign-in (isFullSession). */
const NEAR_MISS: [string, string][] = [
  ['POST', '/api/bot/helperbot/permissions/p-abc/answer'], ['PUT', '/api/bot-groups'], ['GET', '/api/bot/helperbot/permissions/x'],
]

describe('the route table', () => {
  test('every everyday route is named; no dangerous route is', () => {
    for (const [m, p] of EVERYDAY) expect(`${m} ${p} ${isEverydayOwnerRoute(m, p)}`).toBe(`${m} ${p} true`)
    for (const [m, p] of DANGEROUS) expect(`${m} ${p} ${isEverydayOwnerRoute(m, p)}`).toBe(`${m} ${p} false`)
    for (const [m, p] of NEAR_MISS) expect(`${m} ${p} ${isEverydayOwnerRoute(m, p)}`).toBe(`${m} ${p} false`)
  })
  test('nothing a page writes is everyday but the clone actions; nothing under /auth/, /ws/, /mcp or the terminal is', () => {
    for (const r of EVERYDAY_OWNER_RULES) {
      const src = r.match.source
      if (r.methods.some(m => m !== 'GET')) expect(src).toContain('instances')
      expect(/auth|ws|mcp|browser|config|secret|send-command/.test(src)).toBe(false)
      expect(src.includes('terminal') || src.includes('history')).toBe(false)
    }
  })
  test('the windows', () => {
    expect(FRESH_PROOF_MS).toBe(5 * MIN)
    expect(LOCAL_EVERYDAY_MS).toBe(12 * HOUR)
  })
})

describe('Locked: a localhost Owner sign-in at the computer, 6 minutes old', () => {
  const AGE = 6 * MIN
  test('the everyday routes pass the gate as the owner, and isOwnerSession says so', async () => {
    const t = await setUp({ age: AGE })
    for (const [m, p] of EVERYDAY) {
      const g = await t.local(m, p)
      expect(`${m} ${p} ${status(g)}`).toBe(`${m} ${p} admitted`)
      expect(`${m} ${p} ${admitted(g) && g.scope} ${admitted(g) && g.everyday}`).toBe(`${m} ${p} owner true`)
      expect(isOwnerSession(ctxOf(g), t.now)).toBe(true)
    }
  })
  test('the dangerous routes still ask to confirm it is you (the page opens its sheet)', async () => {
    const t = await setUp({ age: AGE })
    for (const [m, p] of DANGEROUS) {
      const g = await t.local(m, p)
      expect(`${m} ${p} ${status(g)} ${await reason(g)}`).toBe(`${m} ${p} 403 confirm-it-is-you`)
    }
  })
  test('an everyday request is never fresh proof: requireFreshProof inside it still refuses', async () => {
    const t = await setUp({ age: AGE })
    const ctx = ctxOf(await t.local('GET', '/api/access'))
    const r = requireFreshProof(ctx, t.now, 'turn bypass permissions on')!
    expect(r.status).toBe(403)
    expect(((await r.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
  })
  test('the Access page says Owner: its switches are not greyed (a tap on one asks for the 5-minute proof)', async () => {
    const t = await setUp({ age: AGE })
    const g = await t.local('GET', '/api/access')
    const a = accessSummary(await loadAuth(t.dir), ctxOf(g), {})
    expect(a.owner).toBe(true)
  })
  test('a route not on the list gets no everyday mark, so a secret read stays strict', async () => {
    const t = await setUp({ age: AGE })
    const g = await t.local('GET', '/api/bot/helperbot/config')
    expect(status(g)).toBe('admitted')
    const ctx = ctxOf(g)
    expect(ctx.everyday).toBeUndefined()
    expect(isFullSession(ctx, t.now)).toBe(false)
    expect(await reason({ response: requirePower({ ...ctx, profile: 'locked' })! })).toBe('confirm-it-is-you')
    expect(await reason({ response: requireOwner(ctx)! })).toBe('confirm-it-is-you')
  })
  test('a fresh sign-in (1 minute) is the owner everywhere, as before, with no everyday mark', async () => {
    const t = await setUp({ age: MIN })
    const g = await t.local('POST', '/api/access/terminal')
    expect(status(g)).toBe('admitted')
    expect(admitted(g) && g.everyday).toBeUndefined()
  })
})

describe('who does NOT get the everyday window', () => {
  test('past 12 hours in Locked: starting a clone asks again', async () => {
    const t = await setUp({ age: LOCAL_EVERYDAY_MS + MIN })
    expect(await reason(await t.local('POST', '/api/instances'))).toBe('confirm-it-is-you')
    const access = await t.local('GET', '/api/access')
    expect(admitted(access) && access.everyday).toBeUndefined()
  })
  test('the same cookie from another computer: chat-level', async () => {
    const t = await setUp({ age: 6 * MIN })
    expect(status(await t.remote('POST', '/api/instances'))).toBe(403)
    const g = await t.remote('GET', '/api/access')
    expect(admitted(g) && g.scope).toBe('chat')
  })
  test('forwarded by a proxy here: not the computer itself', async () => {
    const t = await setUp({ age: 6 * MIN })
    const g = await t.local('POST', '/api/instances', { 'x-forwarded-for': '100.64.0.9' })
    expect(status(g)).toBe(403)
  })
  test('this machine not trusted (SEEYOURAI_TRUST_LOOPBACK=0): no window', async () => {
    const t = await setUp({ age: 6 * MIN, trustLoopback: false })
    expect(status(await t.local('POST', '/api/instances'))).toBe(403)
  })
  test('a session below Owner is never raised by it', async () => {
    const t = await setUp({ age: 6 * MIN, scope: 'full' })
    const g = await t.local('GET', '/api/access')
    expect(admitted(g) && g.everyday).toBeUndefined()
    expect(status(await t.local('POST', '/api/instances'))).toBe(403)
  })
})

describe('Home: a browser at this computer is this machine', () => {
  test('sign-in required: everyday routes have no 12-hour limit; dangerous ones still want 5 minutes', async () => {
    const t = await setUp({ profile: 'home', enforce: true, age: 3 * 24 * HOUR })
    const g = await t.local('POST', '/api/instances')
    expect(admitted(g) && g.everyday).toBe(true)
    expect(await reason(await t.local('POST', '/api/access/profile'))).toBe('confirm-it-is-you')
  })
  test('sign-in required: a stale cookie never leaves it with less than no cookie: Terminal-level reads go as this machine', async () => {
    const t = await setUp({ profile: 'home', enforce: true, age: 6 * MIN })
    const g = await t.local('GET', '/api/terminal/sessions')
    expect(status(g)).toBe('admitted')
    expect(admitted(g) && g.via).toBe('loopback')
    expect(admitted(g) && g.scope).toBeUndefined()
    // Owner routes are never given to this machine: they still ask the owner to confirm.
    expect(classifyRoute('POST', '/api/devices/approve')).toBe('owner')
    expect(await reason(await t.local('POST', '/api/devices/approve'))).toBe('confirm-it-is-you')
  })
  test('sign-in off (the owner switched to Home): the Access page shows the owner, not greyed switches', async () => {
    const t = await setUp({ profile: 'home', age: 2 * HOUR })
    const g = await t.local('GET', '/api/access')
    expect(admitted(g) && g.via).toBe('session')
    const a = accessSummary(await loadAuth(t.dir), ctxOf(g), {})
    expect(a.owner).toBe(true)
  })
})

describe('POST /api/instances: everyday only for a clone on this computer, on the plan', () => {
  const started: unknown[] = []
  const svc = { start: async (x: { agent: string }) => { started.push(x); return { ok: true, instance: { id: CLONE, agent: x.agent } } } }
  const post = (ctx: RouteCtx, body: object) => instanceRoutes(new Request('http://x/api/instances', { method: 'POST', body: JSON.stringify(body) }), new URL('http://x/api/instances'), ctx, { instances: svc as never, log: () => {} })
  const everyday: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner', local: true, proofAt: T0, atComputer: true, everyday: true }
  test('on this computer: started', async () => {
    const r = (await post(everyday, { agent: 'helperbot', task: 'tidy the notes' }))!
    expect(r.status).toBe(201)
    expect(started.length).toBe(1)
  })
  test('on another computer, or billed to an API key: confirm it is you first', async () => {
    for (const extra of [{ on: 'demo-linux' }, { runner: 'agent-sdk' }]) {
      const r = (await post(everyday, { agent: 'helperbot', task: 'tidy the notes', ...extra }))!
      expect(r.status).toBe(403)
      expect(((await r.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
    }
    expect(started.length).toBe(1)
  })
  test('a tool, tier, repo, ref or kind override asks to confirm too; a claude tool is plain', async () => {
    const n = started.length
    for (const extra of [{ tool: 'codex' }, { tool: 'grok' }, { tier: 'big' }, { repo: 'demo/repo' }, { ref: 'main' }, { kind: 'build' }]) {
      const r = (await post(everyday, { agent: 'helperbot', task: 'tidy the notes', ...extra }))!
      expect(r.status).toBe(403)
      expect(((await r.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
    }
    expect(started.length).toBe(n)
    expect((await post(everyday, { agent: 'helperbot', task: 'tidy the notes', tool: 'claude' }))!.status).toBe(201)
  })
  test('a fresh Owner sign-in starts one on another computer, as before', async () => {
    const fresh: RouteCtx = { ...everyday, everyday: undefined, proofAt: Date.now() }
    const r = (await post(fresh, { agent: 'helperbot', task: 'tidy the notes', on: 'demo-linux' }))!
    expect(r.status).toBe(201)
  })
})

describe('the page', () => {
  const refusal = ownerRefusalOf(403, { reason: 'confirm-it-is-you', signIn: { methods: ['pin'], setUp: { pin: true, password: false, passkeys: 0 }, text: 'Use your PIN.' } }, 'see this page')!
  test('a refused read never opens the sheet; the page button does, for the last refused read', async () => {
    resetReadAsks()
    expect(hasReadToConfirm()).toBe(false)
    noteRefusedRead(403, { reason: 'confirm-it-is-you', signIn: { methods: ['pin'], setUp: { pin: true, password: false, passkeys: 0 }, text: 'Use your PIN.' } })
    expect(hasReadToConfirm()).toBe(true)
    resetReadAsks()
  })
  test('after a PIN sign-in with no passkey yet: offer one; not after a passkey, not when one exists, not where none can be made', () => {
    expect(passkeyOffer(refusal, 'pin', { passkeys: true }, true)).toBe('Add a passkey so this is one Touch ID tap next time')
    expect(passkeyOffer(refusal, 'pin', { passkeys: true }, false)).toBe('Add a passkey so this is one tap next time')
    expect(passkeyOffer(refusal, 'passkey', { passkeys: true }, true)).toBeNull()
    expect(passkeyOffer({ ...refusal, setUp: { ...refusal.setUp, passkeys: 1 } }, 'pin', { passkeys: true }, true)).toBeNull()
    expect(passkeyOffer(refusal, 'pin', { passkeys: false }, true)).toBeNull()
  })
  test('the Access page line, from the real windows', () => {
    expect(reaskLine('locked')).toContain('for 12 hours after you sign in')
    expect(reaskLine('locked')).toContain('under 5 minutes old')
    expect(reaskLine('home')).toContain('never for everyday things')
    expect(reaskLine('home')).toContain('under 5 minutes old')
  })
})
