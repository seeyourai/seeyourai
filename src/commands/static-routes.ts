// The dashboard's page and what it loads: the React bundle and its styles, the PWA
// manifest, the service worker and the icon, and the page itself for any path that
// is not an API.

import { join } from 'node:path'
import { assets, SOURCE_ROOT, UI_BUNDLE } from '../lib/core/assets.ts'
import { botRoster, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { locationSettings } from '../lib/location/location.ts'
import { homeOf, knownBots, NO_STORE, type RouteCtx } from './route-kit.ts'

export interface StaticOpts {
  botsDir?: string
  seeyouraiHome?: string
  hasSession: RosterOpts['hasSession']
}

/** Builds the dashboard's React bundle from src/ui. scripts/build.ts runs it at release time. */
export async function buildDashboardJs(): Promise<string | null> {
  const res = await Bun.build({
    entrypoints: [join(SOURCE_ROOT, 'src', 'ui', 'main.tsx')],
    target: 'browser',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  if (!res.success || !res.outputs[0]) return null
  return res.outputs[0].text()
}

// The React UI bundle: the one built into a binary, or built from src/ui on first request; cached.
let nextJsCache: string | null = null
async function getNextJs(): Promise<string | null> {
  if (nextJsCache) return nextJsCache
  try {
    nextJsCache = assets().has(UI_BUNDLE) ? await assets().read(UI_BUNDLE) : await buildDashboardJs()
    return nextJsCache
  } catch {
    return null
  }
}

// Inlined into the shell so the page is styled before the JS bundle loads.
let nextCssCache: string | null = null
/** The talk SDK's own styles, put before the dashboard's. A test checks the file is there. */
export const TALK_SDK_CSS = 'packages/talk-sdk/src/react/ui.css'
async function getNextCss(): Promise<string> {
  if (nextCssCache) return nextCssCache
  try {
    nextCssCache = [
      await assets().read(TALK_SDK_CSS).catch(() => ''), // the talk page's pieces
      await assets().read('src/ui/styles.css'),
    ].join('\n')
  } catch {
    nextCssCache = ''
  }
  return nextCssCache
}

// Cached read of a file from src/ui (PWA assets, not bundled).
const uiFileCache = new Map<string, string>()
async function uiFile(name: string): Promise<string> {
  const hit = uiFileCache.get(name)
  if (hit !== undefined) return hit
  const body = await assets().read(`src/ui/${name}`).catch(() => '')
  uiFileCache.set(name, body)
  return body
}

// The PWA manifest. Shortcuts come from the live roster (running bots first, max
// 4) so a long-press on the homescreen icon opens a bot's inbox thread.
function buildManifest(bots: { name: string; running: boolean }[]): string {
  const top = [...bots]
    .sort((a, b) => Number(b.running) - Number(a.running) || a.name.localeCompare(b.name))
    .slice(0, 4)
  return JSON.stringify({
    name: 'See Your AI',
    short_name: 'See Your AI',
    description: 'Live view of your always-on AI bots — inbox, insights, control.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0a0a0a',
    theme_color: '#0a0a0a',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
    ],
    shortcuts: top.map(b => ({
      name: `Message ${b.name}`,
      short_name: b.name,
      url: `/messages?bot=${encodeURIComponent(b.name)}`,
      icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
    })),
  })
}

/** The page tells the app which opt-in features are on: the nav shows a Location entry only then. */
export const LOCATION_META = '<meta name="seeyourai-location" content="on">'

async function nextShell(o: { location: boolean }): Promise<string> {
  const css = await getNextCss()
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#0a0a0a">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="See Your AI">
<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">
<link rel="icon" href="/icon.svg">
<link rel="apple-touch-icon" href="/icon.svg">${o.location ? `\n${LOCATION_META}` : ''}
<title>See Your AI</title>
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script src="/next.js"></script>
</body>
</html>`
}

export async function staticRoutes(_req: Request, url: URL, ctx: RouteCtx, o: StaticOpts): Promise<Response | null> {
  if (url.pathname === '/next.js') {
    const js = await getNextJs()
    return new Response(js ?? '/* see-your-ai bundle unavailable */', {
      status: js ? 200 : 500,
      headers: { 'content-type': 'application/javascript; charset=utf-8', ...NO_STORE },
    })
  }
  // The service worker is served from the root so its default scope covers /next.
  if (url.pathname === '/manifest.webmanifest') {
    let shortcuts: { name: string; running: boolean }[] = []
    // Its shortcuts name the bots, which is not for someone who has not signed in.
    if (ctx.access !== 'login') try {
      shortcuts = (await botRoster({ ...knownBots(o), hasSession: o.hasSession })).map(b => ({ name: b.name, running: b.running }))
    } catch {
      // roster unavailable → a manifest with no shortcuts is still valid/installable
    }
    return new Response(buildManifest(shortcuts), { headers: { 'content-type': 'application/manifest+json; charset=utf-8' } })
  }
  if (url.pathname === '/sw.js') {
    return new Response(await uiFile('sw.js'), {
      headers: { 'content-type': 'application/javascript; charset=utf-8', ...NO_STORE, 'service-worker-allowed': '/' },
    })
  }
  if (url.pathname === '/icon.svg') {
    return new Response(await uiFile('icon.svg'), { headers: { 'content-type': 'image/svg+xml; charset=utf-8' } })
  }
  // The React UI is the catch-all for any non-API path not already claimed. An
  // unknown /api/* stays a 404 rather than being handed HTML.
  if (!url.pathname.startsWith('/api/')) {
    const location = (await locationSettings(homeOf(o))).on
    return new Response(await nextShell({ location }), { headers: { 'content-type': 'text/html; charset=utf-8' } })
  }
  return null
}
