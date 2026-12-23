import { describe, expect, test } from 'bun:test'
import { mayStartPull, PULL_ARM_PX, pullArmed, pullDirection, pullEnabled, pullOffset, pullRelease, type PullBox, type PullStart } from '../src/ui/pull-refresh.ts'

const box = (o: Partial<PullBox> = {}): PullBox => ({ scrollTop: 0, scrollHeight: 100, clientHeight: 100, scrollWidth: 300, clientWidth: 300, overflowX: 'visible', overflowY: 'visible', touchAction: 'auto', ...o })
const start = (o: Partial<PullStart> = {}): PullStart => ({ touches: 1, inCall: false, recording: false, layerOpen: false, blockedTarget: false, selection: false, onHeader: false, pageTop: 0, boxes: [box()], ...o })

describe('where a pull is on', () => {
  test('in the app or an installed page only, never a browser tab', () => {
    expect(pullEnabled({ inApp: true, installed: false })).toBe(true)
    expect(pullEnabled({ inApp: false, installed: true })).toBe(true)
    expect(pullEnabled({ inApp: false, installed: false })).toBe(false)
  })
})

describe('may a pull start', () => {
  const scroller = (scrollTop: number) => box({ overflowY: 'auto', scrollHeight: 900, scrollTop })

  test('at the top of the page and of every box under the finger', () => {
    expect(mayStartPull(start())).toBe(true)
    expect(mayStartPull(start({ boxes: [box(), scroller(0)] }))).toBe(true)
    expect(mayStartPull(start({ pageTop: 1 }))).toBe(false)
    expect(mayStartPull(start({ boxes: [box(), scroller(200)] }))).toBe(false)
  })

  test('the header works however far the page is scrolled', () => {
    expect(mayStartPull(start({ onHeader: true, pageTop: 500, boxes: [] }))).toBe(true)
  })

  test('never with two fingers, in a call, while recording, with something open, on a blocked thing or over a selection, the header included', () => {
    for (const no of [{ touches: 2 }, { inCall: true }, { recording: true }, { layerOpen: true }, { blockedTarget: true }, { selection: true }]) {
      expect(mayStartPull(start(no))).toBe(false)
      expect(mayStartPull(start({ ...no, onHeader: true }))).toBe(false)
    }
  })

  test('never on a sideways strip or a box that takes its own touches', () => {
    expect(mayStartPull(start({ boxes: [box({ overflowX: 'auto', scrollWidth: 900 })] }))).toBe(false)
    expect(mayStartPull(start({ boxes: [box({ overflowX: 'auto' })] }))).toBe(true)
    expect(mayStartPull(start({ boxes: [box({ overflowX: 'hidden', scrollWidth: 900 })] }))).toBe(true)
    expect(mayStartPull(start({ boxes: [box({ touchAction: 'none' })] }))).toBe(false)
  })
})

describe('the moving finger', () => {
  test('is a pull only going down, mostly straight, without resting first', () => {
    expect(pullDirection(2, 4, 50)).toBe('wait')
    expect(pullDirection(3, 30, 50)).toBe('pull')
    expect(pullDirection(20, 30, 50)).toBe('no')
    expect(pullDirection(30, 2, 50)).toBe('no')
    expect(pullDirection(0, -30, 50)).toBe('no')
    expect(pullDirection(0, 30, 900)).toBe('no')
    expect(pullDirection(0, 0, 900)).toBe('no')
  })

  test('arms at the line, and the indicator follows but stops', () => {
    expect(pullArmed(PULL_ARM_PX - 1)).toBe(false)
    expect(pullArmed(PULL_ARM_PX)).toBe(true)
    expect(pullOffset(-5)).toBe(0)
    expect(pullOffset(40)).toBe(30)
    expect(pullOffset(1000)).toBe(96)
  })
})

describe('letting go', () => {
  test('short of the line does nothing', () => {
    expect(pullRelease({ armed: false, unsent: false, dataRefresh: true })).toBe('nothing')
  })
  test('loads the page again only with nothing unsent', () => {
    expect(pullRelease({ armed: true, unsent: false, dataRefresh: true })).toBe('reload')
    expect(pullRelease({ armed: true, unsent: true, dataRefresh: true })).toBe('data')
    expect(pullRelease({ armed: true, unsent: true, dataRefresh: false })).toBe('warn')
  })
})
