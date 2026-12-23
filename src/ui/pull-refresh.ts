// Pull down to refresh, for the places with no browser buttons of their own: the Android app and a page
// installed to the home screen. A browser tab has its own, and is left alone. These are the rules only
// (no DOM, no timers), so the tests can run them; components/PullToRefresh.tsx listens and draws.

/** The finger travel past which letting go refreshes. */
export const PULL_ARM_PX = 80
/** Travel below this says nothing about where the finger is going. */
export const PULL_SLOP_PX = 10
/** A finger that rested this long before moving is a long press (select, drag a card), not a pull. */
export const PULL_HOLD_MS = 400

export const pullEnabled = (o: { inApp: boolean; installed: boolean }): boolean => o.inApp || o.installed

/** A box the finger is on: the element or one of those around it. */
export interface PullBox {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  scrollWidth: number
  clientWidth: number
  overflowX: string
  overflowY: string
  touchAction: string
}

export interface PullStart {
  touches: number
  inCall: boolean
  recording: boolean
  /** A sheet, dialog, menu or full-screen view is open. */
  layerOpen: boolean
  /** A text field, a canvas, a drawing, a terminal and the like (PullToRefresh.tsx names them). */
  blockedTarget: boolean
  /** Some text is selected. */
  selection: boolean
  /** The finger is on the page's header, which does not scroll: pulling there always works. */
  onHeader: boolean
  /** How far the page itself is scrolled. */
  pageTop: number
  /** From the touched element outwards, up to the page. */
  boxes: readonly PullBox[]
}

const scrolls = (overflow: string): boolean => overflow === 'auto' || overflow === 'scroll'

/** May a pull start with the finger going down here? */
export function mayStartPull(s: PullStart): boolean {
  if (s.touches !== 1 || s.inCall || s.recording || s.layerOpen || s.blockedTarget || s.selection) return false
  if (s.onHeader) return true
  if (s.pageTop > 0) return false
  return s.boxes.every(b =>
    // It takes its own touches (a picture viewer, a map).
    b.touchAction !== 'none'
    // A strip that goes sideways.
    && !(scrolls(b.overflowX) && b.scrollWidth > b.clientWidth + 1)
    // A box that is not at its top scrolls as usual.
    && !(scrolls(b.overflowY) && b.scrollHeight > b.clientHeight + 1 && b.scrollTop > 0))
}

/** What a moving finger is doing: not known yet, pulling down (mostly straight), or something else. */
export function pullDirection(dx: number, dy: number, heldMs: number): 'wait' | 'pull' | 'no' {
  if (Math.hypot(dx, dy) < PULL_SLOP_PX) return heldMs > PULL_HOLD_MS ? 'no' : 'wait'
  if (heldMs > PULL_HOLD_MS) return 'no'
  return dy > 0 && dy >= 2 * Math.abs(dx) ? 'pull' : 'no'
}

export const pullArmed = (dy: number): boolean => dy >= PULL_ARM_PX

/** How far down the round indicator is drawn: it follows the finger, more slowly, and stops. */
export const pullOffset = (dy: number): number => Math.round(Math.min(Math.max(dy, 0) * 0.75, 96))

/**
 * What letting go does. With unsent text the page is never loaded again: only its data is read again
 * where the page can do that, else the person is told why nothing happened.
 */
export function pullRelease(o: { armed: boolean; unsent: boolean; dataRefresh: boolean }): 'nothing' | 'reload' | 'data' | 'warn' {
  if (!o.armed) return 'nothing'
  if (!o.unsent) return 'reload'
  return o.dataRefresh ? 'data' : 'warn'
}
