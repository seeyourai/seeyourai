// The live browser's keyboard, its pop-out window and the phone sheet that goes to the top of the screen.
// Pure rules only: no Chrome, no sockets, no timers.

import { describe, expect, test } from 'bun:test'
import { canPopOut, browserPopoutHref, messagesForInput, paneHidden } from '../src/ui/canvas/browser-input.ts'
import { FULL_TOP_PX, snapPoints, tapExpand, topClearFor } from '../src/ui/canvas/sheet.ts'
import { fitViewer } from '../src/lib/browser/cdp-screencast.ts'

// By a variable: a fixed path would put browser code in the server's typecheck.
const ui = (p: string) => import(`../src/ui/${p}`)
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): { kind: string; bot?: string; unknown?: true } }

describe('typing on the live browser', () => {
  test('a typed character or a paste is text for the page', () => {
    expect(messagesForInput('insertText', 'a')).toEqual([{ t: 'text', text: 'a' }])
    expect(messagesForInput('insertFromPaste', 'hello world')).toEqual([{ t: 'text', text: 'hello world' }])
    expect(messagesForInput('insertText', null)).toEqual([])
  })
  test('a phone keyboard\'s Backspace and Enter (no keydown of their own) become key presses', () => {
    expect(messagesForInput('deleteContentBackward', null)).toEqual([
      { t: 'key', type: 'keyDown', key: 'Backspace', code: 'Backspace', keyCode: 8, modifiers: 0 },
      { t: 'key', type: 'keyUp', key: 'Backspace', code: 'Backspace', keyCode: 8, modifiers: 0 },
    ])
    expect(messagesForInput('insertLineBreak', null).map(m => (m as { key: string }).key)).toEqual(['Enter', 'Enter'])
  })
  test('an edit that is not ours is left alone', () => {
    expect(messagesForInput('historyUndo', null)).toEqual([])
    expect(messagesForInput('insertCompositionText', 'x')).toEqual([])
  })
})

describe('the pop-out window', () => {
  test('its address names the bot and parses to the live browser page', () => {
    expect(browserPopoutHref('helperbot')).toBe('/browser?bot=helperbot')
    expect(parseRoute('/browser?bot=helperbot')).toMatchObject({ kind: 'browser', bot: 'helperbot' })
    expect(parseRoute('/browser')).toMatchObject({ unknown: true })
  })
  test('only a desktop-width screen with a mouse is offered it; a phone is not', () => {
    expect(canPopOut(1440, false)).toBe(true)
    expect(canPopOut(390, true)).toBe(false)
    expect(canPopOut(820, true)).toBe(false)
    expect(canPopOut(500, false)).toBe(false)
  })
})

describe('sharpness follows the viewer\'s real size', () => {
  test('the page viewport is the pane in CSS pixels and the picture its device pixels', () => {
    expect(fitViewer({ width: 800, height: 600, scale: 2 })).toMatchObject({ cssWidth: 800, cssHeight: 600, deviceScaleFactor: 2, mobile: false, maxWidth: 1600, maxHeight: 1200 })
  })
  test('a phone pane gets a phone layout at a pixel ratio of at most 2', () => {
    expect(fitViewer({ width: 390, height: 844, scale: 3 })).toMatchObject({ cssWidth: 390, cssHeight: 844, deviceScaleFactor: 2, mobile: true })
  })
})

describe('one view at a time', () => {
  test('the pane steps aside when its pop-out opens and returns when it closes', () => {
    expect(paneHidden(false, { t: 'open', bot: 'helperbot' }, 'helperbot')).toBe(true)
    expect(paneHidden(true, { t: 'closed', bot: 'helperbot' }, 'helperbot')).toBe(false)
  })
  test('another agent\'s window and a ping change nothing', () => {
    expect(paneHidden(false, { t: 'open', bot: 'otherbot' }, 'helperbot')).toBe(false)
    expect(paneHidden(true, { t: 'closed', bot: 'otherbot' }, 'helperbot')).toBe(true)
    expect(paneHidden(true, { t: 'ping', bot: 'helperbot' }, 'helperbot')).toBe(true)
  })
})

describe('the phone sheet for the live browser', () => {
  test('it reaches the very top of the screen, other canvases still leave the top bar', () => {
    expect(topClearFor('browser')).toBe(0)
    expect(topClearFor('view')).toBe(FULL_TOP_PX)
    expect(snapPoints(0, 844, 0, topClearFor('browser'))[2]).toBe('844px')
    expect(snapPoints(0, 844, 24, topClearFor('browser'))[2]).toBe('820px')
    expect(snapPoints(0, 844)[2]).toBe('780px')
  })
  test('the expand button fills the screen and comes back to half', () => {
    expect(tapExpand('half')).toBe('full')
    expect(tapExpand('peek')).toBe('full')
    expect(tapExpand('full')).toBe('half')
  })
})
