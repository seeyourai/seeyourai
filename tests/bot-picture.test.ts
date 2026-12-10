// A bot's picture: what the setting allows (lib/bot/picture.ts), what is drawn for it (ui/bot-picture.ts,
// components/BotPicture.tsx), the route that sets it (commands/avatar-routes.ts) and the nudge. Example
// bots only.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createHoldGesture } from '../packages/talk-sdk/src/browser/hold-gesture.ts'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { createPageSDK } from '../packages/talk-sdk/src/browser/sdk.ts'
import { avatarRoutes, STILLS_PATH } from '../src/commands/avatar-routes.ts'
import {
  checkPicture, cleanPictureText, formatPicture, initialsOf, isOneEmoji, parsePicture, PICTURE_COLORS, PICTURE_INK, pictureColorOf,
} from '../src/lib/bot/picture.ts'
import { decidePicture, nudgeKey, showPictureNudge, STILL_FRAMES, STILLS_URL, stillFor } from '../src/ui/bot-picture.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport } from './talk-sdk-fakes.ts'
import { mkdtempSync } from './tmp'

const ui = (f: string) => import(`../src/ui/${f}`)
const { BotPicture } = (await ui('components/BotPicture.tsx')) as {
  BotPicture: (p: { bot: string; host?: string | null; size?: 'xs' | 'sm' | 'md' | 'lg'; status?: string; picture?: string | null; emoji?: string | null }) => ReactElement
}
const { registerPictures } = (await ui('bot-identity.ts')) as { registerPictures: (b: { bot: string; picture?: string; emoji?: string; avatarStill?: string }[]) => void }
const html = (p: Parameters<typeof BotPicture>[0]) => renderToStaticMarkup(createElement(BotPicture, p))

/** WCAG contrast ratio of two '#rrggbb' colours. */
function contrast(a: string, b: string): number {
  const lum = (h: string) => {
    const [r, g, bl] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!
  }
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x! + 0.05) / (y! + 0.05)
}

describe('the palette', () => {
  test('about ten colours, each readable with its ink and visible on the dark page', () => {
    expect(PICTURE_COLORS.length).toBeGreaterThanOrEqual(8)
    expect(new Set(PICTURE_COLORS.map(c => c.id)).size).toBe(PICTURE_COLORS.length)
    for (const c of PICTURE_COLORS) {
      expect([c.id, contrast(c.bg, PICTURE_INK) >= 4.5]).toEqual([c.id, true])
      expect([c.id, contrast(c.bg, '#0a0a0a') >= 3]).toEqual([c.id, true])
    }
  })
  test('a bot with nothing chosen gets one from its name: stable, and the same from any computer', () => {
    expect(pictureColorOf('helperbot')).toBe(pictureColorOf('helperbot'))
    expect(pictureColorOf('helperbot')).toBe(pictureColorOf('helperbot@demo-host'))
    const seen = new Set(['helperbot', 'gardenbot', 'researchbot', 'homebot', 'buildbot', 'codebot', 'mailbot', 'newsbot', 'plantbot', 'moneybot'].map(pictureColorOf))
    expect(seen.size).toBeGreaterThan(4)
  })
})

describe('what a picture may be', () => {
  test('one emoji, and only one', () => {
    for (const ok of ['🦊', '🧑‍🌾', '👍🏽', '🇸🇪', '❤️']) expect([ok, isOneEmoji(ok)]).toEqual([ok, true])
    for (const bad of ['', 'a', '🦊🦊', 'ab', '1', ' ', '🦊a', '<b>']) expect([bad, isOneEmoji(bad)]).toEqual([bad, false])
  })
  test('one or two letters or digits, upper-cased', () => {
    expect(cleanPictureText('gb')).toBe('GB')
    expect(cleanPictureText(' h ')).toBe('H')
    expect(cleanPictureText('7')).toBe('7')
    expect(cleanPictureText('é')).toBe('É')
    for (const bad of ['', 'abc', '🦊', 'a b', 'a:', '<>', '\n', 'a🦊']) expect([bad, cleanPictureText(bad)]).toEqual([bad, null])
  })
  test('the colour is one of the palette, never a free colour', () => {
    expect(checkPicture({ kind: 'text', text: 'GB', color: 'teal' })).toEqual({ ok: true, picture: { kind: 'text', text: 'GB', color: 'teal' } })
    for (const color of ['#ff0000', 'red', '', undefined, 3]) expect(checkPicture({ kind: 'emoji', emoji: '🦊', color }).ok).toBe(false)
  })
  test('bad kinds and shapes are refused with a reason', () => {
    for (const bad of [null, 'avatar', 7, {}, { kind: 'photo' }, { kind: 'emoji', emoji: 'no', color: 'teal' }, { kind: 'text', text: 'abc', color: 'teal' }]) {
      const r = checkPicture(bad)
      expect([bad, r.ok]).toEqual([bad, false])
      if (!r.ok) expect(r.error.length).toBeGreaterThan(5)
    }
    expect(checkPicture({ kind: 'avatar', color: 'ignored' })).toEqual({ ok: true, picture: { kind: 'avatar' } })
  })
  test('what is stored reads back the same, and a hand-edited value that is not valid is no picture', () => {
    expect(checkPicture({ kind: 'image' })).toEqual({ ok: true, picture: { kind: 'image' } })
    for (const v of ['avatar', 'image', 'emoji:🦊:amber', 'text:GB:teal', 'text:7:slate']) expect(formatPicture(parsePicture(v)!)).toBe(v)
    for (const bad of ['', '  ', 'emoji:🦊', 'emoji:🦊:neon', 'text:abc:teal', 'photo:x:teal', 'emoji:🦊:amber:extra', 'image:extra', 'AVATAR']) expect([bad, parsePicture(bad)]).toEqual([bad, null])
    expect(parsePicture(null)).toBeNull()
  })
  test('initials: the first two letters of the name, never of the host', () => {
    expect(initialsOf('helperbot')).toBe('HE')
    expect(initialsOf('farbot@demo-mac')).toBe('FA')
    expect(initialsOf('x')).toBe('X')
    expect(initialsOf('_9-ab')).toBe('9A')
  })
})

describe('what is drawn', () => {
  test('a chosen avatar is a still, in the frame nearest the colour of the bot', () => {
    const l = decidePicture({ bot: 'helperbot', picture: 'avatar' })
    expect(l).toEqual({ kind: 'avatar', frame: stillFor('helperbot'), chosen: true })
    expect(stillFor('helperbot')).toBeGreaterThanOrEqual(0)
    expect(stillFor('helperbot')).toBeLessThan(STILL_FRAMES)
    expect(stillFor('helperbot@demo-host')).toBe(stillFor('helperbot'))
  })
  test('a chosen emoji or letters sit on the chosen colour', () => {
    expect(decidePicture({ bot: 'helperbot', picture: 'emoji:🦊:teal' })).toMatchObject({ kind: 'emoji', emoji: '🦊', color: 'teal', chosen: true })
    expect(decidePicture({ bot: 'helperbot', picture: 'text:GB:rose' })).toMatchObject({ kind: 'text', text: 'GB', color: 'rose', chosen: true })
  })
  test('nothing chosen: BOT_EMOJI from before still counts; else two letters on a colour from the name', () => {
    expect(decidePicture({ bot: 'helperbot', emoji: '🧭' })).toMatchObject({ kind: 'emoji', emoji: '🧭', chosen: false, color: pictureColorOf('helperbot') })
    expect(decidePicture({ bot: 'helperbot' })).toMatchObject({ kind: 'text', text: 'HE', chosen: false, color: pictureColorOf('helperbot') })
    expect(decidePicture({ bot: 'helperbot', picture: 'rubbish', emoji: '' })).toMatchObject({ kind: 'text', text: 'HE', chosen: false })
  })
  test('a choice wins over the old emoji', () => {
    expect(decidePicture({ bot: 'helperbot', picture: 'text:GB:rose', emoji: '🧭' })).toMatchObject({ kind: 'text', text: 'GB' })
  })
  test('an image uses the still address when its version is known, and an emoji does not', () => {
    expect(decidePicture({ bot: 'helperbot', picture: 'image', still: 'v1' })).toEqual({ kind: 'image', chosen: true, src: '/api/bot/helperbot/avatar-still?v=v1' })
    expect(decidePicture({ bot: 'helperbot', picture: 'image' })).toEqual({ kind: 'image', chosen: true })
    expect(decidePicture({ bot: 'helperbot', picture: 'emoji:🦊:teal', still: 'v1' })).not.toHaveProperty('src')
  })
})

describe('BotPicture, drawn on the server', () => {
  test('emoji: the glyph on its colour, the page ink on it', () => {
    const h = html({ bot: 'helperbot', picture: 'emoji:🦊:teal' })
    expect(h).toContain('data-kind="emoji"')
    expect(h).toContain('🦊')
    expect(h).toContain('#2dd4bf')
    expect(h).toContain(PICTURE_INK)
  })
  test('letters: the characters, upper case', () => {
    const h = html({ bot: 'helperbot', picture: 'text:gb:rose' })
    expect(h).toContain('data-kind="text"')
    expect(h).toMatch(/>GB</)
  })
  test('an image is marked as one, and wears letters until its still is known', () => {
    const h = html({ bot: 'helperbot', picture: 'image' })
    expect(h).toContain('data-kind="image"')
    expect(h).toContain('data-picture-image')
    expect(h).toMatch(/>HE</)
    expect(h).toContain('bg-(--pic-bg)')
    expect(h).toContain('style="--pic-bg:')
    expect(h).toContain(`text-[${PICTURE_INK}]`)
    expect(h).not.toContain('<canvas')
  })
  test('avatar: a still from the sheet, never a canvas', () => {
    const h = html({ bot: 'helperbot', picture: 'avatar', size: 'lg' })
    expect(h).toContain('data-kind="avatar"')
    expect(h).toContain(STILLS_URL)
    expect(h).toContain(`background-size:${STILL_FRAMES * 100}% 100%`)
    expect(h).not.toContain('<canvas')
  })
  test('nothing set: two letters, marked as not chosen', () => {
    const h = html({ bot: 'farbot', host: 'demo-mac' })
    expect(h).toContain('data-chosen="no"')
    expect(h).toMatch(/>FA</)
  })
  test('the four sizes, and the corner mark', () => {
    for (const [size, px] of [['xs', 'size-5'], ['sm', 'size-7'], ['md', 'size-10'], ['lg', 'size-16']] as const) expect(html({ bot: 'helperbot', size })).toContain(px)
    const h = html({ bot: 'helperbot', status: 'working' })
    expect(h).toContain('data-testid="bot-picture-status"')
    expect(h).toContain('data-status="working"')
    expect(html({ bot: 'helperbot' })).not.toContain('bot-picture-status')
  })
  test("the page's list of bots feeds it: no setting is passed down", () => {
    registerPictures([{ bot: 'gardenbot', picture: 'text:GG:amber' }, { bot: 'oldbot', emoji: '🌱' }])
    expect(html({ bot: 'gardenbot' })).toMatch(/>GG</)
    expect(html({ bot: 'oldbot' })).toContain('🌱')
    registerPictures([{ bot: 'gardenbot' }])
    expect(html({ bot: 'gardenbot' })).toMatch(/>GA</)
  })
})

test('the Talk header and card show an orb when the chosen image has no still', async () => {
  type Piece = (props: Record<string, unknown>) => ReactElement
  const { TalkHeader } = (await ui('components/talk-header.tsx')) as { TalkHeader: Piece }
  const { OwnerStage } = (await ui('components/talk-parts.tsx')) as { OwnerStage: Piece }
  const bot = 'researchbot@demo-host'
  const clock = fakeClock()
  const { sdk } = createPageSDK({
    profile: 'owner', bot, kv: memoryKV(), transport: fakeTransport().t, recorder: fakeMic(clock).deps,
    speech: fakeSpeech().out, mic: true, secure: true, now: clock.now,
  })
  const state = sdk.getState()
  const noop = () => {}
  const gesture = createHoldGesture(clock, noop)
  const renderTalk = () => [
    renderToStaticMarkup(createElement(TalkHeader, {
      sdk, state, bot, bots: [], error: null, ask: false, onPick: noop, liveBlocked: false,
      expanded: false, onToggleExpanded: noop, full: false, onToggleFull: noop,
    })),
    renderToStaticMarkup(createElement(OwnerStage, { sdk, state, avail: null, gesture, now: 0, onPointerDown: noop })),
  ]
  try {
    registerPictures([{ bot, picture: 'image' }])
    for (const view of renderTalk()) {
      expect(view).toMatch(/class="bot-avatar-fallback">(?:<div class="talk-card-orb">)?<span class="psdk-orb /)
      expect(view).not.toContain('data-picture-image')
    }
    registerPictures([{ bot, picture: 'image', avatarStill: 'v1' }])
    for (const view of renderTalk()) {
      expect(view).toContain('<img src="/api/bot/researchbot%40demo-host/avatar-still?v=v1"')
      expect(view).not.toContain('class="bot-avatar-fallback"')
    }
  } finally {
    registerPictures([{ bot }])
    gesture.dispose()
  }
})

describe('the nudge', () => {
  test('only once the list is read, while nothing is chosen and it is not put away', () => {
    expect(showPictureNudge({ listed: false, chosen: false, dismissed: false })).toBe(false)
    expect(showPictureNudge({ listed: true, chosen: true, dismissed: false })).toBe(false)
    expect(showPictureNudge({ listed: true, chosen: false, dismissed: true })).toBe(false)
    expect(showPictureNudge({ listed: true, chosen: false, dismissed: false })).toBe(true)
  })
  test('put away per bot', () => {
    expect(nudgeKey('helperbot')).not.toBe(nudgeKey('gardenbot'))
  })
})

describe('the routes', () => {
  let root: string
  let bots: string
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-picture-')))
    bots = join(root, 'bots')
    mkdirSync(bots, { recursive: true })
    mkdirSync(join(root, 'helperbot'))
    writeFileSync(join(root, 'helperbot', 'CLAUDE.md'), 'mine')
    writeFileSync(join(bots, 'helperbot.env'), `BOT_DIR=${join(root, 'helperbot')}\nBOT_NAME=helperbot\nSOME_UNKNOWN_KEY=keep me\n`)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const o = () => ({ botsDir: bots, seeyouraiHome: root })
  const send = (body: unknown, access: 'full' | 'login' | 'host' = 'full', bot = 'helperbot', method = 'POST') => {
    const url = new URL(`http://127.0.0.1/api/bot/${bot}/picture`)
    return avatarRoutes(new Request(url.href, { method, body: JSON.stringify(body) }), url, { access }, o())
  }
  const env = () => readFileSync(join(bots, 'helperbot.env'), 'utf8')

  test('sets it, in the bot declaration, and keeps every other key', async () => {
    const r = (await send({ kind: 'emoji', emoji: '🦊', color: 'teal' }))!
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, picture: 'emoji:🦊:teal' })
    expect(env()).toMatch(/^BOT_PICTURE='?emoji:🦊:teal'?$/m)
    expect(env()).toContain('SOME_UNKNOWN_KEY=keep me')
    expect(env()).toContain('BOT_NAME=helperbot')
    await send({ kind: 'text', text: 'gb', color: 'rose' })
    expect(env()).toMatch(/^BOT_PICTURE='?text:GB:rose'?$/m)
    expect(((await send({ kind: 'image' }))!).status).toBe(200)
    expect(env()).toMatch(/^BOT_PICTURE='?image'?$/m)
    expect(env().match(/BOT_PICTURE/g)).toHaveLength(1)
  })
  test('"none" takes it away again', async () => {
    await send({ kind: 'avatar' })
    expect(env()).toMatch(/^BOT_PICTURE='?avatar'?$/m)
    expect(((await send({ kind: 'none' }))!).status).toBe(200)
    expect(env()).not.toContain('BOT_PICTURE')
    expect(env()).toContain('SOME_UNKNOWN_KEY=keep me')
  })
  test('not from a signed-out or host-only caller, and nothing is written', async () => {
    for (const access of ['login', 'host'] as const) expect([access, ((await send({ kind: 'avatar' }, access))!).status]).toEqual([access, 403])
    expect(env()).not.toContain('BOT_PICTURE')
  })
  test('bad values are refused with 400 and write nothing', async () => {
    for (const bad of [{ kind: 'emoji', emoji: 'two words', color: 'teal' }, { kind: 'emoji', emoji: '🦊', color: '#ff0000' }, { kind: 'text', text: 'toolong', color: 'teal' }, { kind: 'x' }, null]) {
      expect([bad, ((await send(bad))!).status]).toEqual([bad, 400])
    }
    expect(env()).not.toContain('BOT_PICTURE')
  })
  test('an unknown bot is 404, a path-like name is refused, and only POST is accepted', async () => {
    expect(((await send({ kind: 'avatar' }, 'full', 'nobot'))!).status).toBe(404)
    expect(((await send({ kind: 'avatar' }, 'full', '.hidden'))!).status).toBe(400)
    expect(((await send({ kind: 'avatar' }, 'full', 'helperbot', 'GET'))!).status).toBe(405)
  })
  test('the still sheet is served as webp, and asked about again', async () => {
    const url = new URL(`http://127.0.0.1${STILLS_PATH}`)
    const r = (await avatarRoutes(new Request(url.href), url, { access: 'login' }, o()))!
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('image/webp')
    const again = (await avatarRoutes(new Request(url.href, { headers: { 'if-none-match': r.headers.get('etag')! } }), url, { access: 'login' }, o()))!
    expect(again.status).toBe(304)
    const bytes = new Uint8Array(await r.arrayBuffer())
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('RIFF')
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe('WEBP')
  })
})
