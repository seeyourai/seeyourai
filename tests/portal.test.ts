// The portal check-in (v2): pairing, signing, what is sent, seq, 410, leave, and the owner check.
// The portal is a fake one in this file that checks requests the way the contract says; it is
// called through the `fetch` the code takes, so no port is opened.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ownerAtTerminal } from '../src/commands/auth.ts'
import { machineChecks } from '../src/commands/machine-check.ts'
import { defaultDashboardUrl, portalCheckin, portalLeave, portalPair, portalStatus, normalCode, type CheckinPassDeps } from '../src/commands/portal.ts'
import {
  keyFile, keyIdOf, lockFile, withPortalLock, newKeyPair, portalDir, portalName, readPortalState, signedString, signString, stateFile, strictDashboardUrl,
  type AgentSeen,
} from '../src/lib/system/portal.ts'
import { mkdtemp } from './tmp'

const BASE = 'https://portal.example.com'
const DASH = 'https://demo-host.example.com'
const CODE = 'ABCD-EFGH'

// ------------------------------------------------------------------ a fake portal, strict like the contract

interface Device { publicKey: string; name: string; url: string; lastSeq: number }
const sha = (b: string | Uint8Array) => createHash('sha256').update(b).digest('hex')
const keyFromRaw = (x: string) => createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' })
const exactKeys = (o: unknown, keys: string[], optional: string[] = []): boolean =>
  typeof o === 'object' && o !== null && !Array.isArray(o) &&
  Object.keys(o).every(k => keys.includes(k) || optional.includes(k)) && keys.every(k => k in (o as object))

class FakePortal {
  devices = new Map<string, Device>()
  codes = new Set<string>([CODE])
  seen: { path: string; headers: Record<string, string>; body: string }[] = []
  now = 0
  reply: ((path: string) => Response | null) | null = null

  fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const req = new Request(url, init)
    const path = new URL(req.url).pathname
    const body = await req.text()
    this.seen.push({ path, headers: Object.fromEntries(req.headers.entries()), body })
    const forced = this.reply?.(path)
    if (forced) return forced
    const no = (status: number) => Response.json({ ok: false }, { status })
    if (!url.startsWith(BASE)) return no(404)
    if (Buffer.byteLength(body) > 2048) return no(413)
    let b: Record<string, unknown>
    try { b = JSON.parse(body) } catch { return no(400) }
    const sig = req.headers.get('x-signature') ?? ''
    const ok = (pub: string, seq: number) => {
      try { return verify(null, Buffer.from(signedString('POST', path, Number(b.ts), seq, body)), keyFromRaw(pub), Buffer.from(sig, 'base64url')) } catch { return false }
    }
    if (path === '/api/v2/pair') {
      if (!ok(String(b.publicKey), 0)) return no(401)
      if (!exactKeys(b, ['v', 'ts', 'code', 'name', 'kind', 'url', 'publicKey'])) return no(400)
      if (!this.codes.has(String(b.code))) return no(403)
      const raw = Buffer.from(String(b.publicKey), 'base64url')
      if (raw.length !== 32) return no(400)
      this.codes.delete(String(b.code))
      this.devices.set(sha(raw).slice(0, 32), { publicKey: String(b.publicKey), name: String(b.name), url: String(b.url), lastSeq: 0 })
      return Response.json({ ok: true })
    }
    const dev = this.devices.get(req.headers.get('x-key-id') ?? '')
    if (!dev) return no(410)
    if (!ok(dev.publicKey, Number(b.seq))) return no(401)
    if (Math.abs(Number(b.ts) - this.now) > 5 * 60_000) return no(401)
    if (!(Number(b.seq) > dev.lastSeq)) return no(409)
    if (path === '/api/v2/leave') {
      if (!exactKeys(b, ['v', 'seq', 'ts'])) return no(400)
      this.devices.delete(req.headers.get('x-key-id')!)
      return Response.json({ ok: true })
    }
    if (path !== '/api/v2/checkin') return no(404)
    if (!exactKeys(b, ['v', 'seq', 'ts', 'name', 'kind', 'url', 'version', 'locked', 'agents'], ['names'])) return no(400)
    if (!exactKeys(b.agents, ['total', 'working', 'idle', 'off'])) return no(400)
    const a = b.agents as Record<string, number>
    if (a.working! + a.idle! + a.off! !== a.total) return no(400)
    if (b.names !== undefined) {
      if (!Array.isArray(b.names) || b.names.length > 20) return no(400)
      if (!b.names.every(n => exactKeys(n, ['name', 'state']) && ['working', 'idle', 'off'].includes((n as { state: string }).state))) return no(400)
    }
    if (b.name !== dev.name || b.url !== dev.url) return no(409)
    dev.lastSeq = Number(b.seq)
    return Response.json({ ok: true })
  }
}

// ------------------------------------------------------------------ set-up

let home: string
let portal: FakePortal
let clock: number
let agents: AgentSeen[]
let said: string[]

const owner = () => ownerAtTerminal({ seeyouraiHome: home }, { isTTY: true, ask: async () => '', env: {} }, null)
const config = (extra = '') => writeFile(join(home, 'config'), `PORTAL_URL=${BASE}/\n${extra}`)
const base = () => ({ seeyouraiHome: home, now: () => clock, fetch: portal.fetch, computerName: async () => 'Demo-Host', kind: 'mac' as const, dashboardUrl: async () => DASH })
const pair = (code = CODE) => portalPair(code, { ...base(), ownerCheck: owner, yes: true })
const pass = (over: Partial<CheckinPassDeps> = {}) => portalCheckin({ ...base(), version: '2026.12.1', agents: async () => agents, locked: async () => true, report: l => said.push(l), ...over })
const checkins = () => portal.seen.filter(s => s.path === '/api/v2/checkin')
const lastBody = () => JSON.parse(checkins().at(-1)!.body)

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-portal-'))
  await mkdir(home, { recursive: true })
  portal = new FakePortal()
  clock = 1_800_000_000_000
  portal.now = clock
  agents = [{ name: 'helperbot', state: 'working' }, { name: 'gardenbot', state: 'idle' }, { name: 'notesbot', state: 'off' }]
  said = []
  await config()
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

// ------------------------------------------------------------------ tests

describe('signing', () => {
  test('the signature verifies with the public key over the exact string, and nothing else', () => {
    const k = newKeyPair()
    const s = signedString('POST', '/api/v2/checkin', 1700000000000, 7, '{"v":2}')
    expect(s).toBe(`POST\n/api/v2/checkin\n1700000000000\n7\n${sha('{"v":2}')}`)
    const sig = signString(k.privateKey, s)
    expect(sig).toHaveLength(86)
    expect(sig).not.toContain('=')
    const pub = keyFromRaw(Buffer.from(k.publicRaw).toString('base64url'))
    expect(verify(null, Buffer.from(s), pub, Buffer.from(sig, 'base64url'))).toBe(true)
    expect(verify(null, Buffer.from(s.replace('\n7\n', '\n8\n')), pub, Buffer.from(sig, 'base64url'))).toBe(false)
    expect(k.publicRaw).toHaveLength(32)
    expect(k.keyId).toBe(sha(k.publicRaw).slice(0, 32))
    expect(keyIdOf(k.publicRaw)).toMatch(/^[0-9a-f]{32}$/)
  })
  test('codes, names and dashboard addresses', () => {
    expect(normalCode('abcd efgh'.replace(' ', '-'))).toBe('ABCD-EFGH')
    expect(normalCode('ABCDEFGH')).toBe('ABCD-EFGH')
    expect(normalCode('ABC-EFGH')).toBeNull()
    expect(normalCode(' abcd-efgh ')).toBe('ABCD-EFGH')
    for (const bad of ['ABCD-EFG0', 'ABCD-EFGO', 'ABCD-EFG1', 'ABCD-EFGI', 'ABCD-EFGL', '0000-1111']) expect(normalCode(bad)).toBeNull()
    expect(portalName('Demo-Host')).toBe('demo-host')
    expect(portalName('demo host.local')).toBe('demo-host-local')
    expect(portalName('---')).toBeNull()
    expect(strictDashboardUrl('https://demo-host.example.com/')).toBe(DASH)
    for (const bad of ['http://demo-host.example.com', 'https://u:p@x.example.com', 'https://x.example.com/?a=1', 'https://x.example.com/dash', 'nope']) expect(strictDashboardUrl(bad)).toBeNull()
  })
})

describe('pairing', () => {
  test('refused when not the owner at a terminal: no terminal, or inside an agent', async () => {
    for (const t of [{ isTTY: false, ask: async () => '', env: {} }, { isTTY: true, ask: async () => '', env: { CLAUDECODE: '1' } }, { isTTY: true, ask: async () => '', env: { BOT_NAME: 'helperbot' } }]) {
      const r = await portalPair(CODE, { ...base(), ownerCheck: () => ownerAtTerminal({ seeyouraiHome: home }, t, null) })
      expect(r.ok).toBe(false)
      expect(r.text).toContain('Refusing')
    }
    expect(portal.seen).toEqual([])
    expect(existsSync(keyFile(home))).toBe(false)
  })
  test('a code with a character the portal never issues is refused locally, before any request', async () => {
    await config()
    const r = await pair('ABCD-EFG0')
    expect(r.ok).toBe(false)
    expect(r.text).toContain('not a pairing code')
    expect(r.text).toContain('never 0, O, 1, I or L')
    expect(portal.seen).toEqual([])
  })
  test('a dashboard address with a path is refused with a clear message', async () => {
    await config('REGISTRY_DASHBOARD_URL=https://demo-host.example.com/dash\n')
    const r = await portalPair(CODE, { ...base(), dashboardUrl: defaultDashboardUrl(home, 4300), ownerCheck: owner })
    expect(r.ok).toBe(false)
    expect(r.text).toContain('no path')
    expect(portal.seen).toEqual([])
  })
  test('pairs: signed request, key file mode 0600, state beside it, nothing private sent', async () => {
    const r = await pair('abcd-efgh')
    expect(r).toEqual({ ok: true, text: expect.stringContaining('Paired as demo-host') })
    const req = portal.seen[0]!
    expect(req.path).toBe('/api/v2/pair')
    const b = JSON.parse(req.body)
    expect(Object.keys(b).sort()).toEqual(['code', 'kind', 'name', 'publicKey', 'ts', 'url', 'v'])
    expect(b).toMatchObject({ v: 2, ts: clock, code: CODE, name: 'demo-host', kind: 'mac', url: DASH })
    expect(req.body).not.toContain('PRIVATE')
    expect(statSync(keyFile(home)).mode & 0o777).toBe(0o600)
    expect(statSync(portalDir(home)).mode & 0o777).toBe(0o700)
    expect(statSync(stateFile(home)).mode & 0o777).toBe(0o600)
    const st = (await readPortalState(home))!
    expect(st).toMatchObject({ portal: BASE, seq: 0, name: 'demo-host', url: DASH })
    expect(st.keyId).toBe(sha(Buffer.from(b.publicKey, 'base64url')).slice(0, 32))
    expect(portal.devices.has(st.keyId)).toBe(true)
    expect(await readFile(stateFile(home), 'utf8')).not.toContain('PRIVATE')
  })
  test('shows the portal host and what is sent, asks y/N, and sends nothing on no', async () => {
    const asked: string[] = []
    for (const answer of ['', 'n', 'no', 'maybe']) {
      const r = await portalPair(CODE, { ...base(), ownerCheck: owner, interactive: true, ask: async q => { asked.push(q); return answer } })
      expect(r.ok).toBe(false)
      expect(r.text).toContain('Nothing was sent')
    }
    expect(asked[0]).toContain('portal.example.com')
    expect(asked[0]).toContain(DASH)
    expect(asked[0]).toContain('demo-host')
    expect(asked[0]).toContain('[y/N]')
    expect(asked[0]).toContain('no names')
    expect(portal.seen).toEqual([])
    expect(existsSync(keyFile(home))).toBe(false)
    expect(await readPortalState(home)).toBeNull()
  })
  test('y or yes pairs', async () => {
    const r = await portalPair(CODE, { ...base(), ownerCheck: owner, interactive: true, ask: async () => ' Y ' })
    expect(r.ok).toBe(true)
    expect(portal.seen.length).toBe(1)
  })
  test('no terminal and no --yes: refused before a key is made or anything is sent', async () => {
    const r = await portalPair(CODE, { ...base(), ownerCheck: owner, interactive: false, ask: async () => 'y' })
    expect(r.ok).toBe(false)
    expect(r.text).toContain('--yes')
    expect(portal.seen).toEqual([])
    expect(existsSync(portalDir(home))).toBe(false)
  })
  test('--yes skips the question', async () => {
    let asked = false
    const r = await portalPair(CODE, { ...base(), ownerCheck: owner, yes: true, interactive: false, ask: async () => { asked = true; return 'n' } })
    expect(r.ok).toBe(true)
    expect(asked).toBe(false)
  })
  test('a wrong code: not paired, no key kept', async () => {
    const r = await pair('ZZZZ-ZZZZ')
    expect(r.ok).toBe(false)
    expect(r.text).toContain('403')
    expect(existsSync(keyFile(home))).toBe(false)
    expect(await readPortalState(home)).toBeNull()
  })
  test('refused without PORTAL_URL, without an https dashboard address, or when already paired', async () => {
    await writeFile(join(home, 'config'), '')
    expect((await pair()).text).toContain('PORTAL_URL')
    await config()
    expect((await portalPair(CODE, { ...base(), dashboardUrl: async () => null, ownerCheck: owner })).text).toContain('no https address')
    expect(portal.seen).toEqual([])
    await pair()
    portal.codes.add('WXYZ-2345')
    expect((await pair('WXYZ-2345')).text).toContain('Already paired')
  })
})

describe('the check-in', () => {
  test('exactly the contract fields: counts only by default', async () => {
    await pair()
    expect(await pass()).toBe('ok')
    const b = lastBody()
    expect(b).toEqual({ v: 2, seq: 1, ts: clock, name: 'demo-host', kind: 'mac', url: DASH, version: '2026.12.1', locked: true, agents: { total: 3, working: 1, idle: 1, off: 1 } })
    expect(checkins()[0]!.body).not.toContain('helperbot')
    const h = checkins()[0]!.headers
    expect(h['x-key-id']).toBe((await readPortalState(home))!.keyId)
    expect(h['x-signature']).toMatch(/^[A-Za-z0-9_-]{86}$/)
  })
  test('agent names only with PORTAL_SHARE_NAMES=1, at most 20, fixed states', async () => {
    await pair()
    await config('PORTAL_SHARE_NAMES=1\n')
    agents = Array.from({ length: 25 }, (_, i) => ({ name: `helperbot-${i}`, state: (['working', 'idle', 'off'] as const)[i % 3]! }))
    expect(await pass()).toBe('ok')
    const b = lastBody()
    expect(b.names).toHaveLength(20)
    expect(b.names[0]).toEqual({ name: 'helperbot-0', state: 'working' })
    expect(b.agents).toEqual({ total: 25, working: 9, idle: 8, off: 8 })
    await config('PORTAL_SHARE_NAMES=yes\n')
    clock += 120_000; portal.now = clock
    await pass()
    expect('names' in lastBody()).toBe(false)
  })
  test('anything extra an agent carries never reaches the body', async () => {
    await pair()
    await config('PORTAL_SHARE_NAMES=1\n')
    agents = [{ name: 'helperbot', state: 'working', title: 'Secret task title', path: '/home/example/x', token: 'tok' } as unknown as AgentSeen]
    expect(await pass()).toBe('ok')
    const body = checkins()[0]!.body
    for (const bad of ['Secret task title', '/home/example', 'tok"', 'title', 'path']) expect(body).not.toContain(bad)
    expect(lastBody().names).toEqual([{ name: 'helperbot', state: 'working' }])
  })
  test('seq starts at 1, is saved, and rises on every request', async () => {
    await pair()
    for (let i = 1; i <= 3; i++) {
      expect(await pass()).toBe('ok')
      expect(lastBody().seq).toBe(i)
      expect((await readPortalState(home))!.seq).toBe(i)
      clock += 120_000; portal.now = clock
    }
    // A failed request still uses its number up.
    portal.reply = () => new Response('', { status: 500 })
    expect(await pass()).toBe('failed')
    expect((await readPortalState(home))!.seq).toBe(4)
    portal.reply = null
    clock += 120_000; portal.now = clock
    expect(await pass()).toBe('ok')
    expect(lastBody().seq).toBe(5)
  })
  test('every 2 minutes, and at once (at most every 20 s) when the working count changes', async () => {
    await pair()
    expect(await pass()).toBe('ok')
    clock += 60_000; portal.now = clock
    expect(await pass()).toBe('not-due')
    agents = agents.map(a => ({ ...a, state: 'working' as const }))
    clock += 5_000
    expect(await pass()).toBe('ok') // 65 s since the last, working changed
    agents = agents.map(a => ({ ...a, state: 'idle' as const }))
    clock += 10_000; portal.now = clock
    expect(await pass()).toBe('not-due') // changed, but only 10 s since the last
    clock += 10_000; portal.now = clock
    expect(await pass()).toBe('ok')
    clock += 119_000; portal.now = clock
    expect(await pass()).toBe('not-due')
    clock += 1_000; portal.now = clock
    expect(await pass()).toBe('ok')
    expect(checkins()).toHaveLength(4)
  })
  test('410: removed on the portal, sending stops, nothing else is deleted, status and doctor say so', async () => {
    await pair()
    await pass()
    portal.devices.clear() // "Remove" on the page
    clock += 120_000; portal.now = clock
    expect(await pass()).toBe('gone')
    for (let i = 0; i < 3; i++) { clock += 120_000; expect(await pass()).toBe('off') }
    expect(checkins()).toHaveLength(2)
    expect(existsSync(keyFile(home))).toBe(true)
    const st = (await readPortalState(home))!
    expect(st.lastResult).toBe('removed from the portal')
    expect(said.some(l => l.includes('removed from the portal'))).toBe(true)
    expect((await portalStatus(base())).text).toContain('Removed from the portal')
    const checks = await machineChecks({ seeyouraiHome: home, port: 1, home, env: { PATH: '/x' }, now: () => clock, only: ['portal'], exec: async () => ({ code: 0, stdout: '', stderr: '' }) })
    expect(checks[0]).toMatchObject({ id: 'portal', state: 'warn', detail: expect.stringContaining('Removed from the portal') })
  })
  test('a hostile reply is judged by status only; its text is never kept or shown', async () => {
    await pair()
    portal.reply = p => p === '/api/v2/checkin' ? Response.json({ ok: false, run: 'EVILWORD' }, { status: 200 }) : null
    expect(await pass()).toBe('failed')
    const everything = await readFile(stateFile(home), 'utf8') + said.join('\n') + (await portalStatus(base())).text
    expect(everything).not.toContain('EVILWORD')
  })
  test('a changed dashboard address is not sent: pair again', async () => {
    await pair()
    expect(await pass({ dashboardUrl: async () => 'https://elsewhere.example.com' })).toBe('held')
    expect(checkins()).toHaveLength(0)
    expect((await readPortalState(home))!.lastResult).toContain('pair again')
  })
  test('not paired: nothing is sent, and doctor says not paired', async () => {
    expect(await pass()).toBe('off')
    expect(portal.seen).toEqual([])
    const checks = await machineChecks({ seeyouraiHome: home, port: 1, home, env: { PATH: '/x' }, now: () => clock, only: ['portal'], exec: async () => ({ code: 0, stdout: '', stderr: '' }) })
    expect(checks[0]).toMatchObject({ id: 'portal', state: 'ok', detail: expect.stringContaining('Not paired') })
    await pair()
    await pass()
    const after = await machineChecks({ seeyouraiHome: home, port: 1, home, env: { PATH: '/x' }, now: () => clock + 30_000, only: ['portal'], exec: async () => ({ code: 0, stdout: '', stderr: '' }) })
    expect(after[0]!.detail).toBe('Paired as demo-host, last check-in ok 30s ago.')
  })
})

describe('leaving', () => {
  test('a signed forget-me, then the key here is deleted', async () => {
    await pair()
    await pass()
    const r = await portalLeave({ ...base(), ownerCheck: owner })
    expect(r.ok).toBe(true)
    const req = portal.seen.at(-1)!
    expect(req.path).toBe('/api/v2/leave')
    expect(JSON.parse(req.body)).toEqual({ v: 2, seq: 2, ts: clock })
    expect(portal.devices.size).toBe(0)
    expect(existsSync(keyFile(home))).toBe(false)
    expect(await readPortalState(home)).toBeNull()
  })
  test('refused when not the owner; kept when the portal cannot be reached', async () => {
    await pair()
    const no = await portalLeave({ ...base(), ownerCheck: () => ownerAtTerminal({ seeyouraiHome: home }, { isTTY: false, ask: async () => '', env: {} }, null) })
    expect(no.ok).toBe(false)
    expect(existsSync(keyFile(home))).toBe(true)
    const down = await portalLeave({ ...base(), fetch: async () => { throw new Error('down') }, ownerCheck: owner })
    expect(down.ok).toBe(false)
    expect(down.text).toContain('Nothing was deleted here')
    expect(existsSync(keyFile(home))).toBe(true)
  })
  test('leave racing a check-in: seq is never reused, the left state is not brought back', async () => {
    await pair()
    // The check-in's request is in flight when leave runs to the end.
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const slow = async (u: string, i: RequestInit) => { await gate; return portal.fetch(u, i) }
    const checking = pass({ fetch: slow })
    await new Promise(r => setTimeout(r, 50))
    const left = await portalLeave({ ...base(), ownerCheck: owner })
    expect(left.ok).toBe(true)
    release()
    await checking
    const seqs = portal.seen.map(s => JSON.parse(s.body).seq)
    expect(new Set(seqs).size).toBe(seqs.length)
    expect(existsSync(keyFile(home))).toBe(false)
    expect(existsSync(stateFile(home))).toBe(false)
  })
  test('two passes at once take different seq numbers', async () => {
    await pair()
    const [a, b] = await Promise.all([pass(), pass()])
    expect([a, b]).toEqual(['ok', 'ok'])
    const seqs = checkins().map(s => JSON.parse(s.body).seq).sort()
    expect(seqs).toEqual([1, 2])
    expect((await readPortalState(home))!.seq).toBe(2)
  })
  test('the key vanishing during the request: no state is written afterwards', async () => {
    await pair()
    const vanish = async (u: string, i: RequestInit) => { await rm(keyFile(home)); return portal.fetch(u, i) }
    await pass({ fetch: vanish })
    const st = await readPortalState(home)
    expect(st!.seq).toBe(1)
    expect(st!.lastOkAt).toBeUndefined()
    expect(st!.lastResult).toBeUndefined()
    expect(existsSync(keyFile(home))).toBe(false)
  })
  test('no key file at the start: no seq is taken and nothing is written', async () => {
    await pair()
    await rm(keyFile(home))
    const before = await readFile(stateFile(home), 'utf8')
    expect(await pass()).toBe('off')
    expect(await readFile(stateFile(home), 'utf8')).toBe(before)
    expect(portal.seen.filter(s => s.path !== '/api/v2/pair')).toEqual([])
  })
  test('the lock is held by one at a time, and a dead holder is taken over', async () => {
    const order: string[] = []
    await Promise.all([
      withPortalLock(home, async () => { order.push('a1'); await new Promise(r => setTimeout(r, 80)); order.push('a2') }),
      new Promise(r => setTimeout(r, 20)).then(() => withPortalLock(home, async () => { order.push('b') })),
    ])
    expect(order).toEqual(['a1', 'a2', 'b'])
    await mkdir(portalDir(home), { recursive: true })
    await writeFile(join(portalDir(home), 'portal.lock'), '2147483646')
    expect(await withPortalLock(home, async () => 'ok', { waitMs: 500 })).toBe('ok')
  })
  test('the lock appears with its pid in it; a fresh empty lock is waited on, not taken', async () => {
    // A waiter that read the lock between its creation and the pid being written took the holder for dead.
    expect(await withPortalLock(home, async () => readFile(lockFile(home), 'utf8'))).toBe(String(process.pid))
    expect(readdirSync(portalDir(home)).filter(f => f.startsWith('portal.lock'))).toEqual([])
    await writeFile(lockFile(home), '')
    await expect(withPortalLock(home, async () => 'taken', { waitMs: 120 })).rejects.toThrow('another portal run holds the lock')
    expect(existsSync(lockFile(home))).toBe(true)
  })
})
