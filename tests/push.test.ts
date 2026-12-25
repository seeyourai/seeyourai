// Web Push, daemon side (notifications/push.ts, push-routes.ts) and the page's rules (ui/push-setting.ts).
// No network and no sleeping: the sender and the chat feed are stand-ins, the keys are made here.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createECDH } from 'node:crypto'
import { readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as webpush from 'web-push'
import type { ChatFeed, FeedItem, FeedPage } from '../src/chat/feed.ts'
import { createPush, createPushStore, loadOrCreateVapid, MAX_SUBSCRIPTIONS, parseSubscription, pushFor, vapidFromEcdh, type PushSender, type PushSubscription } from '../src/notifications/push.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { autoSubscribeDue, isInstalled, keyBytes, pushOffer, pushSupport, type PushFacts } from '../src/ui/push-setting.ts'
import { mkdtemp } from './tmp'

let home = ''
let n = 0
beforeAll(async () => { home = await mkdtemp(join(tmpdir(), 'push-')) })
afterAll(() => rm(home, { recursive: true, force: true }))
const fresh = () => join(home, `d${++n}`)

const sub = (name: string): PushSubscription => ({ endpoint: `https://push.example.com/send/${name}`, keys: { p256dh: `p-${name}`, auth: `a-${name}` } })
const item = (o: Partial<FeedItem> = {}): FeedItem => ({ seq: 1, bot: 'helperbot', botLabel: 'helperbot', thread: 'main', id: 'm1', ts: '2026-12-02T10:00:00Z', text: 'The report is ready.', ...o })

/** A feed whose reads the test answers one at a time. */
function fakeFeed() {
  const waiting: { resolve(p: FeedPage): void; reject(e: Error): void; signal?: AbortSignal; cursor: string | null }[] = []
  const feed: ChatFeed = {
    read: q => new Promise((resolve, reject) => {
      waiting.push({ resolve, reject, signal: q.signal, cursor: q.cursor ?? null })
      q.signal?.addEventListener('abort', () => resolve({ cursor: 'x.0', items: [] }))
    }),
    scan: async () => {}, stats: () => ({ running: true, bots: 0, files: 0, items: 0, waiting: waiting.length }), stop() {},
  }
  return { feed, waiting }
}
const tick = () => new Promise<void>(r => queueMicrotask(r)).then(() => new Promise<void>(r => queueMicrotask(r)))
async function settle() { for (let i = 0; i < 10; i++) await tick() }

describe('the key pair', () => {
  test('made once, kept private, and read back the same', async () => {
    const dir = fresh()
    const a = loadOrCreateVapid(dir)
    const b = loadOrCreateVapid(dir)
    expect(b).toEqual(a)
    expect(a.publicKey.length).toBeGreaterThan(60)
    expect(a.privateKey).not.toBe(a.publicKey)
    expect((await stat(join(dir, 'vapid.json'))).mode & 0o777).toBe(0o600)
    // The pair is a real VAPID pair: the library can sign with it.
    expect(() => webpush.getVapidHeaders('https://push.example.com', 'https://seeyour.ai', a.publicKey, a.privateKey, 'aes128gcm')).not.toThrow()
  })
})

describe('keys with a leading zero byte', () => {
  const zeroLead = Buffer.concat([Buffer.alloc(1), Buffer.alloc(31, 7)])
  test('a freshly made private key is always 32 bytes, even when Node hands back 31', () => {
    const e = createECDH('prime256v1')
    e.setPrivateKey(zeroLead)
    const k = vapidFromEcdh({ getPublicKey: () => e.getPublicKey(), getPrivateKey: () => zeroLead.subarray(1) })
    expect(Buffer.from(k.privateKey, 'base64url')).toEqual(zeroLead)
    expect(() => webpush.getVapidHeaders('https://push.example.com', 'https://seeyour.ai', k.publicKey, k.privateKey, 'aes128gcm')).not.toThrow()
  })
  test('an already stored short key is padded on read, still the same key, and the file is fixed', () => {
    const dir = fresh()
    const ecdh = createECDH('prime256v1')
    ecdh.setPrivateKey(zeroLead)
    const short = zeroLead.subarray(1)
    const stored = { publicKey: ecdh.getPublicKey().toString('base64url'), privateKey: short.toString('base64url') }
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'vapid.json'), JSON.stringify(stored))
    expect(() => webpush.getVapidHeaders('https://push.example.com', 'https://seeyour.ai', stored.publicKey, stored.privateKey, 'aes128gcm')).toThrow()
    const got = loadOrCreateVapid(dir)
    expect(got.publicKey).toBe(stored.publicKey)
    expect(Buffer.from(got.privateKey, 'base64url')).toEqual(zeroLead)
    expect(() => webpush.getVapidHeaders('https://push.example.com', 'https://seeyour.ai', got.publicKey, got.privateKey, 'aes128gcm')).not.toThrow()
    expect(JSON.parse(readFileSync(join(dir, 'vapid.json'), 'utf8')).privateKey).toBe(got.privateKey)
  })
  test('a stored pair with a wrong-sized public key is made again', () => {
    const dir = fresh()
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'vapid.json'), JSON.stringify({ publicKey: 'AAAA', privateKey: 'BBBB' }))
    const got = loadOrCreateVapid(dir)
    expect(Buffer.from(got.publicKey, 'base64url').length).toBe(65)
  })
})

describe('the real sender (library), without the network', () => {
  test('a reply is encrypted for a browser key and signed with this install\'s VAPID key', async () => {
    const { createECDH, randomBytes } = await import('node:crypto')
    const browser = createECDH('prime256v1')
    browser.generateKeys()
    const subscription = { endpoint: 'https://push.example.com/send/abc', keys: { p256dh: browser.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } }
    const v = loadOrCreateVapid(fresh())
    const req = await webpush.generateRequestDetails(subscription, JSON.stringify({ title: 'helperbot' }), { vapidDetails: { subject: 'https://seeyour.ai', publicKey: v.publicKey, privateKey: v.privateKey }, TTL: 60 })
    expect(req.endpoint).toBe(subscription.endpoint)
    expect(String(req.headers.Authorization ?? req.headers.authorization)).toContain('vapid')
    expect(req.body!.length).toBeGreaterThan(20)
  })
})

describe('the subscription store', () => {
  test('adds, replaces by endpoint, removes, and remembers across a restart', async () => {
    const dir = fresh()
    const s = createPushStore(dir)
    expect(s.list()).toEqual([])
    expect(s.add(sub('a'))).toBe(true)
    expect(s.add(sub('b'))).toBe(true)
    expect(s.add({ ...sub('a'), keys: { p256dh: 'new', auth: 'new' } })).toBe(true)
    expect(s.list().map(x => x.keys.p256dh)).toEqual(['new', 'p-b'])
    expect((await stat(join(dir, 'subscriptions.json'))).mode & 0o777).toBe(0o600)
    expect(createPushStore(dir).list()).toHaveLength(2)
    expect(s.remove(sub('a').endpoint)).toBe(true)
    expect(s.remove(sub('a').endpoint)).toBe(false)
    expect(createPushStore(dir).list().map(x => x.endpoint)).toEqual([sub('b').endpoint])
  })
  test('a full store takes no new device, but still updates one it has', () => {
    const s = createPushStore(fresh())
    for (let i = 0; i < MAX_SUBSCRIPTIONS; i++) expect(s.add(sub(`d${i}`))).toBe(true)
    expect(s.add(sub('one-too-many'))).toBe(false)
    expect(s.add(sub('d3'))).toBe(true)
  })
  test('only a whole subscription over https is taken', () => {
    expect(parseSubscription(sub('a'))).toEqual(sub('a'))
    expect(parseSubscription({ endpoint: 'http://push.example.com/x', keys: { p256dh: 'p', auth: 'a' } })).toBeNull()
    expect(parseSubscription({ endpoint: 'not a url', keys: { p256dh: 'p', auth: 'a' } })).toBeNull()
    expect(parseSubscription({ endpoint: 'https://push.example.com/x', keys: { p256dh: 'p' } })).toBeNull()
    expect(parseSubscription({ endpoint: 'https://push.example.com/x' })).toBeNull()
    expect(parseSubscription(null)).toBeNull()
  })
})

describe('what a notification says', () => {
  test('the bot, the start of the reply, and where tapping goes', () => {
    expect(pushFor(item({ thread: 'i-0a1b2c3d', threadLabel: 'Plan the trip', href: '/bot/helperbot/clone/i-0a1b2c3d' }))).toMatchObject({ title: 'helperbot: Plan the trip', url: '/bot/helperbot/clone/i-0a1b2c3d' })
    expect(pushFor(item())).toEqual({ title: 'helperbot', body: 'The report is ready.', bot: 'helperbot', thread: 'main', id: 'm1', ts: '2026-12-02T10:00:00Z', url: '/talk?bot=helperbot' })
    const long = pushFor(item({ text: `${'word '.repeat(80)}` }))!
    expect(long.body.length).toBeLessThanOrEqual(140)
    expect(long.body.endsWith('…')).toBe(true)
    expect(pushFor(item({ text: 'one\n\n  two' }))!.body).toBe('one two')
  })
  test('a picture or a file alone still says something; nothing at all says nothing', () => {
    expect(pushFor(item({ text: '', attachment: 'image' }))!.body).toBe('Sent a picture')
    expect(pushFor(item({ text: '', attachment: 'file' }))!.body).toBe('Sent a file')
    expect(pushFor(item({ text: '' }))).toBeNull()
  })
})

describe('who is pushed to, and who is dropped', () => {
  function service(statusFor: (s: PushSubscription) => number) {
    const sent: { endpoint: string; payload: string }[] = []
    const send: PushSender = async (s, payload) => { sent.push({ endpoint: s.endpoint, payload }); return { status: statusFor(s) } }
    const logs: string[] = []
    const { feed, waiting } = fakeFeed()
    const dir = fresh()
    const push = createPush({ dir, feed, send, makeKeys: () => webpush.generateVAPIDKeys(), log: l => logs.push(l) })
    return { push, sent, logs, waiting, dir }
  }

  test('every subscribed device gets a reply, once', async () => {
    const t = service(() => 201)
    t.push.subscribe(sub('a')); t.push.subscribe(sub('b'))
    await t.push.deliver(item())
    expect(t.sent.map(s => s.endpoint).sort()).toEqual([sub('a').endpoint, sub('b').endpoint])
    expect(JSON.parse(t.sent[0]!.payload).body).toBe('The report is ready.')
    t.push.stop()
  })

  test('a device the push service says is gone (410, 404) is dropped; others stay; a failure is kept', async () => {
    const t = service(s => (s.endpoint.endsWith('/gone') ? 410 : s.endpoint.endsWith('/missing') ? 404 : s.endpoint.endsWith('/down') ? 503 : 201))
    for (const x of ['gone', 'missing', 'down', 'fine']) t.push.subscribe(sub(x))
    await t.push.deliver(item())
    expect(createPushStore(t.dir).list().map(s => s.endpoint.split('/').pop()).sort()).toEqual(['down', 'fine'])
    expect(t.logs.some(l => l.includes('503'))).toBe(true)
    t.push.stop()
  })

  test('a sender that throws loses nobody and breaks nothing', async () => {
    const { feed } = fakeFeed()
    const push = createPush({ dir: fresh(), feed, send: async () => { throw new Error('offline') }, makeKeys: () => webpush.generateVAPIDKeys() })
    push.subscribe(sub('a'))
    await push.deliver(item())
    expect(push.count()).toBe(1)
    push.stop()
  })

  test('the pump reads the feed while someone is subscribed, pushes its replies, and stops with the last device', async () => {
    const t = service(() => 201)
    expect(t.waiting).toHaveLength(0) // nobody subscribed: nothing reads
    t.push.subscribe(sub('a'))
    await settle()
    expect(t.waiting).toHaveLength(1)
    // The first read answers at once with a cursor and no history: nothing is pushed for it.
    t.waiting[0]!.resolve({ cursor: 'e.1', items: [item({ id: 'old' })], reset: true })
    await settle()
    expect(t.sent).toHaveLength(0)
    expect(t.waiting).toHaveLength(2)
    expect(t.waiting[1]!.cursor).toBe('e.1')
    t.waiting[1]!.resolve({ cursor: 'e.2', items: [item({ id: 'new', text: 'Done.' })] })
    await settle()
    expect(t.sent.map(s => JSON.parse(s.payload).id)).toEqual(['new'])
    expect(t.waiting).toHaveLength(3)
    expect(t.push.unsubscribe(sub('a').endpoint)).toBe(true)
    await settle()
    expect(t.waiting[2]!.signal!.aborted).toBe(true)
    expect(t.waiting).toHaveLength(3) // and it did not ask again
  })

  test('a feed that fails is asked again later, not given up on', async () => {
    const later: (() => void)[] = []
    const { feed, waiting } = fakeFeed()
    const push = createPush({ dir: fresh(), feed, send: async () => ({ status: 201 }), makeKeys: () => webpush.generateVAPIDKeys(), later: fn => later.push(fn), log: () => {} })
    push.subscribe(sub('a'))
    await settle()
    waiting[0]!.reject(new Error('boom'))
    await settle()
    expect(later).toHaveLength(1)
    later[0]!()
    await settle()
    expect(waiting).toHaveLength(2)
    push.stop()
  })

  test('the daemon starts the pump for devices stored before a restart', async () => {
    const dir = fresh()
    createPushStore(dir).add(sub('kept'))
    const { feed, waiting } = fakeFeed()
    const push = createPush({ dir, feed, send: async () => ({ status: 201 }) })
    push.start()
    await settle()
    expect(waiting).toHaveLength(1)
    push.stop()
  })
})

describe('the routes', () => {
  const ORIGIN = 'http://127.0.0.1'
  const call = (route: ReturnType<typeof webRoute>, path: string, init?: RequestInit, ctx?: Parameters<ReturnType<typeof webRoute>>[1]) =>
    route(new Request(ORIGIN + path, init), ctx)
  const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  /** A browser the owner signed in: what subscribe and unsubscribe ask for. */
  const owner = { access: 'full', via: 'session', signIn: true } as Parameters<ReturnType<typeof webRoute>>[1]
  function setup() {
    const { feed } = fakeFeed()
    const dir = fresh()
    const push = createPush({ dir: join(dir, 'push'), feed, send: async () => ({ status: 201 }), makeKeys: () => webpush.generateVAPIDKeys() })
    const route = webRoute({ port: 0, seeyouraiHome: dir, hasSession: async () => false, chatFeed: feed, push })
    return { push, route }
  }

  test('the key, subscribe and unsubscribe', async () => {
    const { push, route } = setup()
    const k = (await (await call(route, '/api/push/key'))!.json()) as { publicKey: string }
    expect(k.publicKey).toBe(push.publicKey())
    const ok = await call(route, '/api/push/subscribe', json({ subscription: sub('a') }), owner)
    expect(ok!.status).toBe(200)
    expect(push.count()).toBe(1)
    const gone = await call(route, '/api/push/unsubscribe', json({ endpoint: sub('a').endpoint }), owner)
    expect(await gone!.json()).toEqual({ ok: true, removed: true })
    expect(push.count()).toBe(0)
    push.stop()
  })

  test('bad input is refused: a plain-http endpoint, no JSON content type, wrong method', async () => {
    const { push, route } = setup()
    expect((await call(route, '/api/push/subscribe', json({ subscription: { ...sub('a'), endpoint: 'http://x.example.com/y' } }), owner))!.status).toBe(400)
    expect((await call(route, '/api/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub('a') }) }, owner))!.status).toBe(415)
    expect((await call(route, '/api/push/subscribe'))!.status).toBe(405)
    expect((await call(route, '/api/push/key', { method: 'POST' }))!.status).toBe(405)
    expect((await call(route, '/api/push/unsubscribe', json({}), owner))!.status).toBe(400)
    expect(push.count()).toBe(0)
  })

  test('a device without full access gets none of it', async () => {
    const { push, route } = setup()
    for (const access of ['login', 'watch'] as const) {
      const ctx = { access } as unknown as Parameters<typeof route>[1]
      expect((await call(route, '/api/push/key', undefined, ctx))!.status).toBe(403)
      expect((await call(route, '/api/push/subscribe', json({ subscription: sub('a') }), ctx))!.status).toBe(403)
    }
    expect(push.count()).toBe(0)
  })

  test('subscribe and unsubscribe need a signed-in browser: not a program here (a bot), the network alone, another computer', async () => {
    const { push, route } = setup()
    const notOwner = [
      { access: 'full', via: 'loopback', signIn: true },
      { access: 'full', via: 'perimeter', signIn: false },
      { access: 'full', via: 'host', signIn: true },
      { access: 'full', via: 'loopback', signIn: true, profile: 'locked' },
      {},
    ] as Parameters<typeof route>[1][]
    for (const ctx of notOwner) {
      const r = await call(route, '/api/push/subscribe', json({ subscription: sub('evil') }), ctx)
      expect(r!.status).toBe(403)
      expect(((await r!.json()) as { reason?: string }).reason).toBe('owner-only')
    }
    expect(push.count()).toBe(0)
    // The key is still there for any device with full access (a page asks for it before it subscribes).
    expect((await call(route, '/api/push/key', undefined, notOwner[0]))!.status).toBe(200)
    // A bot cannot take the owner's device off either.
    await call(route, '/api/push/subscribe', json({ subscription: sub('a') }), owner)
    for (const ctx of notOwner) expect((await call(route, '/api/push/unsubscribe', json({ endpoint: sub('a').endpoint }), ctx))!.status).toBe(403)
    expect(push.count()).toBe(1)
    // Signed in with sign-in off (Home): a session is still the owner's.
    expect((await call(route, '/api/push/unsubscribe', json({ endpoint: sub('a').endpoint }), { access: 'full', via: 'session', signIn: false }))!.status).toBe(200)
    expect(push.count()).toBe(0)
    push.stop()
  })

  test('the private key is never in an answer or in what is stored with the subscriptions', async () => {
    const { push, route } = setup()
    await call(route, '/api/push/subscribe', json({ subscription: sub('a') }), owner)
    const body = await (await call(route, '/api/push/key'))!.text()
    const priv = JSON.parse(await readFile(join(home, `d${n}`, 'push', 'vapid.json'), 'utf8')).privateKey as string
    expect(body).not.toContain(priv)
    push.stop()
  })
})

describe('what this device can do', () => {
  const ok = { isSecureContext: true, hasServiceWorker: true, hasPushManager: true, hasNotification: true, permission: 'default' as const }
  test('plain http says push needs the https address', () => {
    const s = pushSupport({ ...ok, isSecureContext: false })
    expect(s.ok).toBe(false)
    expect(!s.ok && s.why).toBe('insecure')
    expect(!s.ok && s.hint).toContain('https')
  })
  test('a browser without push, a blocked site, and the working case', () => {
    expect(pushSupport({ ...ok, hasPushManager: false })).toMatchObject({ ok: false, why: 'unsupported' })
    expect(pushSupport({ ...ok, hasNotification: false })).toMatchObject({ ok: false, why: 'unsupported' })
    expect(pushSupport({ ...ok, permission: 'denied' })).toMatchObject({ ok: false, why: 'blocked' })
    expect(pushSupport(ok)).toEqual({ ok: true })
    expect(pushSupport({ ...ok, permission: 'granted' })).toEqual({ ok: true })
  })
  test('the public key becomes the bytes the browser wants', () => {
    const { publicKey } = webpush.generateVAPIDKeys()
    const b = keyBytes(publicKey)
    expect(b.length).toBe(65)
    expect(b[0]).toBe(4)
  })
})

describe('on by default, offered only in the installed app', () => {
  const facts: PushFacts = { support: { ok: true }, permission: 'default', subscribed: false, optedOut: false, inApp: false, installed: true }
  const offer = (o: Partial<PushFacts & { dismissed: boolean }> = {}) => pushOffer({ ...facts, dismissed: false, ...o })

  test('installed app (standalone, window controls overlay, minimal ui, iOS home screen) vs a browser tab', () => {
    const only = (mode: string) => (q: string) => q === `(display-mode: ${mode})`
    expect(isInstalled(only('standalone'))).toBe(true)
    expect(isInstalled(only('window-controls-overlay'))).toBe(true)
    expect(isInstalled(only('minimal-ui'))).toBe(true)
    expect(isInstalled(() => false, true)).toBe(true)
    expect(isInstalled(only('browser'))).toBe(false)
    expect(isInstalled(() => false, undefined)).toBe(false)
  })

  test('the Home offer: in the installed app, not yet asked → shown; in a browser tab → never', () => {
    expect(offer()).toBe(true)
    expect(offer({ installed: false })).toBe(false)
  })

  test('no offer once answered, subscribed, turned off, dismissed, unsupported, or in the Android app', () => {
    expect(offer({ permission: 'granted' })).toBe(false)
    expect(offer({ permission: 'denied', support: { ok: false, why: 'blocked', hint: '' } })).toBe(false)
    expect(offer({ subscribed: true })).toBe(false)
    expect(offer({ optedOut: true })).toBe(false)
    expect(offer({ dismissed: true })).toBe(false)
    expect(offer({ support: { ok: false, why: 'insecure', hint: '' } })).toBe(false)
    expect(offer({ inApp: true })).toBe(false)
  })

  test('allowed already and not subscribed: subscribed by itself, without a prompt, in a tab too; never after the person turned it off', () => {
    const due = (o: Partial<PushFacts> = {}) => autoSubscribeDue({ ...facts, permission: 'granted', ...o })
    expect(due()).toBe(true)
    expect(due({ installed: false })).toBe(true)
    expect(due({ optedOut: true })).toBe(false)
    expect(due({ subscribed: true })).toBe(false)
    expect(due({ permission: 'default' })).toBe(false) // never asks: that takes a tap
    expect(due({ inApp: true })).toBe(false)
  })
})

describe('prompt notices go only to a session that may answer, checked when they are sent', () => {
  const base = { seq: 1, bot: 'helperbot', botLabel: 'Helper', thread: 'voice', ts: '2026-12-02T10:00:00Z', pid: '0123456789abcdef0123456789abcdef', href: '/talk?bot=helperbot' }
  const open = { ...base, id: 'permission:p', kind: 'permission' as const, tool: 'Bash', text: 'ls -la', priority: 'urgent' as const }
  const closed = { ...base, id: 'permission-closed:p', kind: 'permission-closed' as const, text: '', priority: 'urgent' as const }
  type Now = { live: boolean; answers: boolean }
  function rig(table: Record<string, Now>) {
    const calls: { endpoint: string; urgency?: string; payload: string }[] = []
    const { feed } = fakeFeed()
    const dir = fresh()
    const push = createPush({ dir, feed, send: async (s, payload, o) => { calls.push({ endpoint: s.endpoint, urgency: o?.urgency, payload }); return { status: 201 } }, makeKeys: () => webpush.generateVAPIDKeys(), sessions: async k => table[k] ?? { live: false, answers: false } })
    return { push, calls, dir, table }
  }
  const to = (calls: { endpoint: string }[]) => calls.map(c => c.endpoint.split('/').pop()).sort()

  test('Full and Owner sessions get it; Chat, No Terminal, a revoked session and an old subscription with no session do not', async () => {
    const t = rig({ full: { live: true, answers: true }, chat: { live: true, answers: false }, noterm: { live: true, answers: false } })
    t.push.subscribe(sub('full'), null, 'full'); t.push.subscribe(sub('chat'), null, 'chat'); t.push.subscribe(sub('noterm'), null, 'noterm')
    t.push.subscribe(sub('revoked'), null, 'gone'); t.push.subscribe(sub('old'))
    await t.push.deliver(open)
    expect(to(t.calls)).toEqual(['full'])
    expect(JSON.parse(t.calls[0]!.payload)).toMatchObject({ title: 'Helper wants to use Bash', body: 'ls -la', tag: `perm-${base.pid}`, kind: 'permission' })
    expect(t.calls[0]!.urgency).toBe('high')
    t.push.stop()
  })

  test('a reply still reaches Chat and old subscriptions; a subscription of a session that ended is dropped', async () => {
    const t = rig({ chat: { live: true, answers: false } })
    t.push.subscribe(sub('chat'), null, 'chat'); t.push.subscribe(sub('revoked'), null, 'gone'); t.push.subscribe(sub('old'))
    await t.push.deliver(item())
    expect(to(t.calls)).toEqual(['chat', 'old'])
    expect(createPushStore(t.dir).list().map(s => s.endpoint.split('/').pop()).sort()).toEqual(['chat', 'old'])
    t.push.stop()
  })

  test('a session lowered after it subscribed stops getting prompts at the next one (nothing was stored about its level)', async () => {
    const t = rig({ s1: { live: true, answers: true } })
    t.push.subscribe(sub('a'), null, 's1')
    await t.push.deliver(open)
    t.table.s1 = { live: true, answers: false }
    await t.push.deliver({ ...open, id: 'permission:q', pid: 'fedcba9876543210fedcba9876543210' })
    expect(t.calls).toHaveLength(1)
    t.push.stop()
  })

  test('a device lowered after it was told still gets the closing; an ended session does not', async () => {
    const t = rig({ s1: { live: true, answers: true }, s2: { live: true, answers: true } })
    t.push.subscribe(sub('a'), null, 's1'); t.push.subscribe(sub('b'), null, 's2')
    await t.push.deliver(open)
    t.table.s1 = { live: true, answers: false }
    t.table.s2 = { live: false, answers: false }
    t.calls.length = 0
    await t.push.deliver(closed)
    expect(to(t.calls)).toEqual(['a'])
    expect(JSON.parse(t.calls[0]!.payload)).toMatchObject({ kind: 'permission-closed', tag: `perm-${base.pid}` })
    t.push.stop()
  })

  test('without a way to check sessions no prompt is sent anywhere', async () => {
    const { feed } = fakeFeed()
    const calls: string[] = []
    const push = createPush({ dir: fresh(), feed, send: async s => { calls.push(s.endpoint); return { status: 201 } }, makeKeys: () => webpush.generateVAPIDKeys() })
    push.subscribe(sub('a'), null, 'whoever')
    await push.deliver(open)
    expect(calls).toEqual([])
    push.stop()
  })

  test('the closing goes only to the devices that were sent the prompt, once; none if it was sent to nobody', async () => {
    const t = rig({ a: { live: true, answers: true }, b: { live: true, answers: false } })
    t.push.subscribe(sub('a'), null, 'a'); t.push.subscribe(sub('b'), null, 'b')
    await t.push.deliver(closed) // never sent: nothing to take away
    expect(t.calls).toHaveLength(0)
    await t.push.deliver(open)
    await t.push.deliver(closed)
    expect(t.calls.map(c => [c.endpoint.split('/').pop(), JSON.parse(c.payload).kind, c.urgency])).toEqual([['a', 'permission', 'high'], ['a', 'permission-closed', 'normal']])
    expect(JSON.parse(t.calls[1]!.payload)).toMatchObject({ tag: `perm-${base.pid}`, body: '' })
    await t.push.deliver(closed)
    expect(t.calls).toHaveLength(2)
    t.push.stop()
  })

  test('the pump reads the feed with prompt notices asked for', async () => {
    const asked: (boolean | undefined)[] = []
    const feed = { read: async (q: { kinds?: boolean }) => { asked.push(q.kinds); return new Promise<never>(() => {}) }, scan: async () => {}, stats: () => ({}) as never, stop() {} } as never
    const push = createPush({ dir: fresh(), feed, send: async () => ({ status: 201 }), makeKeys: () => webpush.generateVAPIDKeys() })
    push.subscribe(sub('a'), null, 's')
    await settle()
    expect(asked).toEqual([true])
    push.stop()
  })

  test('a notice counts only what a push service took: offline is nobody, so the sender tries again', async () => {
    let answer = async (_: PushSubscription): Promise<{ status: number }> => { throw new Error('offline') }
    const push = createPush({ dir: fresh(), feed: { page: async () => ({ items: [], cursor: '' }) } as never, send: s => answer(s), makeKeys: () => webpush.generateVAPIDKeys(), log: () => {}, later: () => {} })
    for (const n of ['a', 'b', 'c']) push.subscribe(sub(n), 'h1')
    const tell = () => push.notifyHandles(['h1'], { title: 't', body: 'b', url: '/' })
    expect(await tell()).toBe(0)
    answer = async s => ({ status: s.endpoint === sub('a').endpoint ? 201 : s.endpoint === sub('b').endpoint ? 500 : 410 })
    expect(await tell()).toBe(1)
    push.stop()
  })

  test('the session is stored with the subscription and read back, never taken from the browser', () => {
    const t = rig({})
    t.push.subscribe({ ...sub('a'), session: 'forged' } as never, null, 'real')
    expect(createPushStore(t.dir).list()[0]!.session).toBe('real')
    t.push.stop()
  })
})
