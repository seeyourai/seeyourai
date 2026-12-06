// The picture viewer's gesture math: zoom, pan limits, pinch, wheel, swipe. Pure numbers, no DOM,
// so the tests can drive every rule. The component (MediaViewer.tsx) and its pointer plumbing
// (useViewerGestures.ts) only read pointers and write a CSS transform.
//
// Coordinates: the picture is laid out centred in the stage at scale 1. A view is how it is then
// moved: `x`, `y` in px from that centred spot, and `scale`. A point of the stage is given
// relative to the stage's CENTRE.

export interface View { scale: number; x: number; y: number }
export interface Size { w: number; h: number }
export interface Point { x: number; y: number }

export const HOME: View = { scale: 1, x: 0, y: 0 }
export const MIN_SCALE = 1
export const MAX_SCALE = 5
/** What a double-tap zooms to. */
export const DOUBLE_TAP_SCALE = 2.5
/** Below this a picture counts as not zoomed. */
export const ZOOMED_ABOVE = 1.02

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
export const clampScale = (s: number) => clamp(Number.isFinite(s) ? s : 1, MIN_SCALE, MAX_SCALE)
export const isZoomed = (v: View) => v.scale > ZOOMED_ABOVE

/** How far the picture may be moved from the centre at `scale` without showing a gap at its edge: 0 on an axis it does not fill. */
export function panLimit(stage: Size, content: Size, scale: number): Point {
  return {
    x: Math.max(0, (content.w * scale - stage.w) / 2),
    y: Math.max(0, (content.h * scale - stage.h) / 2),
  }
}

/** `v` with the scale in range and the picture kept inside its pan limit. Not zoomed: back to the centre. */
export function clampView(v: View, stage: Size, content: Size): View {
  const scale = clampScale(v.scale)
  if (scale <= ZOOMED_ABOVE) return HOME
  const lim = panLimit(stage, content, scale)
  return { scale, x: clamp(v.x, -lim.x, lim.x), y: clamp(v.y, -lim.y, lim.y) }
}

/** Zoom to `scale`, keeping the picture's point under `focal` where it is. */
export function zoomAbout(v: View, scale: number, focal: Point, stage: Size, content: Size): View {
  const next = clampScale(scale)
  const k = next / v.scale
  return clampView({ scale: next, x: focal.x - (focal.x - v.x) * k, y: focal.y - (focal.y - v.y) * k }, stage, content)
}

/** Double-tap: zoomed → back home; otherwise zoom in on the tapped point. */
export function toggleZoom(v: View, focal: Point, stage: Size, content: Size): View {
  return isZoomed(v) ? HOME : zoomAbout(v, DOUBLE_TAP_SCALE, focal, stage, content)
}

/**
 * Two fingers: the scale follows how far apart they are (`dist` against `startDist`) and the
 * picture follows their midpoint (`mid` against `startMid`), from the view they started on.
 */
export function pinchView(start: View, startDist: number, startMid: Point, dist: number, mid: Point, stage: Size, content: Size): View {
  if (!(startDist > 0)) return clampView(start, stage, content)
  const scale = clampScale(start.scale * (dist / startDist))
  const k = scale / start.scale
  return clampView({ scale, x: mid.x - (startMid.x - start.x) * k, y: mid.y - (startMid.y - start.y) * k }, stage, content)
}

/** The scale after a wheel step. A trackpad pinch arrives as ctrl+wheel with small deltas, so it is weighted more. */
export function wheelScale(scale: number, deltaY: number, ctrl: boolean): number {
  const step = ctrl ? 0.01 : 0.0015
  return clampScale(scale * Math.exp(-deltaY * step))
}

export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/** What a finished one-finger drag on a picture that is not zoomed means. */
export type Swipe = 'next' | 'prev' | 'close' | 'none'

/** Far enough, or fast enough, to count. */
export const SWIPE = {
  /** Least horizontal travel, and its share of the stage width. */
  minX: 48, shareX: 0.18,
  /** Least downward travel, and its share of the stage height. */
  minY: 72, shareY: 0.12,
  /** A flick: at least this far (px) at this speed (px per ms). */
  flickX: 24, flickY: 40, speedX: 0.5, speedY: 0.6,
  /** One direction must win by this factor, or it is neither. */
  dominance: 1.2,
} as const

/**
 * Swipe left = the next picture, right = the previous, down = close. `dx`, `dy` in px, `ms` how
 * long the drag took. Up, and a diagonal with no clear direction, do nothing.
 */
export function classifySwipe(d: { dx: number; dy: number; ms: number }, stage: Size): Swipe {
  const ax = Math.abs(d.dx)
  const ay = Math.abs(d.dy)
  const ms = Math.max(1, d.ms)
  if (ax > ay * SWIPE.dominance) {
    const far = ax >= Math.max(SWIPE.minX, stage.w * SWIPE.shareX)
    const flick = ax >= SWIPE.flickX && ax / ms >= SWIPE.speedX
    if (far || flick) return d.dx < 0 ? 'next' : 'prev'
    return 'none'
  }
  if (d.dy > 0 && ay > ax * SWIPE.dominance) {
    const far = d.dy >= Math.max(SWIPE.minY, stage.h * SWIPE.shareY)
    const flick = d.dy >= SWIPE.flickY && d.dy / ms >= SWIPE.speedY
    if (far || flick) return 'close'
  }
  return 'none'
}

/** The CSS transform for a view (plus an extra drag offset while swiping). */
export function transformOf(v: View, drag: Point = { x: 0, y: 0 }): string {
  return `translate3d(${(v.x + drag.x).toFixed(2)}px, ${(v.y + drag.y).toFixed(2)}px, 0) scale(${v.scale.toFixed(4)})`
}
