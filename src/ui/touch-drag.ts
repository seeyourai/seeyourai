// How a finger moves a card on the Board, with no DOM in it so the tests compile it. The page
// (use-touch-drag.ts) feeds it points and rectangles and a clock; it says what the finger is doing
// and where a card would land. Where a card lands is `dropIndex`'s rule (board-view.ts), the same
// one the mouse path uses.

import { dropIndex } from './board-view.ts'

/** How long a finger rests on a card before it lifts. */
export const LONG_PRESS_MS = 300
/** How far (px) it may wander during that time and still be a press; farther is a scroll. */
export const MOVE_SLOP = 8
/** The strip (px) along an edge in which holding a card scrolls what is under it. */
export const EDGE_PX = 56
/** The fastest auto-scroll (px a second), at the very edge. */
export const EDGE_MAX_SPEED = 900

export interface Press { x: number; y: number; at: number }
export type PressEvent =
  | { type: 'move'; x: number; y: number; now: number }
  | { type: 'time'; now: number }
  | { type: 'up'; now: number }

/**
 * What a finger that went down on a card is doing, so far.
 * `wait`: still deciding. `lift`: held long enough without wandering; the card is picked up.
 * `scroll`: it moved first, so this is a swipe; leave it to the browser. `tap`: it came up first.
 */
export function pressNext(press: Press, ev: PressEvent): 'wait' | 'lift' | 'scroll' | 'tap' {
  if (ev.type === 'up') return 'tap'
  if (ev.type === 'move' && Math.hypot(ev.x - press.x, ev.y - press.y) > MOVE_SLOP) return 'scroll'
  return ev.now - press.at >= LONG_PRESS_MS ? 'lift' : 'wait'
}

export interface Box { left: number; top: number; right: number; bottom: number }
export interface LaneBox { lane: string; box: Box; cards: { id: string; box: Box }[] }

/**
 * Where a card held at (x, y) would land: the lane nearest across (a finger in the gap between
 * two lanes is in one of them) and its place there, as `dropIndex` counts it (among the lane's
 * other cards). It goes before the first card whose middle is below the finger; none means the end.
 */
export function touchTarget(lanes: LaneBox[], moving: string, x: number, y: number): { lane: string; index: number } | null {
  if (!lanes.length) return null
  const across = (b: Box) => (x < b.left ? b.left - x : x > b.right ? x - b.right : 0)
  const lane = lanes.reduce((best, l) => (across(l.box) < across(best.box) ? l : best))
  const others = lane.cards.filter(c => c.id !== moving)
  const over = others.find(c => y < (c.box.top + c.box.bottom) / 2)
  return { lane: lane.lane, index: dropIndex(others, moving, over?.id ?? null, false) }
}

/**
 * Auto-scroll along one axis while a card is held near an edge of the strip `lo`..`hi`: the
 * distance to move in `dtMs` (negative toward `lo`). Speed grows from nothing at the inner side of
 * the edge strip to the maximum at the edge itself (and past it); none away from the edges. A
 * strip too short for two edge strips gives half of itself to each, so the middle is never both.
 */
export function edgeScroll(pos: number, lo: number, hi: number, dtMs: number, edge = EDGE_PX, maxSpeed = EDGE_MAX_SPEED): number {
  const e = Math.min(edge, (hi - lo) / 2)
  if (e <= 0) return 0
  const toward = pos < lo + e ? -Math.min(1, (lo + e - pos) / e) : pos > hi - e ? Math.min(1, (pos - (hi - e)) / e) : 0
  return toward * maxSpeed * (dtMs / 1000)
}
