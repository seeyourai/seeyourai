// The Picture section of a bot's Settings: one place to choose Avatar, Emoji or Letters; under Avatar a grid of
// the avatars to pick from (Eye-bot, the bot's own model, "Add your own (.vrm)"). Example bots only.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { avatarTiles, removeOwnPrompt, WAY_HINTS } from '../src/ui/bot-picture.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { PicturePicker } = (await ui('components/PicturePicker.tsx')) as { PicturePicker: (p: { bot: string }) => ReactElement }
const { registerPictures } = (await ui('bot-identity.ts')) as { registerPictures: (b: { bot: string; picture?: string; avatarStill?: string }[]) => void }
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
