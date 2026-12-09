import { describe, expect, test } from 'bun:test'
import {
  canUseTalkHotkey, createTalkHotkey, HOTKEY_HINTS, HOTKEY_TAP_MS,
  hotkeyHint, hotkeyStep, IDLE_HOTKEY, isCancelKey, isHotkeyRelease, isSendKey, isTalkHotkey,
  type HotkeyAction,
} from '../src/ui/talk-hotkey.ts'

describe('key matchers', () => {
  test('isTalkHotkey matches Ctrl+Space and rejects Cmd+Space / Alt / Shift', () => {
    expect(isTalkHotkey({ code: 'Space', ctrlKey: true })).toBe(true)
    expect(isTalkHotkey({ code: 'Space', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })).toBe(true)
    expect(isTalkHotkey({ code: 'Space', metaKey: true })).toBe(false)
    expect(isTalkHotkey({ code: 'Space', ctrlKey: true, metaKey: true })).toBe(false)
    expect(isTalkHotkey({ code: 'Space', ctrlKey: true, altKey: true })).toBe(false)
    expect(isTalkHotkey({ code: 'Space', ctrlKey: true, shiftKey: true })).toBe(false)
    expect(isTalkHotkey({ code: 'Space' })).toBe(false)
    expect(isTalkHotkey({ code: 'KeyA', ctrlKey: true })).toBe(false)
  })

  test('isHotkeyRelease matches Space or Control only while pressing', () => {
    expect(isHotkeyRelease({ code: 'Space' }, 'pressing')).toBe(true)
    expect(isHotkeyRelease({ key: 'Control' }, 'pressing')).toBe(true)
    expect(isHotkeyRelease({ code: 'Space' }, 'idle')).toBe(false)
    expect(isHotkeyRelease({ code: 'Space' }, 'latched')).toBe(false)
    expect(isHotkeyRelease({ key: 'Enter' }, 'pressing')).toBe(false)
  })

  test('isSendKey matches Ctrl+Space or plain non-composing Enter while latched', () => {
    expect(isSendKey({ code: 'Space', ctrlKey: true }, 'latched')).toBe(true)
    expect(isSendKey({ key: 'Enter' }, 'latched')).toBe(true)
    expect(isSendKey({ key: 'Enter', isComposing: true }, 'latched')).toBe(false)
    expect(isSendKey({ key: 'Enter', shiftKey: true }, 'latched')).toBe(false)
    expect(isSendKey({ key: 'Enter' }, 'pressing')).toBe(false)
    expect(isSendKey({ key: 'Enter' }, 'idle')).toBe(false)
  })

  test('isCancelKey matches Escape in pressing or latched', () => {
    expect(isCancelKey({ key: 'Escape' }, 'pressing')).toBe(true)
    expect(isCancelKey({ key: 'Escape' }, 'latched')).toBe(true)
    expect(isCancelKey({ key: 'Escape' }, 'idle')).toBe(false)
    expect(isCancelKey({ key: 'Escape', ctrlKey: true }, 'pressing')).toBe(false)
  })
})

describe('canUseTalkHotkey', () => {
  test('only enabled when chat is open, bot chosen, not in call, not blocked, not busy', () => {
    const ok = { bot: 'helperbot', expanded: false, liveOn: false, blocked: false, busy: false }
    expect(canUseTalkHotkey(ok)).toBe(true)
    expect(canUseTalkHotkey({ ...ok, bot: null })).toBe(false)
    expect(canUseTalkHotkey({ ...ok, bot: '' })).toBe(false)
    expect(canUseTalkHotkey({ ...ok, expanded: true })).toBe(false)
    expect(canUseTalkHotkey({ ...ok, liveOn: true })).toBe(false)
    expect(canUseTalkHotkey({ ...ok, blocked: true })).toBe(false)
    expect(canUseTalkHotkey({ ...ok, busy: true })).toBe(false)
  })
})

describe('hotkeyStep: hold vs tap state machine', () => {
  test('hold >= HOTKEY_TAP_MS: down starts, up stops and sends', () => {
    const r1 = hotkeyStep(IDLE_HOTKEY, { type: 'down', t: 1000 })
    expect(r1.state).toEqual({ phase: 'pressing', pressedAt: 1000 })
    expect(r1.action).toBe('start')

    const r2 = hotkeyStep(r1.state, { type: 'up', t: 1000 + HOTKEY_TAP_MS })
    expect(r2.state).toEqual(IDLE_HOTKEY)
    expect(r2.action).toBe('stop')
  })

  test('quick tap < HOTKEY_TAP_MS: latches on release, next down or Enter stops and sends', () => {
    const r1 = hotkeyStep(IDLE_HOTKEY, { type: 'down', t: 1000 })
    expect(r1.action).toBe('start')

    const r2 = hotkeyStep(r1.state, { type: 'up', t: 1000 + HOTKEY_TAP_MS - 1 })
    expect(r2.state).toEqual({ phase: 'latched', pressedAt: null })
    expect(r2.action).toBeNull()

    // Second tap stops and sends; its subsequent keyup in idle is a no-op.
    const r3 = hotkeyStep(r2.state, { type: 'down', t: 2500 })
    expect(r3.state).toEqual(IDLE_HOTKEY)
    expect(r3.action).toBe('stop')

    const r4 = hotkeyStep(r3.state, { type: 'up', t: 2600 })
    expect(r4.state).toEqual(IDLE_HOTKEY)
    expect(r4.action).toBeNull()

    // Enter while latched also stops and sends.
    const rEnter = hotkeyStep(r2.state, { type: 'enter' })
    expect(rEnter.state).toEqual(IDLE_HOTKEY)
    expect(rEnter.action).toBe('stop')
  })

  test('Escape and hidden cancel from pressing or latched', () => {
    const pressing = hotkeyStep(IDLE_HOTKEY, { type: 'down', t: 100 }).state
    const latched = hotkeyStep(pressing, { type: 'up', t: 200 }).state

    expect(hotkeyStep(pressing, { type: 'escape' })).toEqual({ state: IDLE_HOTKEY, action: 'cancel' })
    expect(hotkeyStep(latched, { type: 'escape' })).toEqual({ state: IDLE_HOTKEY, action: 'cancel' })
    expect(hotkeyStep(pressing, { type: 'hidden' })).toEqual({ state: IDLE_HOTKEY, action: 'cancel' })
    expect(hotkeyStep(latched, { type: 'hidden' })).toEqual({ state: IDLE_HOTKEY, action: 'cancel' })
    expect(hotkeyStep(IDLE_HOTKEY, { type: 'escape' })).toEqual({ state: IDLE_HOTKEY, action: null })
  })

  test('blur resolves pressing by timing and leaves latched alone', () => {
    const pressing = hotkeyStep(IDLE_HOTKEY, { type: 'down', t: 1000 }).state
    const latched = hotkeyStep(pressing, { type: 'up', t: 1100 }).state

    // Quick blur while pressing -> latches rather than wedging.
    const b1 = hotkeyStep(pressing, { type: 'blur', t: 1100 })
    expect(b1.state.phase).toBe('latched')
    expect(b1.action).toBeNull()

    // Long blur while pressing -> stops and sends.
    const b2 = hotkeyStep(pressing, { type: 'blur', t: 1500 })
    expect(b2.state).toEqual(IDLE_HOTKEY)
    expect(b2.action).toBe('stop')

    // Blur while latched -> keeps recording.
    const b3 = hotkeyStep(latched, { type: 'blur', t: 2000 })
    expect(b3.state).toEqual(latched)
    expect(b3.action).toBeNull()
  })

  test('ended resets to idle without action', () => {
    const pressing = hotkeyStep(IDLE_HOTKEY, { type: 'down', t: 100 }).state
    expect(hotkeyStep(pressing, { type: 'ended' })).toEqual({ state: IDLE_HOTKEY, action: null })
  })

  test('hotkeyHint returns expected strings per phase', () => {
    expect(hotkeyHint('idle')).toBeNull()
    expect(hotkeyHint('pressing')).toBe(HOTKEY_HINTS.hold)
    expect(hotkeyHint('latched')).toBe(HOTKEY_HINTS.tap)
  })
})

describe('createTalkHotkey with injected clock', () => {
  test('drives hold, tap, enter, escape, and subscriber notifications', () => {
    let now = 1000
    const actions: Exclude<HotkeyAction, null>[] = []
    const hk = createTalkHotkey({ now: () => now }, a => actions.push(a))
    const hints: (string | null)[] = []
    const unsub = hk.subscribe(() => hints.push(hk.getHint()))

    // Tap (< 300ms) -> latch -> Enter sends
    hk.down()
    expect(hk.getPhase()).toBe('pressing')
    expect(hk.getHint()).toBe('Release to send · Esc to cancel')
    now += 150
    hk.up()
    expect(hk.getPhase()).toBe('latched')
    expect(hk.getHint()).toBe('Ctrl+Space to send · Esc to cancel')
    now += 2000
    hk.enter()
    expect(hk.getPhase()).toBe('idle')
    expect(hk.getHint()).toBeNull()

    // Hold (>= 300ms) -> release sends
    hk.down()
    now += 400
    hk.up()
    expect(hk.getPhase()).toBe('idle')

    // Tap -> Esc cancels
    hk.down()
    now += 100
    hk.up()
    hk.escape()
    expect(hk.getPhase()).toBe('idle')

    expect(actions).toEqual(['start', 'stop', 'start', 'stop', 'start', 'cancel'])
    expect(hints).toEqual([
      'Release to send · Esc to cancel',
      'Ctrl+Space to send · Esc to cancel',
      null,
      'Release to send · Esc to cancel',
      null,
      'Release to send · Esc to cancel',
      'Ctrl+Space to send · Esc to cancel',
      null,
    ])
    unsub()
  })
})
