// The hold gesture of the recording bar (packages/talk-sdk/src/browser/hold-gesture.ts): the state
// machine step by step, the timer text, and the controller on a manual clock. No screen, no mic.

import { describe, expect, test } from 'bun:test'
import {
  CANCEL_DRAG_PX, CANCELLED_FLASH_MS, classifyDrag, createHoldGesture, DRAG_HYSTERESIS_PX, gestureStep, IDLE, liveHoldRelease, LOCK_DRAG_PX, timerText,
  type GestureAction, type GestureEvent, type GestureState,
} from '../packages/talk-sdk/src/browser/hold-gesture.ts'
import { fakeClock } from './talk-sdk-fakes.ts'

const at = (x: number, y: number) => ({ x, y })
/** Run events through the machine from idle; the actions come out in order. */
function run(events: GestureEvent[], from: GestureState = IDLE) {
  let state = from
  const actions: GestureAction[] = []
  const phases: string[] = []
  for (const e of events) {
    const r = gestureStep(state, e)
    state = r.state
    if (r.action) actions.push(r.action)
    phases.push(state.phase)
  }
  return { state, actions, phases }
}
const down = (x = 200, y = 400): GestureEvent => ({ type: 'down', at: at(x, y) })
const move = (dx: number, dy: number, x = 200, y = 400): GestureEvent => ({ type: 'move', at: at(x + dx, y + dy) })

describe('timerText', () => {
  test('m:ss, whole seconds, never negative', () => {
    expect([0, 999, 1000, 3000, 59_999, 60_000, 65_000, 600_000, 3_725_000].map(timerText))
      .toEqual(['0:00', '0:00', '0:01', '0:03', '0:59', '1:00', '1:05', '10:00', '62:05'])
    expect([-5, NaN, Infinity].map(timerText)).toEqual(['0:00', '0:00', '0:00'])
  })
})

describe('classifyDrag', () => {
  test('the thresholds: sideways arms a cancel, up locks, a small drag is a hold', () => {
    expect(classifyDrag('holding', CANCEL_DRAG_PX - 1, 0)).toBe('holding')
    expect(classifyDrag('holding', CANCEL_DRAG_PX, 0)).toBe('armed-cancel')
    expect(classifyDrag('holding', -CANCEL_DRAG_PX, 0)).toBe('armed-cancel') // either way
    expect(classifyDrag('holding', 0, -(LOCK_DRAG_PX - 1))).toBe('holding')
    expect(classifyDrag('holding', 0, -LOCK_DRAG_PX)).toBe('locked')
    expect(classifyDrag('holding', 0, LOCK_DRAG_PX * 2)).toBe('holding') // down is nothing
  })
  test('a diagonal goes by the longer side', () => {
    expect(classifyDrag('holding', 100, -90)).toBe('armed-cancel')
    expect(classifyDrag('holding', 90, -100)).toBe('locked')
    expect(classifyDrag('holding', 100, 120)).toBe('holding') // mostly downwards
  })
  test('an armed cancel needs a little less to stay armed (no flicker on the line)', () => {
    expect(classifyDrag('holding', CANCEL_DRAG_PX - 1, 0)).toBe('holding')
    expect(classifyDrag('armed-cancel', CANCEL_DRAG_PX - 1, 0)).toBe('armed-cancel')
    expect(classifyDrag('armed-cancel', CANCEL_DRAG_PX - DRAG_HYSTERESIS_PX, 0)).toBe('armed-cancel')
    expect(classifyDrag('armed-cancel', CANCEL_DRAG_PX - DRAG_HYSTERESIS_PX - 1, 0)).toBe('holding')
  })
})

describe('gestureStep', () => {
  test('a plain hold: down starts, release stops', () => {
    const r = run([down(), { type: 'up' }])
    expect(r.phases).toEqual(['holding', 'sent'])
    expect(r.actions).toEqual(['start', 'stop'])
  })
  test('drag past the line and let go: cancelled, never stopped', () => {
    const r = run([down(), move(-60, 0), move(-85, 4), { type: 'up' }])
    expect(r.phases).toEqual(['holding', 'holding', 'armed-cancel', 'cancelled'])
    expect(r.actions).toEqual(['start', 'cancel'])
  })
  test('drag past the line and back before release: not cancelled', () => {
    const r = run([down(), move(-100, 0), move(-20, 0), { type: 'up' }])
    expect(r.phases).toEqual(['holding', 'armed-cancel', 'holding', 'sent'])
    expect(r.actions).toEqual(['start', 'stop'])
  })
  test('drag up: locked; letting go then does nothing; Send stops it', () => {
    const r = run([down(), move(0, -90), { type: 'up' }])
    expect(r.phases).toEqual(['holding', 'locked', 'locked'])
    expect(r.actions).toEqual(['start'])
    const sent = run([{ type: 'send' }], r.state)
    expect(sent.phases).toEqual(['sent'])
    expect(sent.actions).toEqual(['stop'])
  })
  test('locked: Cancel cancels; Escape cancels; moves no longer matter', () => {
    const locked = run([down(), move(0, -90)]).state
    expect(run([move(-200, 0)], locked).state.phase).toBe('locked')
    expect(run([{ type: 'cancel' }], locked).actions).toEqual(['cancel'])
    expect(run([{ type: 'cancel' }], locked).phases).toEqual(['cancelled'])
    expect(run([{ type: 'escape' }], locked).actions).toEqual(['cancel'])
  })
  test('Send and Cancel only exist when locked', () => {
    const held = run([down()]).state
    expect(run([{ type: 'send' }, { type: 'cancel' }], held).actions).toEqual([])
    expect(run([{ type: 'send' }, { type: 'cancel' }]).actions).toEqual([])
  })
  test('a key: no point, so nothing to drag; Escape cancels it; release sends', () => {
    const key: GestureEvent = { type: 'down', at: null }
    expect(run([key, move(-300, 0), { type: 'up' }]).actions).toEqual(['start', 'stop'])
    expect(run([key, { type: 'escape' }]).actions).toEqual(['start', 'cancel'])
  })
  test('Escape when nothing is held does nothing', () => {
    expect(run([{ type: 'escape' }]).actions).toEqual([])
    expect(run([{ type: 'escape' }]).state).toEqual(IDLE)
  })
  test('Escape while armed cancels', () => {
    expect(run([down(), move(-100, 0), { type: 'escape' }]).actions).toEqual(['start', 'cancel'])
  })
  test('pointercancel is a release that never cancels (as the button always did); locked ignores it', () => {
    expect(run([down(), { type: 'abort' }]).actions).toEqual(['start', 'stop'])
    expect(run([down(), move(-100, 0), { type: 'abort' }]).actions).toEqual(['start', 'stop'])
    expect(run([down(), move(0, -100), { type: 'abort' }]).actions).toEqual(['start'])
  })
  test('the page hidden cancels in every held phase, quietly (no "Cancelled")', () => {
    for (const moves of [[], [move(-100, 0)], [move(0, -100)]]) {
      const r = run([down(), ...moves, { type: 'hidden' }])
      expect(r.actions).toEqual(['start', 'cancel'])
      expect(r.state).toEqual(IDLE)
    }
    expect(run([{ type: 'hidden' }]).actions).toEqual([])
  })
  test('a second down while held is ignored; one after the end starts again', () => {
    expect(run([down(), down(10, 10)]).actions).toEqual(['start'])
    expect(run([down(), { type: 'up' }, down()]).actions).toEqual(['start', 'stop', 'start'])
    expect(run([down(), move(-100, 0), { type: 'up' }, down()]).actions).toEqual(['start', 'cancel', 'start'])
  })
  test('the drag is measured from where the finger went down', () => {
    const r = run([down(37, 500), move(-85, 0, 37, 500)])
    expect(r.state).toMatchObject({ phase: 'armed-cancel', dx: -85, dy: 0 })
  })
  test('the timer starts when the recorder does, once', () => {
    const r = run([down(), { type: 'recording', t: 5000 }, { type: 'recording', t: 9000 }])
    expect(r.state.startedAt).toBe(5000)
    expect(run([{ type: 'recording', t: 1 }]).state.startedAt).toBeNull() // nothing held
  })
  test('ended and reset let go of everything without an action', () => {
    expect(run([down(), move(0, -100), { type: 'ended' }])).toMatchObject({ state: IDLE, actions: ['start'] })
    expect(run([down(), { type: 'up' }, { type: 'reset' }]).state).toEqual(IDLE)
  })
})

describe('createHoldGesture', () => {
  function rig() {
    const clock = fakeClock()
    const acts: string[] = []
    const g = createHoldGesture(clock, a => acts.push(a))
    let shown = 0
    g.subscribe(() => { shown++ })
    return { clock, g, acts, get shown() { return shown } }
  }

  test('the bar: timer from the recorder start, one change per second, cleared at the end', () => {
    const r = rig()
    expect(r.g.getView()).toMatchObject({ phase: 'idle', active: false, time: '0:00' })
    r.g.down(at(100, 300))
    expect(r.acts).toEqual(['start'])
    expect(r.g.getView()).toMatchObject({ phase: 'holding', active: true, time: '0:00', draggable: true })
    r.clock.advance(700) // the mic takes a moment: no time passes on the bar
    expect(r.g.getView().time).toBe('0:00')
    r.g.recording()
    const before = r.shown
    r.clock.advance(999)
    expect(r.g.getView().time).toBe('0:00')
    expect(r.shown).toBe(before)
    r.clock.advance(1)
    expect(r.g.getView().time).toBe('0:01')
    r.clock.advance(2000)
    expect(r.g.getView().time).toBe('0:03')
    expect(r.shown).toBe(before + 3)
    r.g.up()
    expect(r.acts).toEqual(['start', 'stop'])
    expect(r.g.getView()).toMatchObject({ phase: 'idle', active: false, time: '0:00' })
    expect(r.clock.pending()).toBe(0) // no ticking left behind
  })

  test('armed: the view says so, un-arms on the way back; release cancels and "Cancelled" goes by itself', () => {
    const r = rig()
    r.g.down(at(300, 600)); r.g.recording()
    r.g.move(at(300 - 90, 600))
    expect(r.g.getView()).toMatchObject({ phase: 'armed-cancel', armed: true, dx: -90 })
    r.g.move(at(300 - 30, 600))
    expect(r.g.getView()).toMatchObject({ armed: false, phase: 'holding' })
    r.g.move(at(300 - 120, 600))
    r.g.up()
    expect(r.acts).toEqual(['start', 'cancel'])
    expect(r.g.getView()).toMatchObject({ phase: 'cancelled', cancelled: true, active: false })
    r.clock.advance(CANCELLED_FLASH_MS - 1)
    expect(r.g.getView().cancelled).toBe(true)
    r.clock.advance(1)
    expect(r.g.getView()).toMatchObject({ phase: 'idle', cancelled: false })
    expect(r.clock.pending()).toBe(0)
  })

  test('a new hold during "Cancelled" starts at once and the old flash does not end it', () => {
    const r = rig()
    r.g.down(at(300, 600)); r.g.move(at(100, 600)); r.g.up()
    expect(r.g.getView().cancelled).toBe(true)
    r.clock.advance(300)
    r.g.down(at(300, 600)); r.g.recording()
    expect(r.g.getView()).toMatchObject({ phase: 'holding', cancelled: false })
    r.clock.advance(CANCELLED_FLASH_MS)
    expect(r.g.getView().phase).toBe('holding')
    expect(r.acts).toEqual(['start', 'cancel', 'start'])
  })

  test('locked: the timer runs on with the finger up; Send stops, Cancel cancels', () => {
    const r = rig()
    r.g.down(at(300, 600)); r.g.recording()
    r.g.move(at(300, 600 - 100))
    expect(r.g.getView()).toMatchObject({ phase: 'locked', locked: true, active: true })
    r.g.up()
    r.clock.advance(65_000)
    expect(r.g.getView()).toMatchObject({ locked: true, time: '1:05' })
    expect(r.acts).toEqual(['start'])
    r.g.send()
    expect(r.acts).toEqual(['start', 'stop'])
    expect(r.g.getView().phase).toBe('idle')
    r.g.down(at(300, 600)); r.g.move(at(300, 400)); r.g.cancel()
    expect(r.acts).toEqual(['start', 'stop', 'start', 'cancel'])
    expect(r.g.getView().cancelled).toBe(true)
  })

  test('Escape on a held key cancels; hidden cancels without the flash; ended lets go quietly', () => {
    const r = rig()
    r.g.down(null); r.g.recording()
    expect(r.g.getView().draggable).toBe(false)
    r.g.escape()
    expect(r.acts).toEqual(['start', 'cancel'])
    r.clock.advance(CANCELLED_FLASH_MS)
    r.g.down(at(1, 1)); r.g.hidden()
    expect(r.acts).toEqual(['start', 'cancel', 'start', 'cancel'])
    expect(r.g.getView().phase).toBe('idle')
    r.g.down(at(1, 1)); r.g.recording(); r.g.ended()
    expect(r.acts).toHaveLength(5)
    expect(r.g.getView().phase).toBe('idle')
    expect(r.clock.pending()).toBe(0)
  })

  test('dispose clears the timers and ignores what comes after', () => {
    const r = rig()
    r.g.down(at(1, 1)); r.g.recording()
    expect(r.clock.pending()).toBe(1)
    r.g.dispose()
    expect(r.clock.pending()).toBe(0)
    r.g.up()
    expect(r.acts).toEqual(['start'])
  })
})

describe('liveHoldRelease: how a hold inside Live is let go', () => {
  test('let go, a lost pointer, a hidden page, lost focus: sent (the kit sends only if somebody spoke); Escape throws it away', () => {
    expect(liveHoldRelease('up')).toEqual({ send: true })
    expect(liveHoldRelease('abort')).toEqual({ send: true })
    expect(liveHoldRelease('hidden')).toEqual({ send: true })
    expect(liveHoldRelease('blur')).toEqual({ send: true })
    expect(liveHoldRelease('escape')).toEqual({ send: false })
  })
  test('the one-button toggle (latch): only a finger or key let go asks to latch a tap; a lost pointer, a hidden page, lost focus never do', () => {
    expect(liveHoldRelease('up', true)).toEqual({ send: true, latch: true })
    expect(liveHoldRelease('abort', true)).toEqual({ send: true })
    expect(liveHoldRelease('hidden', true)).toEqual({ send: true })
    expect(liveHoldRelease('blur', true)).toEqual({ send: true })
    expect(liveHoldRelease('escape', true)).toEqual({ send: false })
    expect(liveHoldRelease('up', false)).toEqual({ send: true })
  })
})
