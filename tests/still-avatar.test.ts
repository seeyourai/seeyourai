// Outside a live call a bot's avatar is a still picture, and three.js is not loaded; the chat's
// permission poll is slow, and stops while the page is hidden. Example bots only.

import { describe, expect, test } from 'bun:test'
import { createElement, type FunctionComponent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { startPolling, type PollPage, type PollTimers } from '../src/ui/poll.ts'

const ui = (f: string) => import(`../src/ui/${f}`)

const { ChatAvatar, StillAvatar, avatarMode } = (await ui('avatar/StillAvatar.tsx')) as { ChatAvatar: FunctionComponent<{ live: boolean; bot: string; fallback: null }>; StillAvatar: FunctionComponent<{ bot: string }>; avatarMode: (l: boolean) => string }
const { registerPictures } = (await ui('bot-identity.ts')) as { registerPictures: (b: { bot: string; avatarStill?: string }[]) => void }
const { permissionPollMs, POLL_MS, CALL_POLL_MS } = (await ui('components/PermissionPrompts.tsx')) as { permissionPollMs: (b: boolean) => number; POLL_MS: number; CALL_POLL_MS: number }

describe('still avatar', () => {
  test('not in a call: the still, with no canvas', () => {
    expect(avatarMode(false)).toBe('still')
    expect(avatarMode(true)).toBe('live')
    const out = ChatAvatar({ live: false, bot: 'helperbot', fallback: null }) as unknown
    expect((out as { type: unknown }).type).toBe(StillAvatar)
    const html = renderToStaticMarkup(createElement(ChatAvatar, { live: false, bot: 'helperbot', fallback: null }))
    expect(html).toContain('data-avatar="still"')
    expect(html).not.toContain('<canvas')
    expect(html).toContain('eyebot-stills.webp')
  })

  test('its own model: the kept still as an image', () => {
    registerPictures([{ bot: 'demobot', avatarStill: 'v1' }])
    const html = renderToStaticMarkup(createElement(StillAvatar, { bot: 'demobot' }))
    expect(html).toContain('/api/bot/demobot/avatar-still?v=v1')
    expect(html).not.toContain('<canvas')
  })

  test('a live call draws the 3D avatar (a canvas), not the still', () => {
    const html = renderToStaticMarkup(createElement(ChatAvatar, { live: true, bot: 'helperbot', fallback: null }))
    expect(html).toContain('<canvas')
    expect(html).not.toContain('data-avatar="still"')
  })

  test('three.js is only loaded by the live avatar and the still maker, never by the still', async () => {
    const src = await Bun.file(new URL('../src/ui/avatar/StillAvatar.tsx', import.meta.url)).text()
    expect(src).not.toContain('loadRenderer')
    expect(src).not.toContain('RENDERER_URL')
    expect(src).not.toMatch(/from '[^']*own-still/)
  })
})

/** A fake clock: intervals fire only when the test advances time. */
function clock() {
  const hs: { fn: () => void; ms: number; next: number; on: boolean }[] = []
  let now = 0
  const timers: PollTimers = {
    setInterval: (fn, ms) => { const h = { fn, ms, next: now + ms, on: true }; hs.push(h); return h },
    clearInterval: h => { (h as { on: boolean }).on = false },
  }
  return { timers, advance(ms: number) { const end = now + ms; for (;;) { const due = hs.filter(h => h.on && h.next <= end).sort((a, b) => a.next - b.next)[0]; if (!due) break; now = due.next; due.next += due.ms; due.fn() } now = end } }
}

describe('permission poll', () => {
  test('slow in a chat, fast only in a call', () => {
    expect(permissionPollMs(false)).toBe(POLL_MS)
    expect(permissionPollMs(true)).toBe(CALL_POLL_MS)
    expect(POLL_MS).toBeGreaterThanOrEqual(15_000)
  })

  test('asks at once, then once per interval, and not at all while hidden', () => {
    const c = clock()
    const listeners = new Set<() => void>()
    const page = {
      hidden: false,
      addEventListener: (t: string, fn: () => void) => { if (t === 'visibilitychange') listeners.add(fn) },
      removeEventListener: (t: string, fn: () => void) => { if (t === 'visibilitychange') listeners.delete(fn) },
    }
    let runs = 0
    const stop = startPolling(() => { runs++ }, POLL_MS, page as PollPage, c.timers)
    expect(runs).toBe(1)
    c.advance(POLL_MS * 2)
    expect(runs).toBe(3)
    page.hidden = true
    listeners.forEach(f => f())
    c.advance(POLL_MS * 10)
    expect(runs).toBe(3)
    page.hidden = false
    listeners.forEach(f => f())
    expect(runs).toBe(4)
    stop()
  })
})
