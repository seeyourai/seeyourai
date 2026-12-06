// Pointer plumbing for the media viewer: one finger or the mouse drags (pans a zoomed picture, or
// swipes between pictures / down to close), two fingers pinch, the wheel zooms, a double tap or
// double click zooms in and back. All the rules are viewer-math.ts's; this reads pointers, keeps
// the current view and writes a CSS transform straight on the element (no React render per move).
//
// Touch and mouse share Pointer Events. The stage must have `touch-action: none`, or the browser
// takes the gesture for a page scroll or zoom.

import { useEffect, useRef, type RefObject } from 'react'
import { isDoubleTap, type Tap } from '../lib/channels/chat-reactions.ts'
import {
  HOME, classifySwipe, clampView, distance, isZoomed, midpoint, pinchView, toggleZoom, transformOf, wheelScale, zoomAbout,
  type Point, type Size, type View,
} from './viewer-math.ts'

/** Less than this is a tap, not a drag (px). */
const TAP_SLOP = 8
/** The strip of a video the browser's own controls sit on: a press there is theirs (px). */
const VIDEO_CONTROLS_PX = 56
/** Backdrop opacity at rest, and how it fades as the picture is dragged down. */
const BACKDROP = 0.92

export interface ViewerGestureOpts {
  /** Takes the pointers (the dark area). */
  stage: RefObject<HTMLElement | null>
  /** The picture or video that moves. */
  media: RefObject<HTMLElement | null>
  /** Which media is showing (its address): a new one starts from a fresh view. */
  mediaKey: string
  /** Gestures on, for the media now showing. */
  active: boolean
  /** Zoom and pan work (a picture; a video only swipes). */
  zoomable: boolean
  hasNext: boolean
  hasPrev: boolean
  onSwipe: (to: 'next' | 'prev' | 'close') => void
  /** A tap on the dark area around the picture. */
  onBackdropTap: () => void
}

export function useViewerGestures(o: ViewerGestureOpts): void {
  const latest = useRef(o)
  latest.current = o
  const { stage: stageRef, media: mediaRef, active, zoomable, mediaKey } = o

  useEffect(() => {
    const stage = stageRef.current
    const media = mediaRef.current
    if (!active || !stage || !media) return

    let view: View = HOME
    let mode: 'none' | 'pan' | 'swipe' | 'pinch' = 'none'
    const pts = new Map<number, Point>()
    let start: Point = { x: 0, y: 0 }
    let startT = 0
    let startView: View = HOME
    let moved = false
    let onMedia = false
    let pinch = { dist: 0, mid: { x: 0, y: 0 } as Point }
    let lastTap: Tap | null = null

    const measure = () => {
      const r = stage.getBoundingClientRect()
      const stageSize: Size = { w: r.width, h: r.height }
      const content: Size = { w: media.offsetWidth, h: media.offsetHeight }
      return { r, stageSize, content }
    }
    /** A client point relative to the stage's centre. */
    const rel = (p: Point, r: DOMRect): Point => ({ x: p.x - (r.left + r.width / 2), y: p.y - (r.top + r.height / 2) })
    const paint = (drag: Point = { x: 0, y: 0 }, animate = false) => {
      media.style.transition = animate ? 'transform .18s ease-out' : 'none'
      media.style.transform = transformOf(view, drag)
      stage.dataset.zoomed = isZoomed(view) ? '1' : ''
    }
    const fade = (dy: number, h: number) => {
      const f = dy > 0 ? Math.max(0.25, 1 - dy / Math.max(1, h * 0.6)) : 1
      stage.style.setProperty('--viewer-alpha', String(BACKDROP * f))
    }
    const unfade = () => stage.style.removeProperty('--viewer-alpha')

    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      if (!latest.current.zoomable) {
        // A video: its own controls sit along the bottom edge.
        const mr = media.getBoundingClientRect()
        if (e.clientX >= mr.left && e.clientX <= mr.right && e.clientY >= mr.bottom - VIDEO_CONTROLS_PX && e.clientY <= mr.bottom) return
      }
      try { stage.setPointerCapture(e.pointerId) } catch { /* a synthetic pointer */ }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const { r } = measure()
      if (pts.size === 1) {
        start = { x: e.clientX, y: e.clientY }
        startT = e.timeStamp
        startView = view
        moved = false
        onMedia = media.contains(e.target as Node)
        mode = isZoomed(view) ? 'pan' : 'swipe'
      } else if (pts.size === 2 && latest.current.zoomable) {
        const [a, b] = [...pts.values()] as [Point, Point]
        pinch = { dist: distance(a, b), mid: rel(midpoint(a, b), r) }
        startView = view
        moved = true
        mode = 'pinch'
      }
    }

    const move = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const { r, stageSize, content } = measure()
      if (mode === 'pinch' && pts.size >= 2) {
        const [a, b] = [...pts.values()] as [Point, Point]
        view = pinchView(startView, pinch.dist, pinch.mid, distance(a, b), rel(midpoint(a, b), r), stageSize, content)
        paint()
        return
      }
      if (pts.size !== 1) return
      const dx = e.clientX - start.x
      const dy = e.clientY - start.y
      if (Math.hypot(dx, dy) > TAP_SLOP) moved = true
      if (!moved) return
      if (mode === 'pan') {
        view = clampView({ scale: startView.scale, x: startView.x + dx, y: startView.y + dy }, stageSize, content)
        paint()
      } else if (mode === 'swipe') {
        paint({ x: dx, y: dy })
        fade(dy, stageSize.h)
      }
    }

    const up = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return
      try { stage.releasePointerCapture(e.pointerId) } catch { /* */ }
      const { r, stageSize, content } = measure()
      if (mode === 'pinch') {
        if (pts.size === 1) {
          // One finger stays down: carry on as a pan from where it is.
          start = [...pts.values()][0]!
          startView = view
          mode = isZoomed(view) ? 'pan' : 'none'
        } else if (pts.size === 0) mode = 'none'
        if (!isZoomed(view)) { view = HOME; paint({ x: 0, y: 0 }, true) }
        return
      }
      if (pts.size > 0) return
      const was = mode
      mode = 'none'
      const end = { x: e.clientX, y: e.clientY }
      const cancelled = e.type === 'pointercancel'
      if (was === 'swipe' && moved && !cancelled) {
        const s = classifySwipe({ dx: end.x - start.x, dy: end.y - start.y, ms: e.timeStamp - startT }, stageSize)
        const ok = s === 'close' || (s === 'next' && latest.current.hasNext) || (s === 'prev' && latest.current.hasPrev)
        if (ok) { latest.current.onSwipe(s); return }
      }
      if (was === 'swipe') { unfade(); paint({ x: 0, y: 0 }, true) }
      if (moved || cancelled || was === 'none') return
      // A tap.
      const tap: Tap = { t: e.timeStamp, x: end.x, y: end.y }
      if (isDoubleTap(lastTap, tap)) {
        lastTap = null
        if (latest.current.zoomable) {
          view = toggleZoom(view, rel(end, r), stageSize, content)
          paint({ x: 0, y: 0 }, true)
        }
        return
      }
      lastTap = tap
      if (!onMedia && !isZoomed(view)) latest.current.onBackdropTap()
    }

    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      if (!latest.current.zoomable) return
      const { r, stageSize, content } = measure()
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      view = zoomAbout(view, wheelScale(view.scale, dy, e.ctrlKey), rel({ x: e.clientX, y: e.clientY }, r), stageSize, content)
      paint()
    }

    stage.addEventListener('pointerdown', down)
    stage.addEventListener('pointermove', move)
    stage.addEventListener('pointerup', up)
    stage.addEventListener('pointercancel', up)
    stage.addEventListener('wheel', wheel, { passive: false })
    return () => {
      stage.removeEventListener('pointerdown', down)
      stage.removeEventListener('pointermove', move)
      stage.removeEventListener('pointerup', up)
      stage.removeEventListener('pointercancel', up)
      stage.removeEventListener('wheel', wheel)
      unfade()
    }
  }, [stageRef, mediaRef, active, zoomable, mediaKey])
}
