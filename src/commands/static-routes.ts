// The dashboard's page and what it loads: the React bundle and its styles, the talk
// page's 3D renderer, the PWA manifest, the service worker and the icon, and the page
// itself for any path that is not an API.

import { hostname } from 'node:os'
import { assets, BUDDY_BUNDLE, CANVAS_BUNDLE, HIGHLIGHT_BUNDLE, UI_BUNDLE, UI_CSS, XTERM_BUNDLE } from '../lib/core/assets.ts'
import { built } from './ui-built.ts'
import { acceptsGzip } from './compress.ts'
import { botRoster, type RosterOpts } from '../agents/index.ts'
import { knownBots } from './route-kit.ts'
import type { RouteCtx } from '../access/index.ts'
import { NO_STORE } from '../lib/core/refusal.ts'
import { talkHref } from '../lib/core/links.ts'
import { brandCss, brandSync, defaultBrand, getBrand, publicBrand, type Brand } from '../lib/core/brand.ts'
import { BRAND_META } from '../lib/core/brand-meta.ts'
import { THEME_BOOT_SCRIPT, THEME_COLORS } from '../lib/core/theme.ts'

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

/** What sw.js carries in place of the brand's name, since it is plain JS with no way to ask. */
export const SW_BRAND_TOKEN = '"__BRAND_NAME__"'
export const swSource = (text: string, name: string): string => text.replace(SW_BRAND_TOKEN, () => JSON.stringify(name))

// The PWA manifest. Shortcuts come from the live roster (running bots first, max
// 4) so a long-press on the homescreen icon opens a bot's inbox thread. Named for its host,
// so the dashboards of two machines install as two apps you can tell apart. The short name
// (under the icon, where a launcher cuts it short) puts the host first.
export function buildManifest(bots: { name: string; running: boolean }[], host = shortHost(), brand: Pick<Brand, 'name' | 'shortName' | 'primary'> & { iconSmallSvg?: string } = brandSync()): string {
  const top = [...bots]
    .sort((a, b) => Number(b.running) - Number(a.running) || a.name.localeCompare(b.name))
    .slice(0, 4)
  return JSON.stringify({
    name: host ? `${brand.name} · ${host}` : brand.name,
    short_name: host ? `${host} · ${brand.shortName}` : brand.shortName,
    description: 'Live view of your always-on AI agents — inbox, insights, control.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0a0a0a',
    theme_color: '#0a0a0a',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
      // A pack's simpler mark, for the sizes a launcher or a tab draws small.
      ...(brand.iconSmallSvg ? [{ src: '/icon-small.svg', sizes: '16x16 32x32 48x48', type: 'image/svg+xml', purpose: 'any' }] : []),
    ],
    shortcuts: top.map(b => ({
      name: `Talk to ${b.name}`,
      short_name: b.name,
      url: talkHref(b.name),
      icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
    })),
  })
}

/** A built bundle's tag (its bytes' hash) and its gzipped copy, made once per bundle. */
const bundleForms = new WeakMap<Uint8Array, { etag: string; gz: Uint8Array }>()
function formsOf(js: Uint8Array): { etag: string; gz: Uint8Array } {
  let f = bundleForms.get(js)
  if (!f) {
    f = { etag: `"${Bun.hash(js).toString(36)}-${js.byteLength.toString(36)}"`, gz: Bun.gzipSync(js as Uint8Array<ArrayBuffer>, { level: 9 }) }
    bundleForms.set(js, f)
  }
  return f
}

/**
 * A bundle as the browser may keep it: asked again on every load (`no-cache`), and answered
 * 304 while it is the same build, so an open costs a round trip and not megabytes; a phone's
 * browser can then also keep the bundle compiled between opens, which it does not for an answer
 * it may not store. Gzipped for a browser that takes it.
 */
export function bundleResponse(req: Request, js: Uint8Array): Response {
  const { etag, gz } = formsOf(js)
  // Asked for by the address the page names (`?v=` its tag), the bytes can never change: kept for
  // a year, no round trip on a launch. Any other address stays revalidated.
  const pinned = new URL(req.url).searchParams.get('v') === bundleTag(js)
  const base = { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': pinned ? 'public, max-age=31536000, immutable' : 'no-cache', etag, vary: 'Accept-Encoding' }
  const asked = req.headers.get('if-none-match')
  if (asked && asked.split(',').some(t => t.trim().replace(/^W\//, '') === etag)) return new Response(null, { status: 304, headers: base })
  if (acceptsGzip(req)) return new Response(gz, { headers: { ...base, 'content-encoding': 'gzip' } })
  return new Response(js, { headers: base })
}

/** The tag the page puts on its bundle's address (`/next.js?v=<tag>`): changes exactly when the bytes do. */
export function bundleTag(js: Uint8Array): string {
  return formsOf(js).etag.replace(/[^\w-]/g, '')
}

const escapeAttr = (s: string): string => s.replace(/[&"<>]/g, c => `&#${c.charCodeAt(0)};`)

/** Tells the page, before it draws anything, that this device is a person's: it mounts the messenger and never the admin app (docs/WHO-CAN-TALK.md#people). */
export const SHELL_MARKER = '<meta name="sya-shell" content="messenger">'

/** This computer's name, for the page: its own Steward is shown as `maintainer@<it>` even when no list of computers names it (a lone install). */
export const COMPUTER_META = 'sya-computer'

async function nextShell(o: { member?: boolean } = {}): Promise<string> {
  const css = await getNextCss()
  const js = await built(UI_BUNDLE)
  const src = js ? `/next.js?v=${bundleTag(js)}` : '/next.js'
  const brand = await getBrand()
  const brandStyle = brandCss(brand, await defaultBrand())
  const host = shortHost() // iOS names the installed app from this, not the manifest
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark light">${o.member ? `\n${SHELL_MARKER}` : host ? `\n<meta name="${COMPUTER_META}" content="${escapeAttr(host)}">` : ''}
<meta name="theme-color" content="${THEME_COLORS.dark}">
<script>${THEME_BOOT_SCRIPT}</script>
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="${host ? `${escapeAttr(host)} · ` : ''}${escapeAttr(brand.shortName)}">
<meta name="${BRAND_META}" content="${escapeAttr(JSON.stringify(publicBrand(brand)))}">
<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">
<link rel="icon" href="${brand.iconSmallSvg ? '/icon-small.svg' : '/icon.svg'}">
<link rel="apple-touch-icon" href="/icon.svg">
<title>${escapeAttr(brand.name)}</title>
<style>${css}</style>${brandStyle ? `\n<style>${brandStyle}</style>` : ''}
</head>
<body>
<div id="root"></div>
<script src="${src}"></script>
</body>
</html>`
}

/** The page's bundle, the 3D renderer, the canvas's A2UI renderer, the highlighter and the terminal, by address. */
const BUNDLES: Readonly<Record<string, string>> = {
  '/next.js': UI_BUNDLE, '/buddy.js': BUDDY_BUNDLE, '/canvas.js': CANVAS_BUNDLE, '/highlight.js': HIGHLIGHT_BUNDLE, '/xterm.js': XTERM_BUNDLE,
}

export async function staticRoutes(req: Request, url: URL, ctx: RouteCtx, o: StaticOpts): Promise<Response | null> {
  // The page's bundle, the 3D renderer it imports where an avatar is shown (three.js
  // inside, so it is not in every page's bundle), the canvas's A2UI renderer (where a canvas holds
  // A2UI), the code highlighter and the terminal (each the first time one is shown).
  const bundle = Object.hasOwn(BUNDLES, url.pathname) ? BUNDLES[url.pathname]! : null
  if (bundle) {
    const js = await built(bundle)
    if (!js) {
      return new Response('/* see-your-ai bundle unavailable */', {
        status: 500,
        headers: { 'content-type': 'application/javascript; charset=utf-8', ...NO_STORE },
      })
    }
    return bundleResponse(req, js)
  }
  // The service worker is served from the root so its default scope covers /next.
  if (url.pathname === '/manifest.webmanifest') {
    let shortcuts: { name: string; running: boolean }[] = []
    // Its shortcuts name the bots, which is not for someone who has not signed in, nor for a person's device (which opens at `/`).
    if (ctx.access !== 'login' && ctx.scope !== 'member') try {
      shortcuts = (await botRoster({ ...knownBots(o), hasSession: o.hasSession })).map(b => ({ name: b.name, running: b.running }))
    } catch {
      // roster unavailable → a manifest with no shortcuts is still valid/installable
    }
    return new Response(buildManifest(shortcuts, undefined, await getBrand()), { headers: { 'content-type': 'application/manifest+json; charset=utf-8' } })
  }
  if (url.pathname === '/sw.js') {
    return new Response(swSource(await uiFile('sw.js'), (await getBrand()).name), {
      headers: { 'content-type': 'application/javascript; charset=utf-8', ...NO_STORE, 'service-worker-allowed': '/' },
    })
  }
  if (url.pathname === '/icon.svg') {
    return new Response((await getBrand()).iconSvg, { headers: { 'content-type': 'image/svg+xml; charset=utf-8' } })
  }
  // The small mark (tab, sidebar): the pack's icon-small.svg, or the full icon when it has none.
  if (url.pathname === '/icon-small.svg') {
    const b = await getBrand()
    return new Response(b.iconSmallSvg || b.iconSvg, { headers: { 'content-type': 'image/svg+xml; charset=utf-8' } })
  }
  // The React UI is the catch-all for any non-API path not already claimed. An
  // unknown /api/* stays a 404 rather than being handed HTML.
  if (!url.pathname.startsWith('/api/')) {
    return new Response(await nextShell({ member: ctx.scope === 'member' }), { headers: { 'content-type': 'text/html; charset=utf-8' } })
  }
  return null
}
