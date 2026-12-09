// The Picture section of a bot's Settings: one place to choose Avatar, Emoji or Letters; under Avatar a grid of
// the avatars to pick from (Eye-bot, the bot's own model, "Add your own (.vrm)"). Example bots only.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { avatarTiles, removeOwnPrompt, showPictureNudge, WAY_HINTS } from '../src/ui/bot-picture.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { PicturePicker } = (await ui('components/PicturePicker.tsx')) as { PicturePicker: (p: { bot: string }) => ReactElement }
const { registerPictures } = (await ui('bot-identity.ts')) as { registerPictures: (b: { bot: string; picture?: string; avatarStill?: string }[]) => void }
type Store = {
  subscribe(key: string, fn: () => Promise<unknown>, everyMs: number, l: () => void): () => void
  get<T>(key: string): { data: T | null; error: string | null }
  prime(key: string, data: unknown): void
}
const { createPollStore, pollStore } = (await ui('shared-poll.ts')) as { createPollStore(page?: () => unknown, timers?: unknown): Store; pollStore: Store }
const { refreshBots } = (await ui('useBotList.ts')) as { refreshBots(store?: Store, fetchBots?: () => Promise<{ bots: { bot: string; running: boolean; channels: string[]; picture?: string }[] }>): Promise<unknown> }
const { AppLayout } = (await ui('components/AppLayout.tsx')) as { AppLayout: (p: { route: Record<string, unknown>; signOut: null }) => ReactElement }
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): Record<string, unknown> }
const html = (bot: string) => renderToStaticMarkup(createElement(PicturePicker, { bot }))

describe('the tiles under Avatar', () => {
  test('a bot without a model: Eye-bot, then the way to add one', () => {
    const t = avatarTiles({ bot: 'helperbot', own: false, avatarChosen: true })
    expect(t.map(x => x.id)).toEqual(['eyebot', 'add'])
    expect(t[0]).toMatchObject({ label: 'Eye-bot', selected: true })
    expect(t[1]!.label).toBe('Add your own (.vrm)')
  })
  test('a bot with its own model: Eye-bot, "Your own" (the selected one), then add', () => {
    const t = avatarTiles({ bot: 'helperbot', own: true, avatarChosen: true })
    expect(t.map(x => x.id)).toEqual(['eyebot', 'own', 'add'])
    expect(t.find(x => x.id === 'own')).toMatchObject({ label: 'Your own', selected: true })
    expect(t.find(x => x.id === 'eyebot')!.selected).toBe(false)
  })
  test('nothing is selected while another way (an emoji) is chosen', () => {
    expect(avatarTiles({ bot: 'helperbot', own: true, avatarChosen: false }).some(x => x.selected)).toBe(false)
  })
  test('removing the own model asks first, names the bot and says the file is kept', () => {
    const q = removeOwnPrompt('helperbot')
    expect(q).toContain('helperbot')
    expect(q).toContain('avatar.vrm.bak')
  })
})

describe('the Picture section', () => {
  test('three labelled choices, each with a one-line hint, in one section', () => {
    const h = html('helperbot')
    expect(h).toContain('data-testid="picture-picker"')
    for (const w of ['Avatar', 'Emoji', 'Letters']) expect(h).toContain(`>${w}</span>`)
    expect(h).toContain(WAY_HINTS.avatar)
    expect(h).not.toContain('data-testid="avatar-panel"')
  })
  test('the grid lists Eye-bot and the upload tile; the upload is in the section, no separate Upload .vrm', () => {
    registerPictures([{ bot: 'helperbot', picture: 'avatar' }])
    const h = html('helperbot')
    expect(h).toContain('data-testid="avatar-grid"')
    expect(h).toContain('data-testid="avatar-eyebot"')
    expect(h).toContain('data-testid="avatar-add"')
    expect(h).toContain('Add your own (.vrm)')
    expect(h).toContain('Add an image')
    expect(h).toContain('data-testid="picture-image-add"')
    expect(h).toContain('data-testid="picture-image-file"')
    expect(h).not.toContain('data-testid="picture-image"')
    expect(h).toContain('type="file"')
    expect(h).not.toContain('Upload .vrm')
    expect(h).not.toContain('data-testid="avatar-own"')
  })
  test('a bot with a model of its own also gets a "Your own" tile, marked selected, with Remove', () => {
    registerPictures([{ bot: 'gardenbot', picture: 'avatar', avatarStill: '1' }])
    const h = html('gardenbot')
    expect(h).toMatch(/aria-checked="true"[^>]*data-testid="avatar-own"/)
    expect(h).toContain('Your own')
    expect(h).toContain('Remove your own model')
    expect(h).toMatch(/aria-checked="false"[^>]*data-testid="avatar-eyebot"/)
  })
  test('an uploaded image is a tile in the same grid, beside Add your own', () => {
    registerPictures([{ bot: 'helperbot', picture: 'image', avatarStill: 'abc' }])
    const h = html('helperbot')
    expect(h).toContain('Your image')
    expect(h).toMatch(/aria-checked="true"[^>]*data-testid="picture-image"/)
    expect(h).toContain('Add an image')
    expect(h).toContain('data-testid="picture-image-file"')
    expect(h.split('<button').filter(c => /data-testid="way-(avatar|emoji|text)"/.test(c))).toHaveLength(3)
  })
})

describe('the three cards', () => {
  const cards = (h: string) => h.split('<button').filter(c => /data-testid="way-(avatar|emoji|text)"/.test(c))
  test('a radio group of three cards, each previewing the bot in that style', () => {
    registerPictures([{ bot: 'helperbot', picture: 'avatar' }])
    const h = html('helperbot')
    expect(h).toContain('role="radiogroup"')
    const c = cards(h)
    expect(c).toHaveLength(3)
    expect(c.map(x => /role="radio"/.test(x))).toEqual([true, true, true])
    expect(c[0]).toMatch(/data-kind="avatar"/)
    expect(c[1]).toMatch(/data-kind="emoji"/)
    expect(c[2]).toMatch(/data-kind="text"/)
    expect(c[2]).toContain('>HE<')
  })
  test('the chosen card is checked and carries the check mark; the others do not', () => {
    registerPictures([{ bot: 'helperbot', picture: 'emoji:🦊:teal' }])
    const c = cards(html('helperbot'))
    expect(c[1]).toContain('aria-checked="true"')
    expect(c[1]).toContain('data-testid="way-check"')
    expect(c[1]).toContain('🦊')
    expect(c[0]).toContain('aria-checked="false"')
    expect(c[0]).not.toContain('way-check')
    expect(c[2]).not.toContain('way-check')
  })
})

describe('saving a picture updates every view at once', () => {
  const fakeTimers = () => {
    const ticks: (() => void)[] = []
    return { ticks, timers: { setInterval: (fn: () => void) => { ticks.push(fn); return ticks.length - 1 }, clearInterval: (h: unknown) => { ticks[h as number] = () => {} } } }
  }
  const flush = () => new Promise<void>(r => queueMicrotask(() => queueMicrotask(r)))

  test('refreshBots primes the shared bots entry and notifies all readers before the next poll tick', async () => {
    const { ticks, timers } = fakeTimers()
    const store = createPollStore(undefined, timers)
    const initial = { bots: [{ bot: 'helperbot', running: true, channels: [] as string[] }] }
    const updated = { bots: [{ bot: 'helperbot', running: true, channels: [] as string[], picture: 'emoji:🦊:teal' }] }
    let reads = 0
    const sidebarSeen: unknown[] = []
    const nudgeSeen: unknown[] = []
    const stopA = store.subscribe('bots', async () => { reads++; return initial }, 15_000, () => sidebarSeen.push(store.get('bots').data))
    const stopB = store.subscribe('bots', async () => { reads++; return initial }, 15_000, () => nudgeSeen.push(store.get('bots').data))
    await flush()
    expect(reads).toBe(1)
    expect(ticks).toHaveLength(1)

    await refreshBots(store, async () => updated)
    expect(sidebarSeen.at(-1)).toEqual(updated)
    expect(nudgeSeen.at(-1)).toEqual(updated)
    expect(reads).toBe(1)
    stopA()
    stopB()
  })

  test('sidebar picture updates and the nudge hides from the same shared bots entry', async () => {
    const at = (href: string, fn: () => string) => {
      const [pathname, search = ''] = href.split('?')
      const had = Object.getOwnPropertyDescriptor(globalThis, 'location')
      Object.defineProperty(globalThis, 'location', { value: { pathname, search: search ? `?${search}` : '' }, configurable: true, writable: true })
      try { return fn() } finally {
        if (had) Object.defineProperty(globalThis, 'location', had); else delete (globalThis as { location?: unknown }).location
      }
    }
    const drawSidebar = () => at('/bot/helperbot/settings', () => renderToStaticMarkup(createElement(AppLayout, { route: parseRoute('/bot/helperbot/settings'), signOut: null })))
    const nudgeShown = () => {
      const data = pollStore.get<{ bots: { bot: string; picture?: string }[] }>('bots').data
      const mine = data?.bots.find(b => b.bot === 'helperbot')
      return showPictureNudge({ listed: !!data, chosen: !!mine?.picture, dismissed: false })
    }

    pollStore.prime('bots', { bots: [{ bot: 'helperbot', running: true, channels: [] }] })
    pollStore.prime('peers', { peers: [{ name: 'demo-host', self: true, reachable: true, ip: '', port: 0, bots: [] }] })
    pollStore.prime('states:helperbot', [{ bot: 'helperbot', state: 'ready', detail: '', channels: [] }])
    pollStore.prime('board-work', { bots: [] })
    pollStore.prime('board-waiting', { waiting: [] })

    expect(nudgeShown()).toBe(true)
    const before = drawSidebar()
    expect(before).toContain('data-kind="text"')
    expect(before).toContain('data-chosen="no"')

    await refreshBots(pollStore, async () => ({ bots: [{ bot: 'helperbot', running: true, channels: [], picture: 'emoji:🦊:teal' }] }))
    expect(nudgeShown()).toBe(false)
    const after = drawSidebar()
    expect(after).toContain('data-kind="emoji"')
    expect(after).toContain('data-chosen="yes"')
    expect(after).toContain('🦊')
  })

  test('PicturePicker refreshes shared bots on save and BotPage reads useBots instead of a separate bots poll', async () => {
    const picker = await Bun.file(new URL('../src/ui/components/PicturePicker.tsx', import.meta.url)).text()
    const botPage = await Bun.file(new URL('../src/ui/views/BotPage.tsx', import.meta.url)).text()
    expect(picker).toContain('await refreshBots()')
    expect(botPage).toContain('useBots()')
    expect(botPage).not.toContain('api.bots()')
  })
})
