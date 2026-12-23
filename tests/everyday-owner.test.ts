// The window at the computer: a localhost Owner sign-in used from the computer itself counts as freshly proven for 12
// hours in Locked (as long as it lasts in Home), for EVERY route. Only the always-ask list (scope-policy
// FRESH_PROOF_ALWAYS_RULES: sign-in changes, new devices, sign out everywhere, bypass) still wants a sign-in under 5
// minutes old. From another computer nothing changes. Real gate over a temp home, injected clock; no daemon, no port.

import { afterEach, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { mkdtemp } from './tmp.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accessSummary } from '../src/access/access-routes.ts'
import { isFullSession, isOwnerSession, requireFreshProof, requireOwner, requirePower, type RouteCtx } from '../src/access/require.ts'
import { createSession, hashPassword, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { createGate, type Admitted, type GateResult } from '../src/access/gate.ts'
import { loginPage } from '../src/access/login-page.ts'
import { instanceRoutes } from '../src/instances/instance-routes.ts'
import { localLinkPage } from '../src/commands/local-link-page.ts'
import { WINDOW_STORAGE, windowKeyOf, WINDOW_HEADER } from '../src/access/window-key.ts'
import { classifyRoute, FRESH_PROOF_ALWAYS_RULES, FRESH_PROOF_MS, isFreshAlwaysRoute, LOCAL_WINDOW_MS } from '../src/access/scope-policy.ts'
import { hasReadToConfirm, noteRefusedRead, ownerRefusalOf, passkeyOffer, reaskLine, resetReadAsks } from '../src/ui/owner-signin.ts'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

const T0 = 1_800_000_000_000
const MIN = 60_000
const HOUR = 60 * MIN

/** The window key this test dashboard holds: the session stores only its digest. */
const KEY = 'k'.repeat(43)
type Setup = { profile?: 'locked' | 'home'; enforce?: boolean; age: number; scope?: string; trustLoopback?: boolean; ttlMs?: number; kind?: 'device'; proofAt?: number; noWindowKey?: boolean }

async function setUp(o: Setup) {
  const dir = await mkdtemp(join(tmpdir(), 'sya-everyday-'))
  dirs.push(dir)
  await saveAuth(dir, { ...(await loadAuth(dir)), profile: o.profile ?? 'locked', ...(o.enforce ? { enforce: true } : {}), pinHash: await hashPassword('482913') })
  const meta = { method: 'PIN', local: true, ...(o.scope ? { scope: o.scope } : {}), ...(o.kind ? { kind: o.kind } : {}), ...(o.proofAt !== undefined ? { proofAt: o.proofAt } : {}), ...(o.noWindowKey ? {} : { windowDigest: await digest(KEY) }) }
  const cookie = (await createSession(dir, 'PIN', { now: T0, ttlMs: o.ttlMs ?? 30 * 24 * HOUR, meta: meta as never }))!
  // A second session, made at the same computer with its own key: what "a cookie from another session" is checked against.
  const other = (await createSession(dir, 'PIN', { now: T0, ttlMs: o.ttlMs ?? 30 * 24 * HOUR, meta: { method: 'PIN', local: true, windowDigest: await digest('o'.repeat(43)) } as never }))!
  let who = cookie
  const gate = createGate({ authDirPath: dir, peerAccess: { trustLoopback: o.trustLoopback ?? true } as never, loginOnly: { cidrs: [] }, tokenOf: () => who, verifyHost: async () => ({ kind: 'unknown' }), logRefusal: () => {}, log: () => {}, now: () => T0 + o.age })
  /** At the computer, as the dashboard does: with the window key. A header set to null is left out; another value replaces it. */
  const local = (method: string, path: string, headers: Record<string, string | null> = {}) => {
    const h: Record<string, string> = { host: 'localhost:4300', origin: 'http://localhost:4300', 'user-agent': 'Mozilla/5.0', [WINDOW_HEADER]: KEY }
    for (const [k, v] of Object.entries(headers)) { if (v === null) delete h[k]; else h[k] = v }
    const r = new Request(`http://localhost:4300${path}`, { method, headers: h })
    return gate(r, new URL(r.url), '127.0.0.1')
  }
  const remote = (method: string, path: string) => {
    const r = new Request(`http://demo-host:4300${path}`, { method, headers: { host: 'demo-host:4300', origin: 'http://demo-host:4300', 'user-agent': 'Mozilla/5.0' } })
    return gate(r, new URL(r.url), '100.64.0.9')
  }
  return { dir, local, remote, now: T0 + o.age, asOtherSession: () => { who = other }, asFirstSession: () => { who = cookie } }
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
/** Everything else an Owner does at the computer: the window covers it too (the terminal, clones with a tier, settings, power routes). */
const EVERY_OTHER: [string, string][] = [
  ['POST', `/api/instances/${CLONE}/continue`], ['GET', `/api/instances/${CLONE}/terminal`], ['GET', '/api/terminal/sessions'], ['GET', '/ws/terminal/helperbot'],
  ['POST', '/api/bot/helperbot/send-command'], ['GET', '/api/bot/helperbot/history'], ['GET', '/api/bot/helperbot/config'], ['POST', '/mcp'], ['POST', '/api/queue/work'],
  ['POST', '/api/buzz'], ['POST', '/api/bot/helperbot/service'], ['POST', '/api/local-jobs'], ['PUT', '/api/install-defaults'],
  ['GET', '/api/access/hosts/candidates'], ['POST', '/api/people/p-00000001/remove']
]
/** One real route for each always-ask rule: still behind a sign-in under 5 minutes old, window or not. */
const ALWAYS_ASK: [string, string][] = [
  ['POST', '/api/access/pin'], ['POST', '/api/access/recovery-code'],
  ['POST', '/auth/register/begin'], ['POST', '/auth/register/finish'], ['POST', '/api/devices/key/enroll/begin'], ['POST', '/api/devices/key/remove'], ['POST', '/api/devices/remove-local-passkey'],
  ['POST', '/auth/local/passkey/begin'], ['POST', '/auth/local/passkey/finish'],
  ['POST', '/api/access/profile'], ['POST', '/api/access/require-signin'], ['POST', '/api/access/remote-signin'],
  ['POST', '/api/devices/approve'], ['POST', '/api/devices/grant-owner'],
  ['POST', '/api/access/logout-all'], ['POST', '/api/devices/revoke-owners'],
  ['POST', '/api/access/hosts'], ['DELETE', '/api/access/hosts/demo-linux'], ['POST', '/api/people'], ['POST', '/api/people/p-00000001'],
  ['POST', '/api/devices/scope'], ['POST', '/api/devices/capability'], ['POST', '/api/workers/invite'], ['POST', '/api/workers/demo-linux/terminal'], ['POST', '/api/access/terminal'], ['POST', '/api/access/https-only'],
  ['POST', '/api/devices/short-signin/add'], ['POST', '/api/devices/short-signin/remove'], ['POST', '/api/devices/short-signin/init'],
]

describe('the route table', () => {
  test('every always-ask route is on the list; nothing else is', () => {
    for (const [m, p] of ALWAYS_ASK) expect(`${m} ${p} ${isFreshAlwaysRoute(m, p)}`).toBe(`${m} ${p} true`)
    for (const [m, p] of [...EVERYDAY, ...EVERY_OTHER]) expect(`${m} ${p} ${isFreshAlwaysRoute(m, p)}`).toBe(`${m} ${p} false`)
  })
  test('each rule has a label; the list is short and only the bypass rule is asked by the route itself', () => {
    expect(FRESH_PROOF_ALWAYS_RULES.length).toBeLessThanOrEqual(12)
    for (const r of FRESH_PROOF_ALWAYS_RULES) expect(r.label.length).toBeGreaterThan(5)
    expect(FRESH_PROOF_ALWAYS_RULES.filter(r => !r.routes).map(r => r.id)).toEqual(['bypass'])
  })
  test('proving with an enrolled fingerprint key is how the owner confirms: it is not on the list', () => {
    expect(isFreshAlwaysRoute('POST', '/api/devices/key/proof/begin')).toBe(false)
    expect(isFreshAlwaysRoute('POST', '/api/devices/key/proof/finish')).toBe(false)
    expect(isFreshAlwaysRoute('POST', '/api/devices/key/enroll/begin')).toBe(true)
  })
  test('the windows', () => {
    expect(FRESH_PROOF_MS).toBe(5 * MIN)
    expect(LOCAL_WINDOW_MS).toBe(12 * HOUR)
  })
})

describe('Locked: a localhost Owner sign-in at the computer, 1 hour old', () => {
  const AGE = HOUR
  test('every route passes the gate as the owner with the window on, and isOwnerSession says so', async () => {
    const t = await setUp({ age: AGE })
    for (const [m, p] of [...EVERYDAY, ...EVERY_OTHER]) {
      const g = await t.local(m, p)
      expect(`${m} ${p} ${status(g)}`).toBe(`${m} ${p} admitted`)
      expect(`${m} ${p} ${admitted(g) && g.scope} ${admitted(g) && g.localWindow}`).toBe(`${m} ${p} owner true`)
      expect(isOwnerSession(ctxOf(g), t.now)).toBe(true)
      expect(isFullSession(ctxOf(g), t.now)).toBe(true)
    }
  })
  test('a clone terminal, a continue, and the power routes need no confirm', async () => {
    const t = await setUp({ age: AGE })
    const term = ctxOf(await t.local('GET', `/api/instances/${CLONE}/terminal`))
    expect(requirePower({ ...term, profile: 'locked' })).toBeNull()
    expect(requireOwner(term)).toBeNull()
    expect(requireFreshProof(term, t.now, 'continue a clone')).toBeNull()
  })
  test('the always-ask routes still ask to confirm it is you (the page opens its sheet)', async () => {
    const t = await setUp({ age: AGE })
    for (const [m, p] of ALWAYS_ASK) {
      const g = await t.local(m, p)
      // A route open to a lower level (a key's own session may remove it) is let in, but with no window: the route asks for itself.
      if (admitted(g)) { expect(`${m} ${p} ${g.localWindow}`).toBe(`${m} ${p} undefined`); expect(requireOwner(ctxOf(g))).not.toBeNull(); continue }
      expect(`${m} ${p} ${status(g)} ${await reason(g)}`).toBe(`${m} ${p} 403 confirm-it-is-you`)
    }
  })
  test('bypass asks for itself: the window is no fresh proof for it, but is for any other check', async () => {
    const t = await setUp({ age: AGE })
    const ctx = ctxOf(await t.local('GET', '/api/access'))
    const r = requireFreshProof(ctx, t.now, 'turn bypass permissions on', 'bypass')!
    expect(r.status).toBe(403)
    expect(((await r.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
    expect(requireFreshProof(ctx, t.now, 'turn Terminal on')).toBeNull()
  })
  test('the Access page says Owner: its switches are not greyed', async () => {
    const t = await setUp({ age: AGE })
    const g = await t.local('GET', '/api/access')
    const a = accessSummary(await loadAuth(t.dir), ctxOf(g), {})
    expect(a.owner).toBe(true)
  })
  test('a fresh sign-in (1 minute) is the owner everywhere, as before, with no window mark', async () => {
    const t = await setUp({ age: MIN })
    const g = await t.local('POST', '/api/access/terminal')
    expect(status(g)).toBe('admitted')
    expect(admitted(g) && g.localWindow).toBeUndefined()
  })
  test('13 hours old: every route asks to confirm it is you', async () => {
    const t = await setUp({ age: 13 * HOUR })
    for (const [m, p] of [...EVERYDAY, ...EVERY_OTHER]) {
      const g = await t.local(m, p)
      if (admitted(g)) { expect(g.localWindow).toBeUndefined(); expect(g.scope).not.toBe('owner'); continue }
      expect(`${m} ${p} ${await reason(g)}`).toBe(`${m} ${p} confirm-it-is-you`)
    }
    expect(await reason(await t.local('GET', `/api/instances/${CLONE}/terminal`))).toBe('confirm-it-is-you')
    expect(await reason(await t.local('POST', `/api/instances/${CLONE}/continue`))).toBe('confirm-it-is-you')
  })
})

describe('who does NOT get the window', () => {
  test('past 12 hours in Locked: starting a clone asks again', async () => {
    const t = await setUp({ age: LOCAL_WINDOW_MS + MIN })
    expect(await reason(await t.local('POST', '/api/instances'))).toBe('confirm-it-is-you')
    const access = await t.local('GET', '/api/access')
    expect(admitted(access) && access.localWindow).toBeUndefined()
  })
  test('the same cookie from another computer: chat-level', async () => {
    const t = await setUp({ age: 6 * MIN })
    expect(status(await t.remote('POST', '/api/instances'))).toBe(403)
    const g = await t.remote('GET', '/api/access')
    expect(admitted(g) && g.scope).toBe('chat')
  })
  test('another computer, 1 hour old: no window anywhere, so a route that needs fresh proof is refused', async () => {
    const t = await setUp({ age: HOUR })
    for (const [m, p] of [...EVERYDAY, ...EVERY_OTHER, ...ALWAYS_ASK]) {
      const g = await t.remote(m, p)
      expect(admitted(g) && g.localWindow).toBeFalsy()
    }
    const g = await t.remote('GET', '/api/access')
    expect(admitted(g) && g.scope).toBe('chat')
    expect(requireFreshProof(ctxOf(g), t.now, 'turn Terminal on')!.status).toBe(403)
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
    expect(admitted(g) && g.localWindow).toBeUndefined()
    expect(status(await t.local('POST', '/api/instances'))).toBe(403)
  })
})

describe('Home: a browser at this computer is this machine', () => {
  test('sign-in required: no 12-hour limit; the always-ask routes still want 5 minutes', async () => {
    const t = await setUp({ profile: 'home', enforce: true, age: 3 * 24 * HOUR })
    const g = await t.local('POST', '/api/instances')
    expect(admitted(g) && g.localWindow).toBe(true)
    expect(await reason(await t.local('POST', '/api/access/profile'))).toBe('confirm-it-is-you')
  })
  test('sign-in required: a 6-minute-old cookie is the owner for Terminal-level reads too; the owner-only trust routes still ask', async () => {
    const t = await setUp({ profile: 'home', enforce: true, age: 6 * MIN })
    const g = await t.local('GET', '/api/terminal/sessions')
    expect(status(g)).toBe('admitted')
    expect(admitted(g) && g.localWindow).toBe(true)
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

describe('POST /api/instances inside the window: no confirm for any start', () => {
  const started: unknown[] = []
  // toolFor: a tier named 'big' routes to Claude Code, 'local' to codex; an agent that declares codex is 'codexbot'.
  const svc = {
    start: async (x: { agent: string }) => { started.push(x); return { ok: true, instance: { id: CLONE, agent: x.agent } } },
    toolFor: async (x: { agent: string; tier?: string }) => (x.tier ? (x.tier === 'big' ? 'claude' : 'codex') : x.agent === 'codexbot' ? 'codex' : 'claude'),
  }
  const post = (ctx: RouteCtx, body: object) => instanceRoutes(new Request('http://x/api/instances', { method: 'POST', body: JSON.stringify(body) }), new URL('http://x/api/instances'), ctx, { instances: svc as never, log: () => {} })
  const inWindow: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner', local: true, proofAt: T0, atComputer: true, localWindow: true }
  test('on this computer, on another, with a tier, a repo, a ref, a kind or tool claude: started', async () => {
    let n = 0
    for (const extra of [{}, { on: 'demo-linux' }, { tool: 'claude' }, { runner: 'claude-code' }, { tier: 'big' }, { repo: 'demo/repo' }, { ref: 'main' }, { kind: 'build' }]) {
      const r = (await post(inWindow, { agent: 'helperbot', task: 'tidy the notes', ...extra }))!
      expect(r.status).toBe(201)
      n++
    }
    expect(started.length).toBe(n)
  })
  test('a codex or grok tool, or a runner that is not claude-code, runs with no sandbox or approvals: refused in the window past 5 minutes', async () => {
    const before = started.length
    for (const extra of [{ tool: 'codex' }, { tool: 'grok' }, { runner: 'agent-sdk' }]) {
      const r = (await post({ ...inWindow, proofAt: T0 }, { agent: 'helperbot', task: 'tidy the notes', ...extra }))!
      expect(r.status).toBe(403)
      expect(((await r.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
    }
    expect(started.length).toBe(before)
  })
  test('a tier that routes to codex, or an agent that runs on codex, is refused past 5 minutes; a tier that routes to claude is let through', async () => {
    const before = started.length
    for (const body of [{ agent: 'helperbot', task: 't', tier: 'local' }, { agent: 'codexbot', task: 't' }]) {
      const r = (await post({ ...inWindow, proofAt: T0 }, body))!
      expect(r.status).toBe(403)
      expect(((await r.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
    }
    expect(started.length).toBe(before)
    expect((await post(inWindow, { agent: 'helperbot', task: 't', tier: 'big' }))!.status).toBe(201)
  })
  test('a tier that cannot be resolved asks', async () => {
    const r = (await instanceRoutes(new Request('http://x/api/instances', { method: 'POST', body: JSON.stringify({ agent: 'helperbot', task: 't', tier: 'big' }) }), new URL('http://x/api/instances'), { ...inWindow, proofAt: T0 }, { instances: { start: svc.start, toolFor: async () => null } as never, log: () => {} }))!
    expect(r.status).toBe(403)
  })
  test('a codex start with a sign-in under 5 minutes old is let through', async () => {
    const r = (await instanceRoutes(new Request('http://x/api/instances', { method: 'POST', body: JSON.stringify({ agent: 'helperbot', task: 'tidy the notes', tool: 'codex' }) }), new URL('http://x/api/instances'), { ...inWindow, localWindow: undefined, proofAt: Date.now() - MIN }, { instances: svc as never, log: () => {} }))!
    expect(r.status).toBe(201)
  })
  test('without the window and without a fresh proof: refused as before', async () => {
    const old: RouteCtx = { ...inWindow, localWindow: undefined }
    const r = await post(old, { agent: 'helperbot', task: 'tidy the notes', on: 'demo-linux' })
    expect(r === null || r.status === 403).toBe(true)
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
    expect(reaskLine('home')).toContain('nothing else while you stay signed in')
    expect(reaskLine('home')).toContain('under 5 minutes old')
  })
})

describe('the window key: the cookie alone is not enough', () => {
  const OK = (g: GateResult) => { expect(admitted(g)).toBe(true); expect(admitted(g) && g.localWindow).toBe(true); expect(admitted(g) && g.scope).toBe('owner') }
  const NO = (g: GateResult) => { expect(admitted(g) && g.localWindow).toBeFalsy(); expect(admitted(g) ? g.scope : 'refused').not.toBe('owner') }

  test('with the right header: Owner, no prompt, terminal included', async () => {
    const t = await setUp({ age: HOUR })
    for (const [m, p] of [['GET', '/api/terminal/sessions'], ['POST', '/api/bot/helperbot/send-command'], ['GET', '/ws/terminal/helperbot'], ['GET', '/api/access']] as const) OK(await t.local(m, p))
    expect(requireFreshProof(ctxOf(await t.local('GET', '/api/access')), t.now, 'do this')).toBeNull()
  })
  test('the same cookie with no header, or a wrong one: no window, the no-terminal level as before', async () => {
    const t = await setUp({ age: HOUR })
    for (const h of [null, 'w'.repeat(43), 'short', '']) {
      const g = await t.local('GET', '/api/terminal/sessions', { [WINDOW_HEADER]: h })
      expect(`${h} ${status(g)}`).toBe(`${h} 403`)
      expect(await reason(g)).toBe('confirm-it-is-you')
      const a = await t.local('GET', '/api/access', { [WINDOW_HEADER]: h })
      NO(a)
      expect(admitted(a) && a.scope).toBe('no-terminal')
    }
  })
  test('a header made for another session does not work with this cookie', async () => {
    const t = await setUp({ age: HOUR })
    t.asOtherSession()
    NO(await t.local('GET', '/api/access'))
    t.asFirstSession()
    OK(await t.local('GET', '/api/access'))
  })
  test('a cookie made before the window key existed gets no window', async () => {
    const t = await setUp({ age: HOUR, noWindowKey: true })
    NO(await t.local('GET', '/api/access'))
  })
  test('the socket: the key rides in Sec-WebSocket-Protocol', async () => {
    const t = await setUp({ age: HOUR })
    const proto = (v: string) => t.local('GET', '/ws/terminal/helperbot', { [WINDOW_HEADER]: null, 'sec-websocket-protocol': v })
    OK(await proto(`sya-terminal, sya-window.${KEY}`))
    NO(await proto(`sya-terminal, sya-window.${'w'.repeat(43)}`))
    NO(await proto('sya-terminal'))
  })
  test('the agent browser live view socket reads the key the same way', async () => {
    const t = await setUp({ age: HOUR })
    const proto = (v: string) => t.local('GET', '/ws/browser/helperbot', { [WINDOW_HEADER]: null, 'sec-websocket-protocol': v })
    OK(await proto(`sya-terminal, sya-window.${KEY}`))
    NO(await proto(`sya-terminal, sya-window.${'w'.repeat(43)}`))
    NO(await proto('sya-terminal'))
  })
  test('a request from loopback that a proxy forwarded: no window, key or not', async () => {
    const t = await setUp({ age: HOUR })
    NO(await t.local('GET', '/api/access', { 'x-forwarded-for': '100.64.0.9' }))
  })
  test('a person or member session at the computer: no window, whatever key it sends', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sya-everyday-'))
    dirs.push(dir)
    const pid = 'per_' + 'a'.repeat(26)
    const token = 'p'.repeat(43)
    const state = await loadAuth(dir)
    await saveAuth(dir, {
      ...state, profile: 'locked', enforce: true, pinHash: await hashPassword('482913'),
      people: { [pid]: { id: pid, name: 'Demo Person', role: 'member', createdAt: T0, updatedAt: T0, agents: [{ id: 'a1', name: 'helperbot' }] } },
      personSessions: { [await digest(token)]: { createdAt: T0, expiresAt: T0 + 30 * 24 * HOUR, label: 'demo phone', personId: pid, deviceId: 'dev1', requestId: 'req1', method: 'approved device', windowDigest: await digest(KEY) } as never },
    })
    const gate = createGate({ authDirPath: dir, peerAccess: { trustLoopback: true } as never, loginOnly: { cidrs: [] }, tokenOf: () => token, verifyHost: async () => ({ kind: 'unknown' }), logRefusal: () => {}, log: () => {}, now: () => T0 + HOUR })
    const r = new Request('http://localhost:4300/api/bot/helperbot/send-command', { method: 'POST', headers: { host: 'localhost:4300', origin: 'http://localhost:4300', 'user-agent': 'Mozilla/5.0', [WINDOW_HEADER]: KEY } })
    const g = await gate(r, new URL(r.url), '127.0.0.1')
    expect(admitted(g) && g.localWindow).toBeFalsy()
    expect(admitted(g) && g.scope).not.toBe('owner')
  })
  test('a device-kind Owner at the computer: no window', async () => {
    const t = await setUp({ age: HOUR, scope: 'owner', kind: 'device' })
    NO(await t.local('GET', '/api/access'))
  })
  test('a fingerprint proof restarts the 12-hour clock', async () => {
    const old = await setUp({ age: 13 * HOUR })
    NO(await old.local('GET', '/api/access'))
    const proved = await setUp({ age: 13 * HOUR, proofAt: T0 + 12 * HOUR })
    OK(await proved.local('GET', '/api/access'))
    const tooOld = await setUp({ age: 25 * HOUR, proofAt: T0 + 12 * HOUR })
    NO(await tooOld.local('GET', '/api/access'))
  })
  test('each always-ask route, including every new one, is refused in the window when the proof is over 5 minutes old', async () => {
    const t = await setUp({ age: HOUR })
    for (const [m, p] of ALWAYS_ASK) {
      const g = await t.local(m, p)
      if (admitted(g)) { expect(`${m} ${p} ${g.localWindow}`).toBe(`${m} ${p} undefined`); expect(requireOwner(ctxOf(g))).not.toBeNull(); continue }
      expect(`${m} ${p} ${status(g)} ${await reason(g)}`).toBe(`${m} ${p} 403 confirm-it-is-you`)
    }
  })
})

describe('the window key on the wire', () => {
  test('the header and the socket protocol are read; anything not shaped like a key is not', () => {
    expect(windowKeyOf(new Headers({ [WINDOW_HEADER]: KEY }))).toBe(KEY)
    expect(windowKeyOf(new Headers({ 'sec-websocket-protocol': `sya-terminal, sya-window.${KEY}` }))).toBe(KEY)
    expect(windowKeyOf(new Headers({ [WINDOW_HEADER]: 'a b' }))).toBeNull()
    expect(windowKeyOf(new Headers({ 'sec-websocket-protocol': 'sya-terminal' }))).toBeNull()
    expect(windowKeyOf(new Headers())).toBeNull()
  })
  test('the pages that sign in by themselves keep the key under the same storage name', () => {
    expect(localLinkPage({ code: '123', token: 'x'.repeat(43) }, null, 'Demo')).toContain(`'${WINDOW_STORAGE}'`)
    expect(loginPage()).toContain(`'${WINDOW_STORAGE}'`)
  })
})
