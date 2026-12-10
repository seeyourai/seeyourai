// The dashboard's page and what it loads: the React bundle and its styles, the talk
// page's 3D renderer, the PWA manifest, the service worker and the icon, and the page
// itself for any path that is not an API.

import { hostname } from 'node:os'
import { assets, BUDDY_BUNDLE, CANVAS_BUNDLE, HIGHLIGHT_BUNDLE, UI_BUNDLE, UI_CSS } from '../lib/core/assets.ts'
import { built } from './ui-built.ts'
import { botRoster, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { knownBots, NO_STORE, type RouteCtx } from './route-kit.ts'
import { talkHref } from '../ui/links.ts'
import { THEME_BOOT_SCRIPT, THEME_COLORS } from '../ui/theme.ts'

export interface StaticOpts {
  botsDir?: string
  seeyouraiHome?: string
  hasSession: RosterOpts['hasSession']
}

// Inlined into the shell so the page is styled before the JS bundle loads.
let nextCssCache: string | null = null
/** The talk SDK's own styles, put before the dashboard's. A test checks the file is there. */
export const TALK_SDK_CSS = 'packages/talk-sdk/src/react/ui.css'
async function getNextCss(): Promise<string> {
  if (nextCssCache) return nextCssCache
  try {
    // Layer order (src/ui/tailwind.css): properties < theme < base < legacy < utilities. The hand-written CSS is wrapped
    // in `legacy` as it is, so a Tailwind utility on an element beats it. The order is declared
    // here too, so a page without the Tailwind file still has the hand-written CSS in its layer.
    const tw = await built(UI_CSS)
    const utilities = new TextDecoder().decode(tw ?? new Uint8Array())
    const legacy = [
      await assets().read(TALK_SDK_CSS).catch(() => ''), // the talk page's pieces
      await assets().read('src/ui/styles.css'),
    ].join('\n')
    const css = `@layer properties, theme, base, legacy, utilities;\n${utilities}\n@layer legacy {\n${legacy}\n}`
    // Nearly every page needs the utilities: when Tailwind could not be built, do not keep the
    // result, so the next page load tries again.
    if (!tw) return css
    nextCssCache = css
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

/** This machine's short name, as the dashboard shows it elsewhere: no `.local`, no tailnet suffix. */
export const shortHost = (h = hostname()): string => h.split('.')[0] || h

// The PWA manifest. Shortcuts come from the live roster (running bots first, max
// 4) so a long-press on the homescreen icon opens a bot's inbox thread. Named for its host,
// so the dashboards of two machines install as two apps you can tell apart. The short name
// (under the icon, where a launcher cuts it short) puts the host first.
export function buildManifest(bots: { name: string; running: boolean }[], host = shortHost()): string {
  const top = [...bots]
    .sort((a, b) => Number(b.running) - Number(a.running) || a.name.localeCompare(b.name))
    .slice(0, 4)
  return JSON.stringify({
    name: host ? `See Your AI · ${host}` : 'See Your AI',
    short_name: host ? `${host} · See Your AI` : 'See Your AI',
    description: 'Live view of your always-on AI agents — inbox, insights, control.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0a0a0a',
    theme_color: '#0a0a0a',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
    ],
    shortcuts: top.map(b => ({
      name: `Talk to ${b.name}`,
      short_name: b.name,
      url: talkHref(b.name),
      icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
    })),
  })
}

const escapeAttr = (s: string): string => s.replace(/[&"<>]/g, c => `&#${c.charCodeAt(0)};`)

async function nextShell(): Promise<string> {
  const css = await getNextCss()
  const host = shortHost() // iOS names the installed app from this, not the manifest
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark light">
<meta name="theme-color" content="${THEME_COLORS.dark}">
<script>${THEME_BOOT_SCRIPT}</script>
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="${host ? `${escapeAttr(host)} · ` : ''}See Your AI">
<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">
<link rel="icon" href="/icon.svg">
<link rel="apple-touch-icon" href="/icon.svg">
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
  // The page's bundle, the 3D renderer it imports where an avatar is shown (three.js
  // inside, so it is not in every page's bundle), and the canvas's A2UI renderer (where a canvas holds A2UI).
  const bundle = url.pathname === '/next.js' ? UI_BUNDLE : url.pathname === '/buddy.js' ? BUDDY_BUNDLE : url.pathname === '/canvas.js' ? CANVAS_BUNDLE : url.pathname === '/highlight.js' ? HIGHLIGHT_BUNDLE : null
  if (bundle) {
    const js = await built(bundle)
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
    return new Response(await nextShell(), { headers: { 'content-type': 'text/html; charset=utf-8' } })
  }
  return null
}
