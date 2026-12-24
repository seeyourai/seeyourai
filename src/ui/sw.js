// See Your AI — service worker. Deliberately minimal and NETWORK-FIRST, because
// this dashboard's whole value is live fleet/mail/telemetry state: a cached copy
// of that would lie. So the network is always tried first; the cache exists only
// so the app SHELL (HTML, JS bundle, icon, manifest) opens instantly and still
// opens when the tailnet briefly drops — never to serve stale data.
//
// Plain service-worker JS (not bundled): it runs in the SW global scope.

// The shell serves this file with the brand's name put in place of the token (static-routes.ts swSource).
const BRAND_NAME = "__BRAND_NAME__"
const SHELL_CACHE = 'sya-shell-v3'
// How long a page open waits for the network before the kept shell is shown instead: the app paints at
// once and its data fills in when the dashboard answers. The network answer is still kept for next time.
const NAV_WAIT_MS = 4000
// Only the static shell is precached. API paths are intentionally excluded.
const SHELL = ['/', '/icon.svg', '/manifest.webmanifest']

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== SHELL_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

// Keep a good answer as the offline copy. A refusal, an error, a missing page or
// a redirect (to the sign-in page) is shown but never kept: the caller checks.
// A page is kept only if it is the app itself, which is the one that loads its
// bundle; a page of its own (/login) is not what '/' should open as.
async function keep(res, isNavigation, req) {
  if (isNavigation) {
    if (!/^text\/html\b/.test(res.headers.get('content-type') || '')) return
    const html = await res.clone().text()
    if (!html.includes('src="/next.js')) return
  }
  const cache = await caches.open(SHELL_CACHE)
  await cache.put(isNavigation ? '/' : req, res)
}

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)

  // Live data (/api/*) is never cached.
  if (url.pathname.startsWith('/api/')) return

  // The bundle is asked for as /next.js?v=<tag>, a tag that changes with its bytes: a kept copy is
  // never stale, so it is used without asking the network (one round trip fewer on every launch).
  const isBundle = url.pathname === '/next.js' && url.searchParams.has('v')
  const isAsset = SHELL.includes(url.pathname) || isBundle
  const isNavigation = req.mode === 'navigate' // a client route (/, /bot/x, /talk, …)
  if (!isAsset && !isNavigation) return

  const lookup = () => caches.match(isNavigation ? '/' : req)
  // What the worker still does after the answer is given (keeping the network's copy) is held open with
  // waitUntil, called here, in the event's own turn.
  let finish
  event.waitUntil(new Promise(r => { finish = r }))

  event.respondWith((async () => {
    if (isBundle) {
      const hit = await lookup()
      if (hit) { finish(); return hit }
    }
    const kept = []
    const network = fetch(req).then(res => {
      if (res.ok && !res.redirected) kept.push(keep(res.clone(), isNavigation, req).catch(() => {}))
      return res
    })
    finish(network.then(() => Promise.all(kept), () => {}))
    // Network-first, cache as the fallback — live state is never served stale. The fallback is used when
    // the network fails, and for a page open also when it has not answered within NAV_WAIT_MS.
    if (!isNavigation) return network.catch(async () => (await lookup()) || Response.error())
    return raceShell(network, lookup, NAV_WAIT_MS)
  })())
})

// A page open: the network's answer if it comes within `ms`, else the kept shell (when there is one;
// with none, keep waiting on the network). A network failure falls back to the shell at once.
function raceShell(network, lookup, ms) {
  return new Promise(resolve => {
    let done = false
    const settle = v => { if (!done) { done = true; resolve(v) } }
    const fallback = async () => settle((await lookup()) || Response.error())
    const timer = setTimeout(async () => {
      const hit = await lookup()
      if (hit) settle(hit)
    }, ms)
    network.then(res => { clearTimeout(timer); settle(res) }, () => { clearTimeout(timer); fallback() })
  })
}

// ---- Web Push: a bot's reply, when the page is closed or in the background.
//
// The daemon pushes { title, body, bot, thread, id, ts, url, priority? } (notifications/push.ts). What is decided HERE, where the
// truth is: no notification when a page of this device is visible and showing that bot's chat (the
// person is reading it), or when any page of it says a call is running (the bot is speaking
// there). A page answers the worker's `sya-state?` question over a message port; one that does not
// answer within ASK_MS is taken as not in a call.
const ASK_MS = 400

function askClient(client) {
  return new Promise(resolve => {
    const ch = new MessageChannel()
    const t = setTimeout(() => resolve(null), ASK_MS)
    ch.port1.onmessage = e => { clearTimeout(t); resolve(e.data || null) }
    try { client.postMessage({ type: 'sya-state?' }, [ch.port2]) } catch { clearTimeout(t); resolve(null) }
  })
}

/** A clone's own chat (/bot/<agent>/clone/<id>), from where a message's tap goes; null for the agent's chat. */
const clonePath = url => (/^\/bot\/[^/?#]+\/clone\/[^/?#]+$/.test(url) ? url : null)

/** Whether a page is showing the chat a message is from: the clone's page, or the bot's Talk page (?bot=<bot>). */
function showsChat(client, bot, url) {
  try {
    const u = new URL(client.url)
    if (clonePath(url)) return u.pathname === url
    return u.pathname === '/talk' && u.searchParams.get('bot') === bot
  } catch { return false }
}

/** A chat was read on another device (notifications/push.ts): is what a notification shows part of it? The same rule as markCovers (notifications/view.ts). */
const covers = (read, d) => !!d && d.thread === read.thread && (d.id === read.id || Date.parse(d.ts) < Date.parse(read.ts))

/** Take the chat's notification away, unless it shows something newer. With no page on screen a push must show something: a silent one, closed at once, under a tag of its own, so a new message that arrives meanwhile keeps its notification. */
async function onRead(read, tag, wins) {
  const open = await self.registration.getNotifications({ tag })
  if (open.some(n => !covers(read, n.data))) return
  open.forEach(n => n.close())
  if (wins.some(c => c.visibilityState === 'visible')) return
  const own = `read-${tag}`
  await self.registration.showNotification('Read', { tag: own, silent: true, renotify: false })
  const shown = await self.registration.getNotifications({ tag: own })
  shown.forEach(n => n.close())
}

async function onPush(event) {
  let msg = null
  try { msg = event.data ? event.data.json() : null } catch { msg = null }
  if (!msg || typeof msg !== 'object') msg = {}
  const bot = typeof msg.bot === 'string' ? msg.bot : ''
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const url = typeof msg.url === 'string' && msg.url.startsWith('/') && !msg.url.startsWith('//') ? msg.url : '/'
  // One per chat (a bot's, or one of its clones').
  const chatTag = bot ? `bot-${clonePath(url) ?? bot}` : 'reply'
  if (msg.read && typeof msg.read === 'object') { if (bot) await onRead(msg.read, chatTag, wins); return }
  const isNotice = typeof msg.kind === 'string' && /^(permission|terminal)(-closed)?$/.test(msg.kind) && typeof msg.tag === 'string' && /^perm-[\w:.-]{1,200}$/.test(msg.tag)
  // The prompt ended: take its notification away (whatever page is open), directly. If the person already
  // dismissed it, a push must still show something (else the browser adds its own generic notice): a silent
  // line is shown and closed at once.
  if (isNotice && msg.kind.endsWith('-closed')) {
    const open = await self.registration.getNotifications({ tag: msg.tag })
    if (open.length) { open.forEach(n => n.close()); return }
    await self.registration.showNotification('No longer waiting', { tag: msg.tag, silent: true, renotify: false })
    const shown = await self.registration.getNotifications({ tag: msg.tag })
    shown.forEach(n => n.close())
    return
  }
  if (bot && wins.some(c => c.visibilityState === 'visible' && showsChat(c, bot, url))) return
  const states = await Promise.all(wins.map(askClient))
  if (states.some(s => s && s.inCall)) return
  // An agent asks for something: one notification per prompt (its tag), no buttons, a tap opens the chat or
  // terminal where the card is. When the prompt ends, the notice of that tag is closed (above).
  if (isNotice) {
    await self.registration.showNotification(String(msg.title || 'An agent needs you'), {
      body: String(msg.body || ''),
      tag: msg.tag,
      renotify: false,
      requireInteraction: true,
      data: { url },
    })
    return
  }
  await self.registration.showNotification(String(msg.title || BRAND_NAME), {
    body: String(msg.body || 'New reply'),
    // A second reply replaces the first and sounds again.
    tag: chatTag,
    // A message the bot marked `low` is shown without a sound; any other sounds, a repeat too.
    renotify: msg.priority !== 'low',
    silent: msg.priority === 'low',
    // Which message it is: a chat read elsewhere takes it away only if it was read this far.
    data: { url, ...(bot && msg.ts ? { bot, thread: String(msg.thread), id: String(msg.id), ts: String(msg.ts) } : {}) },
  })
}

self.addEventListener('push', event => { event.waitUntil(onPush(event)) })

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const open = wins.find(c => c.url.startsWith(self.location.origin))
    if (open) {
      const focused = await open.focus()
      const c = focused || open
      if (new URL(c.url).pathname + new URL(c.url).search !== url) await c.navigate(url).catch(() => {})
      return
    }
    await self.clients.openWindow(url)
  })())
})
