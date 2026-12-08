// The dashboard's side of tool permission prompts (src/commands/permission-routes.ts): who may
// read and answer them (only a real signed-in session where sign-in is required), what a POST
// must look like, and that an answer is taken once.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPermissionRoutes } from '../src/commands/permission-routes.ts'
import { ownerSessionRefusal, requireOwnerSession, type RouteCtx } from '../src/commands/route-kit.ts'
import { appendPermissionLine, foldPermissions, readTail } from '../src/lib/channels/permission-log.ts'
import { authDir, createSession } from '../src/lib/access/auth-store.ts'
import { mkdtempSync } from './tmp'

const AT = new Date('2026-12-02T14:53:00.000Z')
const PID = '0123456789abcdef0123456789abcdef'
const HOST = 'demo-host:4300'

/** Every way the daemon's gate (lib/access/gate.ts) can admit a request, and none. */
const KINDS: Record<string, RouteCtx> = {
  owner: { access: 'full', via: 'session', signIn: true },
  perimeter: { access: 'full', via: 'perimeter', signIn: false },
  'session, sign-in off': { access: 'full', via: 'session', signIn: false },
  loopback: { access: 'full', via: 'loopback', signIn: true },
  ungated: {},
  host: { access: 'host', via: 'host', signIn: true, host: { name: 'other-host', aliases: [] } },
  'host with chat': { access: 'host', via: 'host', signIn: true, host: { name: 'other-host', aliases: [], chat: true } },
  login: { access: 'login', via: 'login', signIn: true },
}

let home: string
let file: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-permroutes-'))
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(join(home, 'folders', 'helperbot'), { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${join(home, 'folders', 'helperbot')}\nBOT_CMD=true\n`)
  mkdirSync(join(home, 'channels', 'helperbot', 'web'), { recursive: true })
  file = join(home, 'channels', 'helperbot', 'web', 'permissions.jsonl')
  appendPermissionLine(file, { t: 'asked', pid: PID, request_id: 'abcde', session: 's1', tool: 'Bash', description: 'List the files', input_preview: '{"command":"ls"}', elided: false, askedAt: AT.toISOString() })
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

function routes() {
  const r = createPermissionRoutes({ seeyouraiHome: home, botsDir: join(home, 'bots'), now: () => AT })
  const call = async (method: string, path: string, ctx: RouteCtx, o: { body?: unknown; type?: string | null; origin?: string | null; site?: string; cookie?: string; raw?: string } = {}) => {
    const headers: Record<string, string> = { host: HOST }
    const origin = o.origin === undefined ? (method === 'POST' ? `http://${HOST}` : null) : o.origin
    if (origin) headers.origin = origin
    const type = o.type === undefined ? (method === 'POST' ? 'application/json' : null) : o.type
    if (type) headers['content-type'] = type
    if (o.site) headers['sec-fetch-site'] = o.site
    if (o.cookie) headers.cookie = o.cookie
    const req = new Request(`http://${HOST}${path}`, { method, headers, ...(method === 'POST' ? { body: o.raw ?? JSON.stringify(o.body ?? { behavior: 'allow' }) } : {}) })
    return (await r(req, new URL(req.url), { peerIp: '100.64.0.9', ...ctx })) ?? new Response('not mine', { status: 599 })
  }
  return call
}
const LIST = '/api/bot/helperbot/permissions'
const ANSWER = `/api/bot/helperbot/permissions/${PID}/answer`
const state = () => foldPermissions(readTail(file))[0]!

describe('who may', () => {
  test('requireOwnerSession: only a signed-in session where sign-in is required', () => {
    expect(Object.fromEntries(Object.entries(KINDS).map(([k, c]) => [k, ownerSessionRefusal(c)]))).toEqual({
      owner: null,
      perimeter: 'sign-in-off',
      'session, sign-in off': 'sign-in-off',
      loopback: 'no-session',
      ungated: 'no-session',
      host: 'no-session',
      'host with chat': 'no-session',
      login: 'no-session',
    })
    expect(requireOwnerSession(KINDS.owner!)).toBeNull()
    expect(requireOwnerSession(KINDS.loopback!)!.status).toBe(403)
  })

  test('GET: the owner sees the prompt; sign-in off says why and nothing else; everyone else is refused', async () => {
    const call = routes()
    const ok = await call('GET', LIST, KINDS.owner!)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toBe('no-store')
    const body = await ok.json() as { available: boolean; pending: { pid: string; tool: string }[]; recent: unknown[] }
    expect(body.available).toBe(true)
    expect(body.pending.map(p => [p.pid, p.tool])).toEqual([[PID, 'Bash']])
    for (const k of ['perimeter', 'session, sign-in off']) {
      const r = await call('GET', LIST, KINDS[k]!)
      expect([k, r.status, await r.json()]).toEqual([k, 200, { available: false, reason: 'sign-in-off', pending: [], recent: [] }])
    }
    for (const k of ['loopback', 'ungated', 'host', 'host with chat', 'login']) {
      const r = await call('GET', LIST, KINDS[k]!)
      const text = await r.text()
      expect([k, r.status]).toEqual([k, 403])
      expect(text).not.toContain('ls')
    }
  })

  test('POST: only the owner; every other kind is refused and nothing is written', async () => {
    const call = routes()
    for (const k of ['perimeter', 'session, sign-in off', 'loopback', 'ungated', 'host', 'host with chat', 'login']) {
      const r = await call('POST', ANSWER, KINDS[k]!)
      expect([k, r.status]).toEqual([k, 403])
    }
    expect(state().state).toBe('pending')
    const r = await call('POST', ANSWER, KINDS.owner!)
    expect(r.status).toBe(200)
    expect(state()).toMatchObject({ state: 'answered', behavior: 'allow', answeredBy: { surface: 'chat', at: AT.toISOString() } })
  })
})

describe('what a POST must be', () => {
  test('from our own page: a foreign Origin, none, or a cross-site fetch is refused', async () => {
    const call = routes()
    expect((await call('POST', ANSWER, KINDS.owner!, { origin: 'http://evil.example' })).status).toBe(403)
    expect((await call('POST', ANSWER, KINDS.owner!, { origin: 'null' })).status).toBe(403)
    expect((await call('POST', ANSWER, KINDS.owner!, { origin: null })).status).toBe(403)
    expect((await call('POST', ANSWER, KINDS.owner!, { site: 'cross-site' })).status).toBe(403)
    expect(state().state).toBe('pending')
  })
  test('JSON only, with allow or deny', async () => {
    const call = routes()
    expect((await call('POST', ANSWER, KINDS.owner!, { type: 'text/plain' })).status).toBe(415)
    expect((await call('POST', ANSWER, KINDS.owner!, { type: 'application/x-www-form-urlencoded', raw: 'behavior=allow' })).status).toBe(415)
    expect((await call('POST', ANSWER, KINDS.owner!, { type: null })).status).toBe(415)
    expect((await call('POST', ANSWER, KINDS.owner!, { body: { behavior: 'yes' } })).status).toBe(400)
    expect((await call('POST', ANSWER, KINDS.owner!, { raw: 'not json' })).status).toBe(400)
    expect(state().state).toBe('pending')
    expect((await call('POST', ANSWER, KINDS.owner!, { type: 'application/json; charset=utf-8', body: { behavior: 'deny' } })).status).toBe(200)
    expect(state().behavior).toBe('deny')
  })
  test('single use: a second answer is 409 and changes nothing', async () => {
    const call = routes()
    expect((await call('POST', ANSWER, KINDS.owner!, { body: { behavior: 'deny' } })).status).toBe(200)
    const again = await call('POST', ANSWER, KINDS.owner!, { body: { behavior: 'allow' } })
    expect(again.status).toBe(409)
    expect(await again.json()).toMatchObject({ error: 'already answered', state: 'answered', behavior: 'deny' })
    expect(state().behavior).toBe('deny')
    expect(readFileSync(file, 'utf8').trim().split('\n').length).toBe(2)
  })
  test('two answers at once: exactly one is taken', async () => {
    const call = routes()
    const rs = await Promise.all([call('POST', ANSWER, KINDS.owner!, { body: { behavior: 'allow' } }), call('POST', ANSWER, KINDS.owner!, { body: { behavior: 'deny' } })])
    expect(rs.map(r => r.status).sort()).toEqual([200, 409])
    expect(readFileSync(file, 'utf8').trim().split('\n').filter(l => l.includes('"answer"')).length).toBe(1)
  })
  test('a closed prompt is 409; an unknown pid, the 5-letter request id, or junk is 404; an unknown bot is 404', async () => {
    appendPermissionLine(file, { t: 'closed', pid: PID, reason: 'restarted', at: AT.toISOString() })
    const call = routes()
    const closed = await call('POST', ANSWER, KINDS.owner!)
    expect(closed.status).toBe(409)
    expect((await closed.json() as { error: string }).error).toContain('closed')
    expect((await call('POST', `/api/bot/helperbot/permissions/${'f'.repeat(32)}/answer`, KINDS.owner!)).status).toBe(404)
    expect((await call('POST', '/api/bot/helperbot/permissions/abcde/answer', KINDS.owner!)).status).toBe(404)
    expect((await call('POST', `/api/bot/helperbot/permissions/${PID.toUpperCase()}/answer`, KINDS.owner!)).status).toBe(404)
    expect((await call('POST', '/api/bot/helperbot/permissions/..%2F..%2Fx/answer', KINDS.owner!)).status).toBe(404)
    expect((await call('POST', `/api/bot/nobot/permissions/${PID}/answer`, KINDS.owner!)).status).toBe(404)
    expect((await call('GET', '/api/bot/nobot/permissions', KINDS.owner!)).status).toBe(404)
    expect((await call('POST', '/api/bot/helper@other-host/permissions', KINDS.owner!)).status).toBe(599) // not a path of ours
  })
  test('an elided prompt: allow is refused (422, still pending), deny is taken', async () => {
    const pid = 'e'.repeat(32)
    appendPermissionLine(file, { t: 'asked', pid, request_id: 'fghij', session: 's1', tool: 'Bash', description: '', input_preview: '{"command":"echo a ⋯ 900 code points elided ⋯ b"}', elided: true, askedAt: AT.toISOString() })
    const call = routes()
    const path = `/api/bot/helperbot/permissions/${pid}/answer`
    const allow = await call('POST', path, KINDS.owner!, { body: { behavior: 'allow' } })
    expect(allow.status).toBe(422)
    expect(await allow.json()).toMatchObject({ reason: 'elided' })
    expect(foldPermissions(readTail(file)).find(r => r.pid === pid)!.state).toBe('pending')
    expect((await call('POST', path, KINDS.owner!, { body: { behavior: 'deny' } })).status).toBe(200)
    expect(foldPermissions(readTail(file)).find(r => r.pid === pid)).toMatchObject({ state: 'answered', behavior: 'deny' })
  })
  test('wrong methods', async () => {
    const call = routes()
    expect((await call('POST', LIST, KINDS.owner!)).status).toBe(405)
    expect((await call('GET', ANSWER, KINDS.owner!)).status).toBe(405)
  })
  test('answered by: the signed-in session\'s label', async () => {
    const token = await createSession(authDir(home), 'Phone')
    const call = routes()
    expect((await call('POST', ANSWER, KINDS.owner!, { cookie: `sya_session=${token}` })).status).toBe(200)
    expect(state().answeredBy).toEqual({ surface: 'chat', label: 'Phone', at: AT.toISOString() })
  })
  test('a modest rate: past 30 answers a minute, 429', async () => {
    const call = routes()
    for (let i = 0; i < 30; i++) {
      const pid = i.toString(16).padStart(32, '0')
      appendPermissionLine(file, { t: 'asked', pid, request_id: 'fghij', session: 's1', tool: 'Bash', description: '', input_preview: '', elided: false, askedAt: AT.toISOString() })
      expect((await call('POST', `/api/bot/helperbot/permissions/${pid}/answer`, KINDS.owner!)).status).toBe(200)
    }
    expect((await call('POST', ANSWER, KINDS.owner!)).status).toBe(429)
    expect(state().state).toBe('pending')
  })
})
