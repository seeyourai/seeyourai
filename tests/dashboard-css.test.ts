// The dashboard puts the talk SDK's styles in front of its own, and a missing file would only
// leave the talk page unstyled, with no error. So the path it reads must be a real file.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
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
  expect(html).toContain('@layer theme, legacy, utilities;')
  expect(html).toContain('@layer legacy {')
  // A utility BotPage uses, and a token mapped to a styles.css custom property.
  expect(html).toMatch(/\.mb-2\\\.5\{/)
  expect(html).toContain('var(--warn)')
  // No Tailwind reset: styles.css has the app's own, and a second would change unconverted pages.
  expect(html).not.toContain('::backdrop{border:0 solid')
  expect(html.indexOf('@layer utilities')).toBeLessThan(html.indexOf('@layer legacy {'))
})
