// The dashboard puts the talk SDK's styles in front of its own, and a missing file would only
// leave the talk page unstyled, with no error. So the path it reads must be a real file.
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assets } from '../src/lib/core/assets.ts'
import { staticRoutes, TALK_SDK_CSS } from '../src/commands/static-routes.ts'

test("the talk SDK's styles are where the dashboard reads them", () => {
  expect(readFileSync(assets().path(TALK_SDK_CSS), 'utf8')).toContain('.psdk-')
})

test("the talk SDK's styles stay plain CSS: no Tailwind in them", () => {
  const css = readFileSync(assets().path(TALK_SDK_CSS), 'utf8')
  expect(css).not.toMatch(/@import|@theme|@apply|@tailwind|@source|@utility/)
})

test('the page carries the hand-written CSS in the legacy layer and Tailwind utilities above it', async () => {
  const url = new URL('http://x/')
  const res = await staticRoutes(new Request(url.href), url, {}, { hasSession: async () => false })
  const html = await res!.text()
  // The order of the layers is what lets a utility beat `.card` or `.row` on the same element.
  expect(html).toContain('@layer properties, theme, base, legacy, utilities;')
  expect(html).toContain('@layer legacy {')
  // A utility BotPage uses, and a token mapped to a styles.css custom property.
  expect(html).toMatch(/\.mb-2\\\.5\{/)
  expect(html).toContain('var(--warn)')
  // No Tailwind reset: styles.css has the app's own, and a second would change unconverted pages.
  expect(html).not.toContain('::backdrop{border:0 solid')
  expect(html.indexOf('@layer utilities')).toBeLessThan(html.indexOf('@layer legacy {'))
})

test('a call canvas stops short of the pill and the small avatar', () => {
  // The pill sits on the tile at every width. Border-box: the page has no preflight, so a content-box
  // padding is clipped by the tile and the picture does not change.
  const css = readFileSync(assets().path('src/ui/styles.css'), 'utf8')
  const rule = css.match(/\.call-stage \.canvas-pane \{([^}]*)\}/)?.[1] ?? ''
  expect(rule).toMatch(/box-sizing:\s*border-box/)
  expect(rule).toMatch(/padding-right:\s*76px/)
  expect(rule).not.toMatch(/padding-bottom/)
})

test("no class uses Tailwind's own colour names: the palette is off, so they make no CSS", () => {
  // `text-white` on a badge silently gave grey text. Colours are the theme's tokens or `[#hex]`.
  const palette = /\b(?:text|bg|border|fill|stroke|ring|outline|from|to|via)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})\b/
  const root = assets().path('src/ui')
  const bad: string[] = []
  for (const f of readdirSync(root, { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(f)) continue
    readFileSync(join(root, f), 'utf8').split('\n').forEach((line, i) => { if (palette.test(line)) bad.push(`${f}:${i + 1}`) })
  }
  expect(bad).toEqual([])
})

test("a schedule's run summary can shrink and wrap inside the chat column", () => {
  // The summary line is a flex item of the row's button. `.chat-event-who` is `flex: none` and `nowrap`, so unless
  // the schedule row lets it shrink and wrap, a long line ("sprinkler-check · 8 runs since the last message · 2:13 PM–2:48 PM")
  // overflows a phone and is clipped at both edges.
  const css = readFileSync(assets().path('src/ui/styles.css'), 'utf8')
  const rule = css.match(/\.chat-schedule \.chat-event-who \{([^}]*)\}/)?.[1] ?? ''
  expect(rule).toMatch(/flex:\s*0 1 auto/)
  expect(rule).toMatch(/min-width:\s*0/)
  expect(rule).toMatch(/white-space:\s*normal/)
  expect(rule).toMatch(/max-width:\s*none/)
})
