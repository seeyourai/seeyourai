// The dashboard's theme (src/lib/core/theme.ts): Dark until chosen, System follows the device, the page
// is themed before its first paint, and no hard-coded dark colour is left in the dashboard's sources.
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assets } from '../src/lib/core/assets.ts'
import { staticRoutes } from '../src/commands/static-routes.ts'
import { applyTheme, nextTheme, parseChoice, readChoice, resolveTheme, THEME_BOOT_SCRIPT, THEME_KEY, writeChoice } from '../src/lib/core/theme.ts'

test('Dark is the default, and an unknown stored value is the default too', () => {
  expect(parseChoice(null)).toBe('dark')
  expect(parseChoice('')).toBe('dark')
  expect(parseChoice('purple')).toBe('dark')
  for (const c of ['system', 'light', 'dark', 'dim'] as const) expect(parseChoice(c)).toBe(c)
})

test('System follows the device; Light and Dark do not', () => {
  expect(resolveTheme('system', true)).toBe('dark')
  expect(resolveTheme('system', false)).toBe('light')
  expect(resolveTheme('light', true)).toBe('light')
  expect(resolveTheme('dark', false)).toBe('dark')
  expect(resolveTheme('dim', false)).toBe('dim')
})

test('the quick toggle cycles Dark, Dim, Light', () => {
  expect(nextTheme('dark')).toBe('dim')
  expect(nextTheme('dim')).toBe('light')
  expect(nextTheme('light')).toBe('dark')
})

test('the choice is stored under one key', () => {
  const m = new Map<string, string>()
  const kv = { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v) }
  expect(readChoice(kv)).toBe('dark')
  writeChoice(kv, 'system')
  expect(m.get(THEME_KEY)).toBe('system')
  expect(readChoice(kv)).toBe('system')
  writeChoice(kv, 'dim')
  expect(m.get(THEME_KEY)).toBe('dim')
  expect(readChoice(kv)).toBe('dim')
})

function fakeDoc() {
  const classes = new Set<string>()
  const meta = { content: '', setAttribute(_n: string, v: string) { this.content = v } }
  return {
    classes, meta,
    doc: {
      documentElement: { classList: { remove: (...c: string[]) => c.forEach(x => classes.delete(x)), add: (...c: string[]) => c.forEach(x => classes.add(x)) }, style: { colorScheme: '' } },
      querySelector: () => meta,
    },
  }
}

test('applyTheme leaves exactly one theme class and colours the browser chrome', () => {
  const f = fakeDoc()
  applyTheme(f.doc, 'light')
  expect([...f.classes]).toEqual(['light'])
  expect(f.doc.documentElement.style.colorScheme).toBe('light')
  const light = f.meta.content
  applyTheme(f.doc, 'dark')
  expect([...f.classes]).toEqual(['dark'])
  expect(f.meta.content).not.toBe(light)
  applyTheme(f.doc, 'dim') // Dim keeps `dark` (every dark rule applies) and adds `dim`
  expect([...f.classes].sort()).toEqual(['dark', 'dim'])
  expect(f.doc.documentElement.style.colorScheme).toBe('dark')
  applyTheme(f.doc, 'dark')
  expect([...f.classes]).toEqual(['dark'])
})

/** Run the boot script against a stand-in page, with a stored choice and a system setting. */
function boot(stored: string | null, systemLight: boolean, storageThrows = false): string[] {
  const f = fakeDoc()
  const localStorage = { getItem: () => { if (storageThrows) throw new Error('blocked'); return stored } }
  const matchMedia = () => ({ matches: systemLight })
  new Function('localStorage', 'matchMedia', 'window', 'document', THEME_BOOT_SCRIPT)(localStorage, matchMedia, { matchMedia }, f.doc)
  return [...f.classes]
}

test('the boot script picks the theme before first paint: Dark by default, System follows the device', () => {
  expect(boot(null, true)).toEqual(['dark'])
  expect(boot('dark', true)).toEqual(['dark'])
  expect(boot('light', false)).toEqual(['light'])
  expect(boot('system', true)).toEqual(['light'])
  expect(boot('system', false)).toEqual(['dark'])
  expect(boot('dim', false)).toEqual(['dark', 'dim'])
  expect(boot('garbage', true)).toEqual(['dark'])
  expect(boot('light', false, true)).toEqual(['dark']) // storage blocked: the default
})

test('the page runs the boot script in <head>, before the styles and the bundle', async () => {
  const url = new URL('http://x/')
  const html = await (await staticRoutes(new Request(url.href), url, {}, { hasSession: async () => false }))!.text()
  const at = html.indexOf(THEME_BOOT_SCRIPT)
  expect(at).toBeGreaterThan(html.indexOf('<head>'))
  expect(at).toBeLessThan(html.indexOf('<style>'))
  expect(html).toContain('content="dark light"')
})

test('styles.css has a dark palette (also the bare :root) and a light one with the same names', () => {
  const css = readFileSync(assets().path('src/ui/styles.css'), 'utf8')
  const block = (sel: string) => css.slice(css.indexOf(`\n${sel} {`)).split('\n}')[0]!
  const names = (b: string) => new Set([...b.matchAll(/^\s+(--[a-z-]+):/gm)].map(m => m[1]!))
  const dark = names(block(':root, .dark'))
  const light = names(block('.light'))
  // Every colour the light theme sets exists in the dark one (so neither theme lacks a name the other has) …
  for (const n of light) expect(dark.has(n)).toBe(true)
  // … and the surfaces and text are all restated.
  for (const n of ['--bg', '--surface', '--raised', '--border', '--text', '--text-dim', '--code-bg', '--hover']) expect(light.has(n)).toBe(true)
  // Dim only overrides names the dark palette has.
  for (const n of names(block('.dim'))) expect(dark.has(n)).toBe(true)
})

test('no dashboard source hard-codes a dark surface or light text colour', () => {
  // These are the old dark-only values; they are now theme variables (--code-bg, --hover, --border-strong…).
  const dark = /#(?:0d0d0d|141414|1c1c1c|d4d4d4|cfcfcf|fca5a5|3a3a3a|4a1d1d|4a3a14|ffffff14)\b/i
  const root = assets().path('src/ui')
  const bad: string[] = []
  for (const f of readdirSync(root, { recursive: true }) as string[]) {
    if (!/\.(tsx?|css)$/.test(f)) continue
    readFileSync(join(root, f), 'utf8').split('\n').forEach((line, i) => {
      if (dark.test(line) && !/^\s*--[a-z-]+:/.test(line)) bad.push(`${f}:${i + 1}`)
    })
  }
  expect(bad).toEqual([])
})

test('More offers System, Light and Dark, and the bot list has the quick toggle', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  // Imported by a computed name: browser files, outside this tsconfig's libs (as tests/nav.test.ts does).
  const { ThemeRow, ThemeToggle } = (await import(`../src/ui/${'components/ThemeRow.tsx'}`)) as { ThemeRow: () => null; ThemeToggle: () => null }
  const row = renderToStaticMarkup(createElement(ThemeRow))
  for (const c of ['system', 'light', 'dark', 'dim']) expect(row).toContain(`data-theme-choice="${c}"`)
  expect(row).toContain('data-choice="dark"') // Dark until chosen
  expect(renderToStaticMarkup(createElement(ThemeToggle))).toContain('Switch to dim mode')
})
