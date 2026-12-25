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
//     chat/feed.ts), and only what the owner's per-bot setting lets through (on / urgent
//     only / off, notifications/settings.ts), the same as the Android app gets. A `low` message is
//     shown silently; an `urgent` one is sent with the push service's high urgency.
//   - the pump: while any device is subscribed it reads the chat feed (the same watcher the Android
//     app uses) and sends each message to every subscription. A subscription the push service calls
//     gone (404 or 410) is dropped.
//
// Whether to SHOW the notification is decided on the device, where the truth is (ui/sw.js): a
// page that is visible and showing that chat, or a call in progress, means no notification.
//
// READ ON ANOTHER DEVICE (notifications/read-marks.ts): a message its person has read already is not sent, and one read after it
// was sent is taken away again by a push that names it (`read`). Only the devices it was sent to get that, once each, and only
// while the message is the newest one sent there for that chat: a newer one, not read, keeps its notification.
//
// The sender is a parameter (the real one is the `web-push` package: the encryption and the VAPID
// signing are its job, not ours), so a test sends nothing over the network.

import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createECDH } from 'node:crypto'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { talkHref } from '../lib/core/links.ts'
import type { ChatFeed, FeedItem } from '../chat/index.ts'
import type { MessagePriority } from './settings.ts'
import { markCovers, OWNER_READER, type Moved, type ReadMark, type ReadMarks } from './read-marks.ts'
import { dropPushFor, PERSON_ID_RE, threadOk } from '../access/index.ts'
import { noticeTag, openedText, terminalText, type PermissionEventKind } from '../permissions/index.ts'

export interface PushSubscription {
  endpoint: string
  keys: { p256dh: string; auth: string }
  /** The session (access/device-requests sessionHandle) that subscribed, so a notice can go to some devices and not others. */
  handle?: string
  /** The person ("per_…") whose device subscribed, from the session's person record, never the body. Absent: the owner's (or an older) device. A person's subscription gets only that person's own messages (docs/WHO-CAN-TALK.md#people). */
  personId?: string
}

export interface PushMessage {
  title: string
  body: string
  bot: string
  thread: string
  id: string
  /** When it was written, as the thread has it. Absent: not a message. */
  ts?: string
  /** Where tapping it goes. */
  url: string
  /** What the bot marked it (absent = normal): `low` shows without a sound, `urgent` is sent ahead. */
  priority?: MessagePriority
  /** An agent asks for something (`permission`, `terminal`), or no longer does (the `-closed` ones: the worker takes the notification of the same `tag` away). Absent: a reply. */
  kind?: PermissionEventKind
  /** What a later push replaces or removes this one by (one prompt = one tag). */
  tag?: string
  /** Not a message: the person has read this chat up to `id`, so its notification goes if that is what it shows. */
  read?: { thread: string; id: string; ts: string }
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
/** `keepHandle` only for our own file: a handle (or a person) sent by a browser is never believed. */
export function parseSubscription(v: unknown, keepHandle = false): PushSubscription | null {
  const s = v as { endpoint?: unknown; handle?: unknown; personId?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null
  if (!s || typeof s !== 'object' || typeof s.endpoint !== 'string' || !s.keys || typeof s.keys !== 'object') return null
  const { p256dh, auth } = s.keys
  if (!sized(p256dh) || !sized(auth)) return null
  if (s.endpoint.length > ENDPOINT_MAX) return null
  let u: URL
  try { u = new URL(s.endpoint) } catch { return null }
  if (u.protocol !== 'https:') return null
  return { endpoint: s.endpoint, keys: { p256dh, auth }, ...(keepHandle && typeof s.handle === 'string' && /^(?:[0-9a-f]{32}|s-[A-Za-z0-9]{1,16})$/.test(s.handle) ? { handle: s.handle } : {}), ...(keepHandle && typeof s.personId === 'string' && PERSON_ID_RE.test(s.personId) ? { personId: s.personId } : {}) }
}

/** A subscription and the session that made it (a digest; absent on one made before sessions were kept: it gets replies, never a prompt). */
export interface StoredSubscription extends PushSubscription { session?: string }

export interface PushStore {
  list(): StoredSubscription[]
  /** Adds, or replaces the keys of the same endpoint. False when the store is full. */
  add(sub: PushSubscription, session?: string): boolean
  remove(endpoint: string): boolean
}

export function createPushStore(dir: string): PushStore {
  const file = join(dir, 'subscriptions.json')
  let subs: StoredSubscription[] | null = null
  const load = (): StoredSubscription[] => {
    if (subs) return subs
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown
      subs = (Array.isArray(raw) ? raw : []).flatMap((r): StoredSubscription[] => {
        const sub = parseSubscription(r, true)
        const session = (r as { session?: unknown } | null)?.session
        return sub ? [{ ...sub, ...(typeof session === 'string' && session.length > 0 && session.length <= KEY_MAX ? { session } : {}) }] : []
      })
    } catch { subs = [] }
    return subs
  }
  const save = () => {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileAtomicSync(file, JSON.stringify(subs), { mode: 0o600 })
  }
  return {
    list: () => [...load()],
    add(sub, session) {
      const all = load()
      const i = all.findIndex(s => s.endpoint === sub.endpoint)
      if (i < 0 && all.length >= MAX_SUBSCRIPTIONS) return false
      const rec: StoredSubscription = session ? { ...sub, session } : sub
      if (i >= 0) all[i] = rec; else all.push(rec)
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
  if (item.kind) return noticeFor(item)
  let body = item.text.replace(/\s+/g, ' ').trim()
  if (body.length > BODY_CHARS) body = `${body.slice(0, BODY_CHARS - 1)}…`
  if (!body) body = item.attachment === 'image' ? 'Sent a picture' : item.attachment ? 'Sent a file' : ''
  if (!body) return null
  return { title: `${item.botLabel || item.bot}${item.threadLabel ? `: ${item.threadLabel}` : ''}`, body, bot: item.bot, thread: item.thread, id: item.id, ...(item.ts ? { ts: item.ts } : {}), url: item.href ?? talkHref(item.bot), ...(item.priority ? { priority: item.priority } : {}) }
}

/** The push that takes a chat's notification away. It is shaped as the end of a prompt that is not showing, which a worker from before `read` closes at once instead of announcing a reply. */
function readFor(m: ReadMark, url: string): PushMessage {
  return { title: '', body: '', bot: m.bot, thread: m.thread, id: m.id, url, kind: 'terminal-closed', tag: `perm-read-${m.bot}`, read: { thread: m.thread, id: m.id, ts: m.ts } }
}

/** The push for an agent asking for something: no action buttons, the tap opens its chat (or terminal); the same tag replaces or removes it. */
function noticeFor(item: FeedItem): PushMessage | null {
  if (!item.pid || !item.href || !item.href.startsWith('/') || item.href.startsWith('//')) return null
  const agent = item.botLabel || item.bot
  const base = { bot: item.bot, thread: item.thread, id: item.id, url: item.href, kind: item.kind, tag: noticeTag(item.pid) }
  if (item.kind === 'permission') {
    const t = openedText(agent, item.tool ?? '', item.text)
    return { ...base, ...t, priority: 'urgent' }
  }
  if (item.kind === 'terminal') return { ...base, title: terminalText(agent, '').title, body: item.text || terminalText(agent, '').body, priority: 'urgent' }
  return { ...base, title: agent, body: '' }
}

// ---- the pump

export interface PushService {
  /** The public key a browser subscribes with. */
  publicKey(): string
  /** `handle`: the caller's session handle (for notices to some devices). `session`: its key (the route's `sessionKey`); without it the device gets replies but never an agent's prompt. */
  subscribe(sub: PushSubscription, handle?: string | null, session?: string, personId?: string): boolean
  /** `personId`: a member's call, which may remove only a subscription that is theirs. */
  unsubscribe(endpoint: string, personId?: string): boolean
  count(): number
  /** Drop every subscription made by these sessions (their keys), from the live list at once. Returns how many. */
  dropSessions(keys: readonly string[]): number
  /** Send a notice to the subscriptions made by these sessions (and no one else's). Returns how many the push services took. */
  notifyHandles(handles: readonly string[], msg: { title: string; body: string; url: string }): Promise<number>
  /** How many subscriptions notifyHandles would send to for these handles (nothing is sent). */
  countHandles(handles: readonly string[]): number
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
  /**
   * What a subscription's session is NOW: still signed in (`live`), and allowed to answer an agent's
   * prompt (`answers`: the same rule as the answer route and the feed's notices). Asked at every send,
   * so a revoked, signed-out, expired or lowered session stops receiving at once, and a subscription of
   * a session that is gone is dropped. Absent: no prompt notices go anywhere (fail closed), nothing is dropped.
   */
  sessions?: (key: string) => Promise<{ live: boolean; answers: boolean }>
  /**
   * The person NOW, for a subscription made by a person's device: the agents they may still reach (by name), or null when the
   * person is gone (or no longer a member). Asked at every send. Absent: a person's subscription gets nothing (fail closed).
   */
  people?: (personId: string) => Promise<{ agents: string[] } | null>
  /** How far each person has read. Absent: nothing is held back or taken away. */
  reads?: ReadMarks
  /** Run `fn` after `ms` (the pump's retry after a failed feed read); injectable for tests. */
  later?: (fn: () => void, ms: number) => void
}

/** The VAPID `subject` a push service may use to reach the sender: this project's public site. */
export const VAPID_SUBJECT = 'https://seeyour.ai'
/** How long one feed read is held (a little under the feed's own longest). */
const PUMP_WAIT_MS = 200_000
const RETRY_MS = 10_000
const MAX_TOLD = 200
const MAX_SHOWN = 1000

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
  /** tag -> the devices a prompt's notification was sent to, until its closing goes to them. */
  const told = new Map<string, Set<string>>()

  /** The newest message sent to each device for each chat (its url: one notification), until it is read. */
  const shown = new Map<string, { sub: StoredSubscription; url: string; item: FeedItem }>()
  const readerOfSub = (sub: PushSubscription) => sub.personId ?? OWNER_READER

  /** Take a device's notification away. A session that ended gets nothing. */
  async function takeAway(key: string, mark: ReadMark): Promise<void> {
    const s = shown.get(key)
    if (!s) return
    shown.delete(key)
    if (!store.list().some(x => x.endpoint === s.sub.endpoint)) return
    if (s.sub.session && d.sessions && !(await d.sessions(s.sub.session).catch(() => null))?.live) return
    await send(s.sub, JSON.stringify(readFor(mark, s.url)), { urgency: 'normal' }).catch(() => ({ status: 0 }))
  }
  async function onRead(m: Moved): Promise<void> {
    await Promise.all([...shown].map(async ([key, s]) => {
      if (readerOfSub(s.sub) !== m.reader || s.item.bot !== m.mark.bot || !markCovers(m.mark, s.item)) return
      // The browser that said so has taken its own away (ui/read-report.ts).
      if (m.by && s.sub.session === m.by) { shown.delete(key); return }
      await takeAway(key, m.mark)
    }))
  }
  d.reads?.onMove(m => { void onRead(m).catch(e => log(`push: read: ${e instanceof Error ? e.message : String(e)}`)) })

  async function deliver(item: FeedItem): Promise<void> {
    const msg = pushFor(item)
    if (!msg) return
    const heard = d.reads?.now()
    const payload = JSON.stringify(msg)
    const urgency = msg.priority === 'urgent' ? 'high' : 'normal'
    const notice = msg.kind !== undefined
    // A closing goes only to the devices that were sent its prompt's notification: nothing to take away elsewhere.
    const closing = notice && msg.kind!.endsWith('-closed') && msg.tag ? told.get(msg.tag) : undefined
    if (notice && msg.kind!.endsWith('-closed')) { if (msg.tag) told.delete(msg.tag); if (!closing) return }
    const reached = new Set<string>()
    await Promise.all(store.list().map(async sub => {
      if (closing && !closing.has(sub.endpoint)) return
      const isRead = () => !notice && !!d.reads?.covers(readerOfSub(sub), item, heard)
      if (isRead()) return
      if (sub.personId) {
        // A person's device: only that person's own replies, never a prompt or a terminal notice; dropped once the person is gone.
        const who = await d.people?.(sub.personId).catch(() => undefined)
        if (who === null) { store.remove(sub.endpoint); log('push: dropped a subscription whose person is gone'); return }
        if (!who || notice || !who.agents.includes(item.bot) || !threadOk({ personId: sub.personId, agents: who.agents }, encodeURIComponent(item.thread))) return
      }
      if (sub.session && d.sessions) {
        const now = await d.sessions(sub.session).catch(() => null)
        if (now && !now.live) { store.remove(sub.endpoint); log('push: dropped a subscription whose session ended'); return }
        // A closing carries no content, so a still-live session is enough: a lowered device's stale notice still clears.
        if (notice && !closing && !now?.answers) return
      } else if (notice) return // no session known for it (older, or no way to check): replies only, never a prompt
      let status = 0
      try { status = (await send(sub, payload, { urgency })).status } catch { status = 0 }
      // The push service says this device is gone for good: forget it.
      if (status === 404 || status === 410) { store.remove(sub.endpoint); log('push: dropped a subscription the push service no longer knows') }
      else if (status < 200 || status >= 300) log(`push: a send answered ${status || 'no reply'}`)
      else {
        reached.add(sub.endpoint)
        if (!notice && d.reads) {
          const key = `${sub.endpoint}\n${msg.url}`
          shown.delete(key)
          shown.set(key, { sub, url: msg.url, item })
          if (shown.size > MAX_SHOWN) shown.delete(shown.keys().next().value!)
          // Read while it was on its way.
          const mark = isRead() ? d.reads.of(readerOfSub(sub), item.bot, item.thread) : undefined
          if (mark) await takeAway(key, mark)
        }
      }
    }))
    if (notice && !msg.kind!.endsWith('-closed') && msg.tag && reached.size) {
      told.set(msg.tag, reached)
      if (told.size > MAX_TOLD) told.delete(told.keys().next().value!)
    }
    if (store.list().length === 0) stopPump()
  }

  /** Reads the feed until aborted; false if it ended on an error. */
  async function pump(signal: AbortSignal): Promise<boolean> {
    let cursor: string | null = null
    while (!signal.aborted) {
      try {
        const page = await d.feed.read({ cursor, waitMs: PUMP_WAIT_MS, signal, kinds: true })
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

  // The owner's subscriptions made by these sessions: never a person's.
  function subsOf(handles: readonly string[]): StoredSubscription[] {
    const want = new Set(handles)
    return store.list().filter(x => x.handle !== undefined && want.has(x.handle) && !x.personId)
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
    countHandles: handles => subsOf(handles).length,
    async notifyHandles(handles, msg) {
      const subs = subsOf(handles)
      const payload = JSON.stringify({ ...msg, bot: '', thread: '', id: `notice-${Date.now()}` })
      let taken = 0
      await Promise.all(subs.map(async sub => {
        let status = 0
        try { status = (await send(sub, payload, { urgency: 'high' })).status } catch { status = 0 }
        if (status === 404 || status === 410) { store.remove(sub.endpoint); log('push: dropped a subscription the push service no longer knows') }
        else if (status < 200 || status >= 300) log(`push: a notice answered ${status || 'no reply'}`)
        else taken++
      }))
      return taken
    },
    subscribe(sub, handle, session, personId) {
      // Whose it is is decided here, from the caller: a member's is bound to the person, an owner's carries none.
      const { personId: _ignored, ...bare } = sub
      sub = personId ? { ...bare, personId } : bare
      if (handle) sub = { ...sub, handle }
      else { const had = store.list().find(x => x.endpoint === sub.endpoint)?.handle; if (had) sub = { ...sub, handle: had } }
      if (!store.add(sub, session)) return false
      startPump()
      return true
    },
    unsubscribe(endpoint, personId) {
      if (personId !== undefined && store.list().find(x => x.endpoint === endpoint)?.personId !== personId) return false
      const had = store.remove(endpoint)
      if (store.list().length === 0) stopPump()
      return had
    },
    count: () => store.list().length,
    dropSessions(keys) {
      const n = dropPushFor(store, keys)
      if (store.list().length === 0) stopPump()
      return n
    },
    deliver,
    start: startPump,
    stop: stopPump,
  }
}
