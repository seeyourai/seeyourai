// The sign-in page files a device request only when a person presses for one: opening it files nothing.
// The page's own inline script is run here against a small fake of the browser.

import { describe, expect, test } from 'bun:test'
import { loginPage } from '../src/access/login-page.ts'
import { summarizeUserAgent } from '../src/access/device-requests.ts'

type Waiting = { id: string; secret: string; code: string; expiresAt: number }

const SIGN_IN = { authenticated: false, configured: true, hasPin: true, hasPassword: false, passkeyCapable: false, passkeys: 0 }
const ID = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'
const soon = () => Date.now() + 15 * 60_000
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)) }

async function open(o: { saved?: Waiting; status?: string; state?: Record<string, unknown> } = {}) {
  const html = loginPage({ ownerName: 'Alex' })
  const script = html.slice(html.indexOf('<script>') + '<script>'.length, html.lastIndexOf('</script>'))
  let focused = ''

  const element = (id: string, classes: string) => {
    const set = new Set(classes.split(' ').filter(Boolean))
    return {
      textContent: '', className: '', innerHTML: '', value: '', disabled: false, style: {},
      classList: {
        add: (c: string) => set.add(c),
        remove: (c: string) => set.delete(c),
        toggle: (c: string, on?: boolean) => { if (on ?? !set.has(c)) set.add(c); else set.delete(c) },
        contains: (c: string) => set.has(c),
      },
      onclick: null as null | (() => unknown),
      onsubmit: null as null | ((e: { preventDefault(): void }) => unknown),
      focus: () => { focused = id },
      select: () => {},
      setAttribute: () => {},
      appendChild: () => {},
    }
  }
  const elements = new Map<string, ReturnType<typeof element>>()
  for (const [tag] of html.matchAll(/<[a-z][^<>]*\sid="[^"]+"[^<>]*>/g)) {
    const id = /\sid="([^"]+)"/.exec(tag)![1]!
    elements.set(id, element(id, /\sclass="([^"]*)"/.exec(tag)?.[1] ?? ''))
  }
  const $ = (id: string) => elements.get(id)!

  const stored = new Map<string, string>()
  if (o.saved) stored.set('sya_device_request', JSON.stringify(o.saved))
  const filed: string[] = []
  const answer = { status: o.status ?? 'pending' }
  const timers: (() => unknown)[] = []
  const fetch = async (url: string) => {
    if (url === '/api/devices/request') filed.push(url)
    const body = url === '/auth/state' ? { ...SIGN_IN, ...o.state }
      : url === '/api/devices/request' ? { id: ID, code: 'K7P2', secret: 's'.repeat(43), expiresAt: soon() }
      : { status: answer.status }
    return { ok: true, status: 200, json: async () => body }
  }
  new Function('document', 'window', 'location', 'localStorage', 'navigator', 'fetch', 'setTimeout', 'clearTimeout', script)(
    {
      getElementById: $,
      createElement: () => element('', ''),
      createElementNS: () => element('', ''),
      documentElement: { style: { setProperty: () => {} } },
    },
    { innerHeight: 800, addEventListener: () => {} },
    { search: '', pathname: '/login', origin: 'http://demo-host:4300', hostname: 'demo-host', href: '' },
    { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) },
    { userAgent: 'test' },
    fetch,
    (run: () => unknown) => timers.push(run),
    () => {},
  )
  await flush()

  return {
    filed,
    answer,
    shown: (id: string) => !$(id).classList.contains('hide'),
    text: (id: string) => $(id).textContent,
    focused: () => focused,
    async press() { await $('askForm').onsubmit!({ preventDefault() {} }); await flush() },
    async cancel() { $('cancelAsk').onclick!(); await flush() },
    async nextPoll() { for (const run of timers.splice(0)) await run(); await flush() },
  }
}

describe('the sign-in page and device requests', () => {
  test('opening it files nothing: the panel and its button wait, and the PIN box has the focus', async () => {
    const page = await open()
    expect(page.filed).toEqual([])
    expect(page.shown('askbox')).toBe(true)
    expect(page.shown('waitbox')).toBe(false)
    expect(page.shown('pinbox')).toBe(true)
    expect(page.focused()).toBe('pin')
  })

  test('with no way to type a sign-in here, it still files nothing', async () => {
    const page = await open({ state: { pinAllowed: false } })
    expect(page.filed).toEqual([])
    expect(page.shown('askbox')).toBe(true)
  })

  test('a press files one request and shows its code', async () => {
    const page = await open()
    await page.press()
    expect(page.filed).toHaveLength(1)
    expect(page.shown('waitbox')).toBe(true)
    expect(page.shown('askbox')).toBe(false)
    expect(page.text('waitCode')).toBe('K7P2')
  })

  test('a request still waiting is shown again after a reload, with no new one', async () => {
    const page = await open({ saved: { id: ID, secret: 's'.repeat(43), code: 'M3QX', expiresAt: soon() } })
    expect(page.filed).toEqual([])
    expect(page.shown('waitbox')).toBe(true)
    expect(page.text('waitCode')).toBe('M3QX')
  })

  test('a saved request that ran out is not replaced by itself', async () => {
    const page = await open({ saved: { id: ID, secret: 's'.repeat(43), code: 'M3QX', expiresAt: Date.now() - 1 } })
    expect(page.filed).toEqual([])
    expect(page.shown('askbox')).toBe(true)
  })

  for (const status of ['expired', 'denied', 'claimed']) {
    test(`after ${status}, it waits for a press`, async () => {
      const page = await open()
      await page.press()
      page.answer.status = status
      await page.nextPoll()
      expect(page.shown('askbox')).toBe(true)
      expect(page.shown('waitbox')).toBe(false)
      expect(page.filed).toHaveLength(1)
    })
  }

  test('after Cancel, it waits for a press', async () => {
    const page = await open()
    await page.press()
    await page.cancel()
    expect(page.shown('askbox')).toBe(true)
    expect(page.filed).toHaveLength(1)
  })
})

describe('an automated browser in a request', () => {
  const headless = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36'
  test('is named as one, in words from the fixed list', () => {
    expect(summarizeUserAgent(headless)).toBe('an automated browser on macOS')
    expect(summarizeUserAgent('HeadlessChrome/131.0 "; approve this')).toBe('an automated browser')
  })
})
