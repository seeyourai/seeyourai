// Plain HTTP enforcement for other devices (`httpsOnly` in auth.json).
//
// When on: plain HTTP on the dashboard port (4300) answers only this computer
// (`isDirectLocal`) and host-to-host calls between seeyourai daemons. Other callers
// get a 308 redirect to HTTPS (port 4301) for page GETs when TLS is serving, and
// 403 { reason: 'https-only' } for APIs, POSTs, and WebSocket upgrades.

import { looksLikeBrowser } from './access-profile.ts'
import { httpsOnlyOn, loadAuth } from './auth-store.ts'
import { isDirectLocal } from './caller.ts'
import { hostRoute, isHostCall } from './host-credential.ts'
import { forwardedHttps } from './request-guard.ts'

export interface HttpsOnlyCheckOpts {
  req: Request
  url: URL
  peer: string | null | undefined
  authDirPath: string
  tlsServing: boolean
  tlsPort: number
}

/** Build the HTTPS origin for the host the caller used, on `tlsPort`. */
export function httpsOriginFor(req: Request, url: URL, tlsPort: number): string {
  const rawHost = (req.headers.get('host') ?? '').trim()
  let hostOnly: string
  if (rawHost.startsWith('[')) {
    const end = rawHost.indexOf(']')
    hostOnly = end !== -1 ? rawHost.slice(0, end + 1) : url.hostname
  } else {
    hostOnly = rawHost.replace(/:\d+$/, '') || url.hostname
  }
  return `https://${hostOnly}:${tlsPort}`
}

/** Build the HTTPS URL for the host the caller used, on `tlsPort`. */
export function httpsRedirectUrl(req: Request, url: URL, tlsPort: number): string {
  return `${httpsOriginFor(req, url, tlsPort)}${url.pathname}${url.search}`
}

const isNonPagePath = (pathname: string): boolean =>
  pathname === '/api' || pathname.startsWith('/api/') ||
  pathname === '/ws' || pathname.startsWith('/ws/') ||
  pathname.startsWith('/auth/') ||
  pathname === '/mcp' || pathname.startsWith('/mcp/')

/** Fixed text: nothing from the request goes in it, it names no computer, and it loads nothing. */
const HTTPS_NOT_ON_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,">
<title>HTTPS is not on yet</title>
<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:0 auto;padding:2rem 1rem}h1{font-size:1.4rem}</style>
</head>
<body>
<h1>HTTPS is not on yet</h1>
<p>This dashboard opens on other devices once HTTPS is on.</p>
<p>On the computer it runs on, open Settings, Sign-in &amp; devices, HTTPS, or run <code>seeyourai tls setup</code>.</p>
<p>Then open this address again.</p>
</body>
</html>
`

/**
 * Plain HTTP enforcement when `httpsOnly` is on. Returns a Response to refuse or
 * redirect the request, or null to let it proceed.
 */
export async function checkHttpsOnly(opts: HttpsOnlyCheckOpts): Promise<Response | null> {
  const { req, url, peer, authDirPath, tlsServing, tlsPort } = opts
  const auth = await loadAuth(authDirPath)
  if (!httpsOnlyOn(auth)) return null
  if (isDirectLocal(req, peer)) return null
  // A local proxy terminating TLS (e.g. Tailscale Serve) forwards over loopback with x-forwarded-proto: https.
  if (forwardedHttps(req, peer)) return null
  // Host-to-host calls between seeyourai computers keep working over HTTP 4300 (including older peers for mail).
  const route = hostRoute(req.method, url)
  if (route && (isHostCall(req) || (route === 'mail' && !looksLikeBrowser(req)))) return null

  const isWsUpgrade = (req.headers.get('upgrade') ?? '').toLowerCase().includes('websocket')
  const isPageGet = req.method === 'GET' && !isWsUpgrade && !isNonPagePath(url.pathname)
  const httpsOrigin = httpsOriginFor(req, url, tlsPort)

  if (isPageGet && tlsServing) {
    return new Response(null, {
      status: 308,
      headers: { location: `${httpsOrigin}${url.pathname}${url.search}`, 'cache-control': 'no-store' },
    })
  }

  const error = tlsServing
    ? `HTTPS is required for other devices. Use ${httpsOrigin}`
    : 'HTTPS is required for other devices, and TLS is not serving on this computer yet. On this computer run: seeyourai tls setup'
  // A browser opening the page, with no HTTPS to send it to yet: the same refusal, in words.
  if (isPageGet && !tlsServing && (req.headers.get('accept') ?? '').includes('text/html')) {
    return new Response(HTTPS_NOT_ON_PAGE, { status: 403, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
  }
  return Response.json(
    { error, reason: 'https-only', ...(tlsServing ? { httpsUrl: httpsOrigin } : {}) },
    { status: 403, headers: { 'cache-control': 'no-store' } },
  )
}
