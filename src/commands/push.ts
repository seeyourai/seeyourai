// Web Push: a bot's reply reaches the owner's phone or browser even when the dashboard page is
// closed. Four small parts, each testable alone:
//
//   - the VAPID key pair, made once per install and kept in <home>/push/vapid.json (mode 0600). The
//     private key never leaves this process; the public key is what a browser subscribes with.
//   - the subscription store: one entry per device/browser, keyed by its push endpoint, kept in
//     <home>/push/subscriptions.json (mode 0600; an endpoint is a bearer URL, so it is kept private).
//   - the message: pushFor() turns one chat-feed item into what a notification shows, or nothing.
//     The feed carries only messages addressed to the person (a bot's own message in their chat
//     thread; never their own lines, a schedule's run, mail between bots or the harness's notices:
//     commands/chat-feed.ts), and only what the owner's per-bot setting lets through (on / urgent
//     only / off, commands/notify-settings.ts), the same as the Android app gets. A `low` message is
//     shown silently; an `urgent` one is sent with the push service's high urgency.
//   - the pump: while any device is subscribed it reads the chat feed (the same watcher the Android
//     app uses) and sends each message to every subscription. A subscription the push service calls
//     gone (404 or 410) is dropped.
//
// Whether to SHOW the notification is decided on the device, where the truth is (ui/sw.js): a
// page that is visible and showing that chat, or a call in progress, means no notification.
//
// The sender is a parameter (the real one is the `web-push` package: the encryption and the VAPID
// signing are its job, not ours), so a test sends nothing over the network.

import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createECDH } from 'node:crypto'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { talkHref } from '../ui/links.ts'
import type { ChatFeed, FeedItem } from './chat-feed.ts'
import type { MessagePriority } from './notify-settings.ts'

export interface PushSubscription {
  endpoint: string
  keys: { p256dh: string; auth: string }
  /** The session (lib/access/device-requests sessionHandle) that subscribed, so a notice can go to some devices and not others. */
  handle?: string
}

export interface PushMessage {
  title: string
  body: string
  bot: string
  thread: string
  id: string
  /** Where tapping it goes. */
  url: string
  /** What the bot marked it (absent = normal): `low` shows without a sound, `urgent` is sent ahead. */
  priority?: MessagePriority
}

/** The result of one send: the push service's HTTP status (0: could not be reached at all). */
export type PushSender = (sub: PushSubscription, payload: string, o?: { urgency: 'normal' | 'high' }) => Promise<{ status: number }>

export const MAX_SUBSCRIPTIONS = 50
const BODY_CHARS = 140
const ENDPOINT_MAX = 2048
const KEY_MAX = 256

// ---- VAPID

export interface VapidKeys { publicKey: string; privateKey: string }

/** A new P-256 pair as VAPID wants it (URL-safe base64: 65-byte public point, 32-byte private scalar). */
export function newVapidKeys(): VapidKeys {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return vapidFromEcdh(ecdh)
}

/** The pair an ECDH object holds, written with the private scalar padded to its full 32 bytes. */
export function vapidFromEcdh(e: { getPublicKey(): Uint8Array; getPrivateKey(): Uint8Array }): VapidKeys {
  return { publicKey: Buffer.from(e.getPublicKey()).toString('base64url'), privateKey: padScalar(e.getPrivateKey()).toString('base64url') }
}

/** A P-256 private scalar as exactly 32 bytes. Node drops leading zero bytes (about 1 key in 256), which the VAPID signer rejects. */
function padScalar(b: Uint8Array): Buffer {
  return Buffer.concat([Buffer.alloc(Math.max(0, 32 - b.length)), b])
}

/** A stored pair made right, or null if it cannot be. A short private key (the old leading-zero bug) is padded; a wrong-sized public key is unusable. */
export function repairedVapid(k: Partial<VapidKeys>): VapidKeys | null {
  if (typeof k.publicKey !== 'string' || typeof k.privateKey !== 'string' || !k.publicKey || !k.privateKey) return null
  const pub = Buffer.from(k.publicKey, 'base64url')
  const priv = Buffer.from(k.privateKey, 'base64url')
  if (pub.length !== 65 || pub[0] !== 4 || priv.length === 0 || priv.length > 32) return null
  return { publicKey: k.publicKey, privateKey: padScalar(priv).toString('base64url') }
}

/** This install's key pair: read (and repaired if an old short key), or made and kept the first time. */

export function loadOrCreateVapid(dir: string, make: () => VapidKeys = newVapidKeys): VapidKeys {
  const file = join(dir, 'vapid.json')
  try {
    const k = JSON.parse(readFileSync(file, 'utf8')) as Partial<VapidKeys>
    const ok = repairedVapid(k)
    if (ok) {
      if (ok.privateKey !== k.privateKey) writeFileAtomicSync(file, JSON.stringify(ok), { mode: 0o600 })
      return ok
    }
  } catch { /* none yet, or unreadable: made again */ }
  const keys = make()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileAtomicSync(file, JSON.stringify(keys), { mode: 0o600 })
  return keys
}

// ---- subscriptions

const sized = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= KEY_MAX

/** What a browser's `subscription.toJSON()` must look like, or null. Only https endpoints. */
/** `keepHandle` only for our own file: a handle sent by a browser is never believed. */
export function parseSubscription(v: unknown, keepHandle = false): PushSubscription | null {
  const s = v as { endpoint?: unknown; handle?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null
  if (!s || typeof s !== 'object' || typeof s.endpoint !== 'string' || !s.keys || typeof s.keys !== 'object') return null
  const { p256dh, auth } = s.keys
  if (!sized(p256dh) || !sized(auth)) return null
  if (s.endpoint.length > ENDPOINT_MAX) return null
  let u: URL
  try { u = new URL(s.endpoint) } catch { return null }
  if (u.protocol !== 'https:') return null
  return { endpoint: s.endpoint, keys: { p256dh, auth }, ...(keepHandle && typeof s.handle === 'string' && /^(?:[0-9a-f]{32}|s-[A-Za-z0-9]{1,16})$/.test(s.handle) ? { handle: s.handle } : {}) }
}

export interface PushStore {
  list(): PushSubscription[]
  /** Adds, or replaces the keys of the same endpoint. False when the store is full. */
  add(sub: PushSubscription): boolean
  remove(endpoint: string): boolean
}

export function createPushStore(dir: string): PushStore {
  const file = join(dir, 'subscriptions.json')
  let subs: PushSubscription[] | null = null
  const load = (): PushSubscription[] => {
    if (subs) return subs
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown
      subs = (Array.isArray(raw) ? raw : []).map(x => parseSubscription(x, true)).filter((s): s is PushSubscription => !!s)
    } catch { subs = [] }
    return subs
  }
  const save = () => {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileAtomicSync(file, JSON.stringify(subs), { mode: 0o600 })
  }
  return {
    list: () => [...load()],
    add(sub) {
      const all = load()
      const i = all.findIndex(s => s.endpoint === sub.endpoint)
      if (i < 0 && all.length >= MAX_SUBSCRIPTIONS) return false
      if (i >= 0) all[i] = sub; else all.push(sub)
      save()
      return true
    },
    remove(endpoint) {
      const all = load()
      const i = all.findIndex(s => s.endpoint === endpoint)
      if (i < 0) return false
      all.splice(i, 1)
      save()
      return true
    },
  }
}

// ---- the message

/** What the notification shows for one reply, or null for nothing to push. */
export function pushFor(item: FeedItem): PushMessage | null {
  if (!item.bot || !item.id) return null
  let body = item.text.replace(/\s+/g, ' ').trim()
  if (body.length > BODY_CHARS) body = `${body.slice(0, BODY_CHARS - 1)}…`
  if (!body) body = item.attachment === 'image' ? 'Sent a picture' : item.attachment ? 'Sent a file' : ''
  if (!body) return null
  return { title: item.botLabel || item.bot, body, bot: item.bot, thread: item.thread, id: item.id, url: talkHref(item.bot), ...(item.priority ? { priority: item.priority } : {}) }
}

// ---- the pump

export interface PushService {
  /** The public key a browser subscribes with. */
  publicKey(): string
  subscribe(sub: PushSubscription, handle?: string | null): boolean
  unsubscribe(endpoint: string): boolean
  count(): number
  /** Send a notice to the subscriptions made by these sessions (and no one else's). Returns how many were sent to. */
  notifyHandles(handles: readonly string[], msg: { title: string; body: string; url: string }): Promise<number>
  /** Send one reply to every subscription (what the pump does for each feed item). */
  deliver(item: FeedItem): Promise<void>
  /** Start reading the feed if anyone is subscribed (the daemon calls it at start). */
  start(): void
  stop(): void
}

export interface PushDeps {
  /** Where vapid.json and subscriptions.json live: <home>/push. */
  dir: string
  feed: ChatFeed
  send?: PushSender
  makeKeys?: () => VapidKeys
  log?: (line: string) => void
  /** Run `fn` after `ms` (the pump's retry after a failed feed read); injectable for tests. */
  later?: (fn: () => void, ms: number) => void
}

/** The VAPID `subject` a push service may use to reach the sender: this project's public site. */
export const VAPID_SUBJECT = 'https://seeyour.ai'
/** How long one feed read is held (a little under the feed's own longest). */
const PUMP_WAIT_MS = 200_000
const RETRY_MS = 10_000

export function createPush(d: PushDeps): PushService {
  const log = d.log ?? (() => {})
  const later = d.later ?? ((fn, ms) => { (setTimeout(fn, ms) as unknown as { unref?: () => void }).unref?.() })
  const store = createPushStore(d.dir)
  let keys: VapidKeys | null = null
  const vapid = () => (keys ??= loadOrCreateVapid(d.dir, d.makeKeys))
  const send: PushSender = d.send ?? (async (sub, payload, o) => {
    const v = vapid()
    try {
      // Loaded on first use: the library is paid for only by a daemon that has someone to push to.
      const webpush = await import('web-push')
      const r = await webpush.sendNotification(sub, payload, { vapidDetails: { subject: VAPID_SUBJECT, publicKey: v.publicKey, privateKey: v.privateKey }, TTL: 3600, urgency: o?.urgency ?? 'normal' })
      return { status: r.statusCode }
    } catch (e) {
      const status = (e as { statusCode?: unknown }).statusCode
      return { status: typeof status === 'number' ? status : 0 }
    }
  })

  let abort: AbortController | null = null

  async function deliver(item: FeedItem): Promise<void> {
    const msg = pushFor(item)
    if (!msg) return
    const payload = JSON.stringify(msg)
    const urgency = msg.priority === 'urgent' ? 'high' : 'normal'
    await Promise.all(store.list().map(async sub => {
      let status = 0
      try { status = (await send(sub, payload, { urgency })).status } catch { status = 0 }
      // The push service says this device is gone for good: forget it.
      if (status === 404 || status === 410) { store.remove(sub.endpoint); log('push: dropped a subscription the push service no longer knows') }
      else if (status < 200 || status >= 300) log(`push: a send answered ${status || 'no reply'}`)
    }))
    if (store.list().length === 0) stopPump()
  }

  /** Reads the feed until aborted; false if it ended on an error. */
  async function pump(signal: AbortSignal): Promise<boolean> {
    let cursor: string | null = null
    while (!signal.aborted) {
      try {
        const page = await d.feed.read({ cursor, waitMs: PUMP_WAIT_MS, signal })
        cursor = page.cursor
        if (signal.aborted) return true
        // A reset page is a backfill (none was asked for): nothing to push for it.
        if (!page.reset) for (const item of page.items) await deliver(item)
      } catch (e) {
        log(`push: feed: ${e instanceof Error ? e.message : String(e)}`)
        return false
      }
    }
    return true
  }

  function startPump(): void {
    if (abort || store.list().length === 0) return
    const a = (abort = new AbortController())
    void pump(a.signal).then(ok => {
      if (abort === a) abort = null
      if (!ok && !a.signal.aborted) later(startPump, RETRY_MS)
    })
  }
  function stopPump(): void { abort?.abort(); abort = null }

  return {
    publicKey: () => vapid().publicKey,
    async notifyHandles(handles, msg) {
      const want = new Set(handles)
      const subs = store.list().filter(x => x.handle !== undefined && want.has(x.handle))
      const payload = JSON.stringify({ ...msg, bot: '', thread: '', id: `notice-${Date.now()}` })
      await Promise.all(subs.map(async sub => {
        let status = 0
        try { status = (await send(sub, payload, { urgency: 'high' })).status } catch { status = 0 }
        if (status === 404 || status === 410) { store.remove(sub.endpoint); log('push: dropped a subscription the push service no longer knows') }
        else if (status < 200 || status >= 300) log(`push: a notice answered ${status || 'no reply'}`)
      }))
      return subs.length
    },
    subscribe(sub, handle) {
      if (handle) sub = { ...sub, handle }
      else { const had = store.list().find(x => x.endpoint === sub.endpoint)?.handle; if (had) sub = { ...sub, handle: had } }
      if (!store.add(sub)) return false
      startPump()
      return true
    },
    unsubscribe(endpoint) {
      const had = store.remove(endpoint)
      if (store.list().length === 0) stopPump()
      return had
    },
    count: () => store.list().length,
    deliver,
    start: startPump,
    stop: stopPump,
  }
}
