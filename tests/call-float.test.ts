// The call float (src/ui/call-float.ts, components/CallFloat.tsx): while a call is live, every page but
// the call's own shows a small pill that leads back to it, sitting above the message box (never over
// its mic or send button). The rules are plain functions; here with made-up boxes, no browser.

import { describe, expect, test } from 'bun:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { callFloatPlace, callFloatShown, callHref, FLOAT_FLOOR, FLOAT_GAP, floatAnchor, floatEdge, HANG_UP_ARM_MS, hangUpTap, onBotPage, pickComposer, type Box } from '../src/ui/call-float.ts'

/** UI parts, loaded untyped (as the other UI tests do): this typecheck has no DOM. */
const ui = (f: string) => import(`../src/ui/${f}`)
type El = Parameters<typeof renderToStaticMarkup>[0]
const PHONE = { width: 390, height: 844 }
const box = (top: number, height: number, left = 0, width = 390): Box => ({ top, left, width, height })

describe('when the float shows', () => {
  test('only while a call is live, off the call\'s page, outside the canvas frame, with an agent', () => {
    const base = { liveOn: true, onTalk: false, embed: false, bot: 'helperbot' }
    expect(callFloatShown(base)).toBe(true)
    expect(callFloatShown({ ...base, liveOn: false })).toBe(false)
    expect(callFloatShown({ ...base, onTalk: true })).toBe(false)
    expect(callFloatShown({ ...base, embed: true })).toBe(false)
    expect(callFloatShown({ ...base, bot: null })).toBe(false)
  })

  test('a tap leads to the call: Talk with that agent', () => {
    expect(callHref('helperbot')).toBe('/talk?bot=helperbot')
    expect(callHref('helper bot@demo-host')).toBe('/talk?bot=helper%20bot%40demo-host')
  })
})

describe('where the float sits', () => {
  test('above the message box, by a gap: the box (its mic and send) is never under it', () => {
    const composer = box(780, 56)
    const p = callFloatPlace({ viewport: PHONE, composer })
    expect(p.bottom).toBe(844 - 780 + FLOAT_GAP)
    // The float's bottom edge, in page terms, is above the box's top.
    expect(PHONE.height - p.bottom).toBeLessThan(composer.top)
    expect(p.centerX).toBe(195)
  })

  test('a page with no message box: near the foot of the screen, in the middle', () => {
    expect(callFloatPlace({ viewport: PHONE, composer: null })).toEqual({ bottom: FLOAT_FLOOR, centerX: 195 })
    expect(callFloatPlace({ viewport: PHONE, composer: null, safeBottom: 34 })).toEqual({ bottom: FLOAT_FLOOR + 34, centerX: 195 })
  })

  test('a box off the screen, or not drawn, counts as none', () => {
    expect(callFloatPlace({ viewport: PHONE, composer: box(900, 56) }).bottom).toBe(FLOAT_FLOOR)
    expect(callFloatPlace({ viewport: PHONE, composer: box(-80, 56) }).bottom).toBe(FLOAT_FLOOR)
    expect(callFloatPlace({ viewport: PHONE, composer: box(780, 0) }).bottom).toBe(FLOAT_FLOOR)
  })

  test('the keyboard pushes the box up: the float rides above it', () => {
    const low = callFloatPlace({ viewport: PHONE, composer: box(780, 56) })
    const high = callFloatPlace({ viewport: PHONE, composer: box(420, 56) })
    expect(high.bottom - low.bottom).toBe(360)
  })

  test('on a wide screen it is centred on the chat, not on the window (the list of agents is at the left)', () => {
    const p = callFloatPlace({ viewport: { width: 1440, height: 900 }, composer: box(830, 50, 340, 760) })
    expect(p.centerX).toBe(720)
  })

  test('it sits inside the message list, above the list\'s foot, so it never straddles the list\'s border', () => {
    const list = box(120, 580, 340, 780)
    const composer = box(740, 50, 380, 700)
    const a = floatAnchor(composer, list)
    expect(a.top).toBe(700) // the list's foot, above the box (the live line sits between)
    expect(a.left).toBe(340)
    expect(a.width).toBe(780)
    const p = callFloatPlace({ viewport: { width: 1440, height: 900 }, composer: a })
    expect(900 - p.bottom).toBeLessThanOrEqual(700 - FLOAT_GAP)
    expect(p.centerX).toBe(730)
    // No list: the box itself.
    expect(floatAnchor(composer, null)).toEqual(composer)
    expect(floatAnchor(composer, box(0, 0))).toEqual(composer)
  })

  test('of several boxes, the visible one lowest on the screen', () => {
    expect(pickComposer([box(300, 40), box(780, 56), box(1200, 56)], 844)).toEqual(box(780, 56))
    expect(pickComposer([box(300, 0), box(-100, 56)], 844)).toBeNull()
    expect(pickComposer([], 844)).toBeNull()
  })
})

describe('the Call buttons while a call is live', () => {
  test('a bot\'s Call is drawn with no call on (no provider: nothing live), and its Text stays', async () => {
    const { ReachButtons } = await ui('components/ReachButtons.tsx')
    const html = renderToStaticMarkup(h(ReachButtons, { bot: 'helperbot' }))
    expect(html).toContain('Call helperbot')
    expect(html).toContain('Text helperbot')
  })

  test('a call live: no Call anywhere (the float is the way back), the Text stays, and a Call-only pair is gone', async () => {
    const { ReachButtons } = await ui('components/ReachButtons.tsx')
    const { CallContext } = await ui('CallSession.tsx')
    const session = { bot: 'helperbot', state: { live: { on: true } } }
    const inCall = (el: El) => renderToStaticMarkup(h(CallContext.Provider, { value: session }, el))
    const both = inCall(h(ReachButtons, { bot: 'gardenbot' }))
    expect(both).not.toContain('Call gardenbot')
    expect(both).toContain('Text gardenbot')
    expect(inCall(h(ReachButtons, { bot: 'helperbot', showText: false }))).toBe('')
  })
})

describe('the float\'s hang-up takes two taps', () => {
  test('the first tap arms it; a second soon after ends the call', () => {
    const t0 = 1_000_000
    expect(hangUpTap(null, t0)).toBe('arm')
    expect(hangUpTap(t0, t0 + 400)).toBe('end')
    expect(hangUpTap(t0, t0 + HANG_UP_ARM_MS - 1)).toBe('end')
  })

  test('a second tap after the wait arms it again instead of ending', () => {
    const t0 = 1_000_000
    expect(hangUpTap(t0, t0 + HANG_UP_ARM_MS)).toBe('arm')
    expect(hangUpTap(t0, t0 + 60_000)).toBe('arm')
    // A clock that went back is not a second tap.
    expect(hangUpTap(t0, t0 - 5)).toBe('arm')
  })
})

describe('on the agent\'s own pages the float says "Back to call"', () => {
  test('its chat, a tab or a card is its page; another bot\'s or Home is not', () => {
    expect(onBotPage('/bot/helperbot', 'helperbot')).toBe(true)
    expect(onBotPage('/bot/helperbot/board', 'helperbot')).toBe(true)
    expect(onBotPage('/bot/helperbot?x=1', 'helperbot')).toBe(true)
    expect(onBotPage('/bot/helperbot2', 'helperbot')).toBe(false)
    expect(onBotPage('/bot/gardenbot', 'helperbot')).toBe(false)
    expect(onBotPage('/', 'helperbot')).toBe(false)
  })
})

describe('the float\'s edge', () => {
  test('neutral while listening; blue speaking; amber muted; never green', () => {
    expect(floatEdge({ muted: false, speaking: false })).toBe('border-line')
    expect(floatEdge({ muted: false, speaking: true })).toBe('border-info/70')
    expect(floatEdge({ muted: true, speaking: false })).toBe('border-warn/70')
    expect(floatEdge({ muted: true, speaking: true })).toBe('border-warn/70')
  })
})

describe('the controls row with the keyboard open', () => {
  test('is compact: about 40px buttons, no words, End kept in the middle', async () => {
    const css = await Bun.file(new URL('../src/ui/styles.css', import.meta.url)).text()
    const rules = css.split('\n').filter(l => l.startsWith('html.vv-keyboard .call-pill')).join('\n')
    expect(rules).toContain('.call-word { display: none; }')
    expect(rules).toContain('height: 40px')
    expect(rules).toContain('padding-top: 4px')
    const src = await Bun.file(new URL('../src/ui/components/call-in-chat.tsx', import.meta.url)).text()
    // The words and the End button carry the hooks the rules use, and End stays the middle column.
    expect(src).toContain('call-word')
    expect(src).toContain('grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]')
    expect(src).toMatch(/call-end call-btn/)
  })
})

describe('with a canvas sheet up on a phone', () => {
  const base = { viewport: PHONE, composer: box(780, 56), headerBottom: 56, sheetHeaderBottom: 120 }
  test('at peek and half the float is under the page header, not over the foot the sheet covers', () => {
    for (const sheet of ['peek', 'half'] as const) {
      const p = callFloatPlace({ ...base, sheet })
      expect(p.top).toBe(56 + FLOAT_GAP)
      expect(p.centerX).toBe(195)
    }
  })
  test('at full it is under the sheet\'s own header', () => {
    expect(callFloatPlace({ ...base, sheet: 'full' }).top).toBe(120 + FLOAT_GAP)
  })
  test('with no sheet it is as before (above the message box, no top)', () => {
    expect(callFloatPlace({ ...base, sheet: null }).top).toBeUndefined()
    expect(callFloatPlace(base).bottom).toBe(Math.round(844 - 780 + FLOAT_GAP))
  })
})
