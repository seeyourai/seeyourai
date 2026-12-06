// The "Open in app" bar: when it shows, the link it carries, and its markup.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { dismissalHolds, OPEN_IN_APP_DISMISS_MS, openInAppHref, showOpenInApp, type OpenInAppInput } from '../src/ui/open-in-app.ts'

const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Phone) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1'
const NOW = 1_800_000_000_000
const base: OpenInAppInput = { surface: 'phone-browser', userAgent: ANDROID, dismissedAt: null, now: NOW }

describe('showOpenInApp', () => {
  test('an Android phone browser, never dismissed: shown', () => expect(showOpenInApp(base)).toBe(true))
  test('inside the app, on a computer, or with no page: not shown', () => {
    expect(showOpenInApp({ ...base, surface: 'android-app' })).toBe(false)
    expect(showOpenInApp({ ...base, surface: 'computer' })).toBe(false)
    expect(showOpenInApp({ ...base, surface: undefined })).toBe(false)
  })
  test('iOS and desktop user agents: not shown', () => {
    expect(showOpenInApp({ ...base, userAgent: IPHONE })).toBe(false)
    expect(showOpenInApp({ ...base, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15' })).toBe(false)
    expect(showOpenInApp({ ...base, userAgent: '' })).toBe(false)
  })
  test('dismissed: hidden for 30 days, back after', () => {
    expect(showOpenInApp({ ...base, dismissedAt: String(NOW - 1000) })).toBe(false)
    expect(showOpenInApp({ ...base, dismissedAt: String(NOW - OPEN_IN_APP_DISMISS_MS + 1) })).toBe(false)
    expect(showOpenInApp({ ...base, dismissedAt: String(NOW - OPEN_IN_APP_DISMISS_MS) })).toBe(true)
  })
  test('a garbled or future dismissal does not hide it for good', () => {
    for (const d of ['', 'yes', '1', 'NaN', '-5', String(NOW + 1_000_000), '1e99'])
      expect(dismissalHolds(d, NOW)).toBe(false)
    expect(showOpenInApp({ ...base, dismissedAt: 'garbage' })).toBe(true)
  })
})

describe('openInAppHref', () => {
  test('encodes the whole page address', () => {
    const u = 'https://dashboard.example.test:4301/bot/helperbot?tab=chat&x=1#top'
    expect(openInAppHref(u)).toBe(`seeyourai://open?url=${encodeURIComponent(u)}`)
    expect(decodeURIComponent(openInAppHref(u)!.split('url=')[1]!)).toBe(u)
  })
  test('only http and https pages make a link', () => {
    for (const u of ['', 'javascript:alert(1)', 'file:///x', 'intent://x#Intent;end', 'about:blank', 'ftp://example.com/', 'seeyourai://open?url=x', 'https://', 'https:///x'])
      expect(openInAppHref(u)).toBeNull()
    expect(openInAppHref('http://demo-host:4300/')).not.toBeNull()
  })
  test('an over-long address makes no link', () => expect(openInAppHref(`https://example.com/${'a'.repeat(5000)}`)).toBeNull())
})

describe('the bar', async () => {
  const mod = '../src/ui/components/' + 'OpenInApp.tsx'
  const { OpenInAppRow } = (await import(mod)) as { OpenInAppRow: (p: { href: string; onDismiss: () => void }) => unknown }
  test('markup: text, a plain link to the app, a labelled dismiss', () => {
    const html = renderToStaticMarkup(createElement(OpenInAppRow as never, { href: 'seeyourai://open?url=https%3A%2F%2Fdashboard.example.test%2F', onDismiss: () => {} } as never))
    expect(html).toContain('Open this page in the app')
    expect(html).toContain('href="seeyourai://open?url=https%3A%2F%2Fdashboard.example.test%2F"')
    expect(html).toContain('>Open in app</a>')
    expect(html).toContain('aria-label=')
    expect(html).toContain('data-testid="open-in-app"')
  })
})
