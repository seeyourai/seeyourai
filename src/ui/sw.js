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
// bundle; a page of its own (/login, /location) is not what '/' should open as.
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
  const isNavigation = req.mode === 'navigate' // a client route (/, /fleet, /bot/x, …)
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
