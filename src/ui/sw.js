// See Your AI — service worker. Deliberately minimal and NETWORK-FIRST, because
// this dashboard's whole value is live fleet/mail/telemetry state: a cached copy
// of that would lie. So the network is always tried first; the cache exists only
// so the app SHELL (HTML, JS bundle, icon, manifest) opens instantly and still
// opens when the tailnet briefly drops — never to serve stale data.
//
// Plain service-worker JS (not bundled): it runs in the SW global scope.

const SHELL_CACHE = 'sya-shell-v2'
// Only the static shell is precached. API paths are intentionally excluded.
const SHELL = ['/', '/next.js', '/icon.svg', '/manifest.webmanifest']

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
    if (!html.includes('src="/next.js"')) return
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

  const isAsset = SHELL.includes(url.pathname)
  const isNavigation = req.mode === 'navigate' // a client route (/, /bot/x, /talk, …)
  if (!isAsset && !isNavigation) return

  // Network-first, cache only as an offline fallback — live state is never served
  // stale. Any client-route navigation shares the '/' shell HTML in the cache.
  event.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok && !res.redirected) event.waitUntil(keep(res.clone(), isNavigation, req).catch(() => {}))
        return res
      })
      .catch(() => caches.match(isNavigation ? '/' : req).then(hit => hit || Response.error())),
  )
})

// ---- Web Push: a bot's reply, when the page is closed or in the background.
//
// The daemon pushes { title, body, bot, url, priority? } (commands/push.ts). What is decided HERE, where the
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

/** Whether a page is showing this bot's chat (its Talk page, ?bot=<bot>). */
function showsChat(client, bot) {
  try {
    const u = new URL(client.url)
    return u.pathname === '/talk' && u.searchParams.get('bot') === bot
  } catch { return false }
}

async function onPush(event) {
  let msg = null
  try { msg = event.data ? event.data.json() : null } catch { msg = null }
  if (!msg || typeof msg !== 'object') msg = {}
  const bot = typeof msg.bot === 'string' ? msg.bot : ''
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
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
  if (bot && wins.some(c => c.visibilityState === 'visible' && showsChat(c, bot))) return
  const states = await Promise.all(wins.map(askClient))
  if (states.some(s => s && s.inCall)) return
  const url = typeof msg.url === 'string' && msg.url.startsWith('/') && !msg.url.startsWith('//') ? msg.url : '/'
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
  await self.registration.showNotification(String(msg.title || 'See Your AI'), {
    body: String(msg.body || 'New reply'),
    // One per bot: a second reply replaces the first and sounds again.
    tag: bot ? `bot-${bot}` : 'reply',
    // A message the bot marked `low` is shown without a sound; any other sounds, a repeat too.
    renotify: msg.priority !== 'low',
    silent: msg.priority === 'low',
    data: { url },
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
