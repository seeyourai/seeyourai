// The device sign-in approval card in the approver agent's chat: what it shows, what its buttons
// call, that a lower sign-in is refused, that an answer given elsewhere collapses it, and that a
// double press sends once. Temp homes, no clock waits, no network.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { deviceRoutes } from '../src/commands/device-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { authDir, hashPassword, updateAuth } from '../src/lib/access/auth-store.ts'
import { createDeviceRequestStore } from '../src/lib/access/device-requests.ts'
import { botNotifier, deviceOutcomeMail } from '../src/lib/access/device-notifier.ts'
import { createThrottle } from '../src/lib/access/throttle.ts'
import type { SessionScope } from '../src/lib/access/scope-policy.ts'

// Browser modules by a computed path: the server-side type check must not follow them.
const ui = (f: string) => import(`../src/ui/${f}`)
interface Info {
  id: string; code: string; ip: string; hostname: string | null; device: string; name: string; shortSignIn: { label: string } | null
  createdAt: number; expiresAt: number; status: 'pending' | 'approved' | 'denied' | 'expired' | 'claimed'; decidedAt: number | null; claimedAt: number | null; reason?: string
}
const card = (await ui('device-approval-card.ts')) as {
  deviceLabel: (r: Info) => string
  deviceOutcomeLine: (r: Info, mine: boolean) => string
  waitingFor: (bot: string, notifierBot: string | undefined, pending: Info[]) => Info[]
  endedElsewhere: (shown: Map<string, Info>, now: Info[], recent: Info[], mine: Set<string>) => { id: string; line: string }[]
  allowLabel: () => string
  DEVICE_POLL_MS: number
  shouldPollDevices: (bot: string, notifierBot: string | undefined | null, known: boolean, refused: boolean) => boolean
  createDecider: (send: (id: string, v: 'allow' | 'deny', reason: string) => Promise<unknown>) => { decide: (id: string, v: 'allow' | 'deny', reason: string) => Promise<'sent' | 'ignored'> }
}
const { DeviceApprovalCard } = (await ui('components/DeviceApprovals.tsx')) as {
  DeviceApprovalCard: (p: { bot: string; request: Info; reason: string; big?: boolean }) => ReactElement
}
const NOW = 1_700_000_000_000
const req = (o: Partial<Info> = {}): Info => ({
  id: 'a'.repeat(32), code: 'K7Q2', ip: '192.0.2.11', hostname: 'demo-host.example.com', device: 'Pixel phone · Chrome on Android', name: 'Pixel phone',
  shortSignIn: null, createdAt: NOW, expiresAt: NOW + 600_000, status: 'pending', decidedAt: null, claimedAt: null, ...o,
})

describe('the card', () => {
  test('renders from a pending request: device, browser, network, time, a reason field, Deny then Allow and nothing else', () => {
    const html = renderToStaticMarkup(createElement(DeviceApprovalCard, { bot: 'helperbot', request: req(), reason: '' }))
    for (const t of ['Pixel phone', 'Chrome on Android', '192.0.2.11 (demo-host.example.com)', 'K7Q2', 'Reason (optional)']) expect(html).toContain(t)
    expect(html).not.toContain('Pixel phone · Chrome')
    expect([...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map(m => m[1])).toEqual(['Deny', 'Allow (no terminal)'])
    expect(html).not.toContain('Tap to answer')
  })
  test('on the call page it says a spoken yes allows nothing', () => {
    const html = renderToStaticMarkup(createElement(DeviceApprovalCard, { bot: 'helperbot', request: req(), reason: '', big: true }))
    expect(html).toContain('Saying yes out loud does not allow it')
  })
  test('hidden-text characters in the typed name are made visible, and only the approver agent gets a card', () => {
    expect(card.deviceLabel(req({ name: 'a‮b' }))).toBe('a⍰b')
    expect(card.waitingFor('helperbot', 'helperbot', [req(), req({ id: 'b'.repeat(32), status: 'approved' })]).length).toBe(1)
    expect(card.waitingFor('otherbot', 'helperbot', [req()])).toEqual([])
    expect(card.waitingFor('helperbot', undefined, [req()])).toEqual([])
  })
})

describe('the one-line outcome', () => {
  test('allowed and denied say what and how, with the reason when there is one', () => {
    expect(card.deviceOutcomeLine(req({ status: 'approved' }), true)).toBe('Allowed Pixel phone · by you')
    expect(card.deviceOutcomeLine(req({ status: 'denied', reason: 'not my phone' }), false)).toBe('Denied Pixel phone · by another window (not my phone)')
  })
  test('answered elsewhere (the devices page) collapses the card into a line; our own answer does not repeat', () => {
    const shown = new Map([[req().id, req()]])
    const ended = card.endedElsewhere(shown, [], [req({ status: 'approved', decidedAt: NOW + 5 })], new Set())
    expect(ended).toEqual([{ id: req().id, line: 'Allowed Pixel phone · by another window' }])
    expect(card.endedElsewhere(shown, [], [req({ status: 'approved' })], new Set([req().id]))).toEqual([])
    expect(card.endedElsewhere(shown, [req()], [], new Set())).toEqual([])
    // Gone with no record: it expired.
    expect(card.endedElsewhere(shown, [], [], new Set())[0]!.line).toContain('expired')
  })
})

describe('a double press', () => {
  test('sends once, and a failure frees the card to try again', async () => {
    const calls: string[] = []
    let release: () => void = () => {}
    const gate = new Promise<void>(r => { release = r })
    const d = card.createDecider(async (id, v, reason) => { calls.push(`${v}:${id}:${reason}`); await gate })
    const first = d.decide('x', 'allow', ' fine ')
    expect(await d.decide('x', 'allow', '')).toBe('ignored')
    expect(await d.decide('x', 'deny', '')).toBe('ignored')
    release()
    expect(await first).toBe('sent')
    expect(await d.decide('x', 'allow', '')).toBe('ignored')
    expect(calls).toEqual(['allow:x:fine'])
    const flaky = card.createDecider(async () => { throw new Error('refused') })
    await expect(flaky.decide('y', 'allow', '')).rejects.toThrow('refused')
    await expect(flaky.decide('y', 'allow', '')).rejects.toThrow('refused')
  })
})

describe('the Allow button and the polling', () => {
  test('Allow says the level it grants, and that is the daemon default', async () => {
    const { DEFAULT_DEVICE_SCOPE } = await import('../src/lib/access/scope-policy.ts')
    expect(DEFAULT_DEVICE_SCOPE).toBe('no-terminal')
    expect(card.allowLabel()).toBe('Allow (no terminal)')
  })
  test('polls slowly, and only while this chat could show a card', () => {
    expect(card.DEVICE_POLL_MS).toBeGreaterThanOrEqual(10_000)
    expect(card.shouldPollDevices('helperbot', undefined, false, false)).toBe(true) // the first read finds out
    expect(card.shouldPollDevices('helperbot', 'helperbot', true, false)).toBe(true) // the approver
    expect(card.shouldPollDevices('otherbot', 'helperbot', true, false)).toBe(false) // another agent's chat
    expect(card.shouldPollDevices('otherbot', undefined, true, false)).toBe(false) // nobody is the approver
    expect(card.shouldPollDevices('helperbot', 'helperbot', true, true)).toBe(false) // a 403 stops it for good
    expect(card.shouldPollDevices('helperbot', undefined, false, true)).toBe(false)
    expect(card.shouldPollDevices('', 'helperbot', true, false)).toBe(false)
  })
})

describe('the routes the buttons call', () => {
  const dirs: string[] = []
  afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })
  const setup = async () => {
    const h = await mkdtemp(join(tmpdir(), 'sya-devcard-')); dirs.push(h)
    const aDir = authDir(h)
    await mkdir(aDir, { recursive: true })
    await updateAuth(aDir, async s => ({ ...s, enforce: true, profile: 'locked', pinHash: await hashPassword('482917') }))
    const store = createDeviceRequestStore(aDir)
    const mails: string[] = []
    const base = botNotifier('helperbot', { seeyouraiHome: h, port: 1, log: () => {} })
    const notifier = { ...base, notifyOutcome: async (r: Parameters<NonNullable<typeof base.notifyOutcome>>[0], v: 'approved' | 'denied') => { mails.push(deviceOutcomeMail(r, v).body); return { delivered: true, detail: 'x' } } }
    const deps = { authDirPath: aDir, store, notifier, throttle: createThrottle(), polls: { check: () => ({ ok: true }) }, peerIp: '100.64.0.7', secure: false, now: () => NOW } as unknown as Parameters<typeof deviceRoutes>[3]
    const make = async (ip: string) => {
      const m = await store.request({ ip, name: 'Pixel phone', device: 'Pixel phone · Chrome on Android', shortSignIn: null }, NOW)
      if (m.kind !== 'created') throw new Error('expected created')
      return m.request.id
    }
    return { store, deps, make, mails }
  }
  const ctx = (scope: SessionScope): RouteCtx => ({ access: 'full', via: 'session', signIn: true, scope, peerIp: '100.64.0.7' })
  const post = async (path: string, body: unknown, scope: SessionScope, deps: Parameters<typeof deviceRoutes>[3]) => (await deviceRoutes(
    new Request(`http://127.0.0.1:4300${path}`, { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:4300' }, body: JSON.stringify(body) }),
    new URL(`http://127.0.0.1:4300${path}`), ctx(scope), deps))!

  test('Allow approves, Deny denies and keeps the reason; the agent is told the outcome by mail', async () => {
    const { store, deps, make, mails } = await setup()
    const a = await make('192.0.2.11'), b = await make('192.0.2.12')
    expect((await post('/api/devices/approve', { id: a }, 'owner', deps)).status).toBe(200)
    expect((await post('/api/devices/deny', { id: b, reason: 'not\nmy phone' }, 'owner', deps)).status).toBe(200)
    const list = await store.list(NOW)
    expect(list.find(r => r.id === a)!.status).toBe('approved')
    const denied = list.find(r => r.id === b)!
    expect([denied.status, denied.reason]).toEqual(['denied', 'not my phone'])
    await Promise.resolve()
    expect(mails.length).toBe(2)
    expect(mails[0]).toContain('ALLOWED')
    expect(mails[1]).toContain('DENIED')
    expect(mails[1]).toContain('not my phone')
    expect(mails[1]).toContain('Do not ask your human about it again')
  })
  test('a lower sign-in than Owner is refused, and the request stays waiting', async () => {
    const { store, deps, make } = await setup()
    const id = await make('192.0.2.11')
    for (const scope of ['full', 'no-terminal', 'chat'] as const) {
      for (const path of ['/api/devices/approve', '/api/devices/deny']) {
        const r = await post(path, { id }, scope, deps)
        expect([scope, path, r.status, ((await r.json()) as { reason?: string }).reason]).toEqual([scope, path, 403, 'owner-only'])
      }
    }
    expect((await store.list(NOW)).find(r => r.id === id)!.status).toBe('pending')
  })
  test('answered elsewhere first: the second answer is a 409 and nothing changes', async () => {
    const { store, deps, make } = await setup()
    const id = await make('192.0.2.11')
    expect((await post('/api/devices/deny', { id }, 'owner', deps)).status).toBe(200)
    const again = await post('/api/devices/approve', { id }, 'owner', deps)
    expect(again.status).toBe(409)
    expect((await store.list(NOW)).find(r => r.id === id)!.status).toBe('denied')
  })
  test('the chat read gives only requests and does not touch the auth store', async () => {
    const { store, deps, make } = await setup()
    await make('192.0.2.11')
    // A legacy device session (no device record yet): the full read upgrades it, the light read must not.
    const aDir = (deps as unknown as { authDirPath: string }).authDirPath
    await updateAuth(aDir, async s => ({ ...s, sessions: { ...s.sessions, legacy: { createdAt: NOW, expiresAt: NOW + 3_600_000, label: 'old', kind: 'device' } } }))
    const before = await Bun.file(join(aDir, 'auth.json')).text().catch(() => null)
    const get = async (q: string) => (await deviceRoutes(new Request(`http://127.0.0.1:4300/api/devices${q}`, { headers: { host: '127.0.0.1:4300' } }), new URL(`http://127.0.0.1:4300/api/devices${q}`), ctx('owner'), deps))!
    const light = (await (await get('?requests=1')).json()) as Record<string, unknown>
    expect(Object.keys(light).sort()).toEqual(['notifier', 'pending', 'recent'])
    expect((light.notifier as { bot?: string }).bot).toBe('helperbot')
    expect((light.pending as unknown[]).length).toBe(1)
    const { loadAuth } = await import('../src/lib/access/auth-store.ts')
    expect((await loadAuth(aDir)).sessions.legacy!.deviceId).toBeUndefined()
    if (before !== null) expect(await Bun.file(join(aDir, 'auth.json')).text()).toBe(before)
    await get('') // control: the full read does upgrade it, so the check above can fail
    expect((await loadAuth(aDir)).sessions.legacy!.deviceId).toBeDefined()
    await store.list(NOW)
  })
})
