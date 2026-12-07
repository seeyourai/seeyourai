// Moving a Board card by finger (HTML5 drag does not fire from touch, so the mouse path is left as
// it is and this is the touch one beside it). Press a card for 300 ms without moving and it lifts;
// then drag it to another place or lane and let go. The rules (press or swipe or tap, where it lands,
// edge scroll) are in touch-drag.ts; this wires them to the page: pointer events on the lanes, a copy
// of the card under the finger, and the lanes scrolled when it nears an edge. A swipe before the
// lift is left to the browser, so the lanes scroll as always, and a tap is the card's own click.

import { useEffect, useRef, type RefObject } from 'react'
import { edgeScroll, LONG_PRESS_MS, pressNext, touchTarget, type LaneBox } from './touch-drag.ts'

export interface Target { lane: string; index: number }
export interface TouchDragHandlers {
  /** A card was lifted. */
  onLift: (id: string) => void
  /** Where it would land now (null: nowhere). */
  onTarget: (target: Target | null) => void
  /** The finger came up; it lands at `target` (null: nowhere). */
  onDrop: (id: string, target: Target | null) => void
  /** The browser took the touch away; nothing moves. */
  onCancel: () => void
}

const now = () => performance.now()

/** The lanes' and cards' places on the screen, read fresh (they move when the page scrolls). */
function readLanes(root: HTMLElement): LaneBox[] {
  return [...root.querySelectorAll<HTMLElement>('[data-lane]')].map(s => ({
    lane: s.dataset.lane!,
    box: s.getBoundingClientRect(),
    cards: [...s.querySelectorAll<HTMLElement>('[data-task]')].map(c => ({ id: c.dataset.task!, box: c.getBoundingClientRect() })),
  }))
}

/** The copy rides this far above the finger, so the finger does not hide where it would land. */
const RAISE_PX = 28

/** A copy of the card that follows the finger. It carries no id, so nothing finds it as a card. */
function makeGhost(card: HTMLElement, reduced: boolean): HTMLElement {
  const r = card.getBoundingClientRect()
  const g = card.cloneNode(true) as HTMLElement
  g.removeAttribute('data-task')
  g.removeAttribute('draggable')
  g.setAttribute('aria-hidden', 'true')
  g.setAttribute('data-testid', 'touch-ghost')
  g.tabIndex = -1
  Object.assign(g.style, {
    position: 'fixed', left: '0', top: '0', width: `${r.width}px`, margin: '0', zIndex: '60', pointerEvents: 'none',
    opacity: '1', boxShadow: '0 12px 28px rgb(0 0 0 / 0.35)', transformOrigin: '50% 50%',
    transform: `translate(${r.left}px, ${r.top - RAISE_PX}px)${reduced ? '' : ' scale(1.03)'}`,
  })
  document.body.appendChild(g)
  return g
}

export function useTouchDrag(root: RefObject<HTMLElement | null>, enabled: boolean, handlers: TouchDragHandlers): void {
  const h = useRef(handlers)
  h.current = handlers

  useEffect(() => {
    const el = root.current
    if (!el || !enabled) return
    const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

    let touching = false // the last pointer to go down was a finger
    let active: null | {
      pointerId: number; id: string; card: HTMLElement; press: { x: number; y: number; at: number }
      timer: ReturnType<typeof setTimeout>; lifted: boolean; x: number; y: number
      grab: { dx: number; dy: number }; ghost?: HTMLElement; raf?: number; last: number; snap: string
    } = null

    const finish = () => {
      const a = active
      if (!a) return
      clearTimeout(a.timer)
      if (a.raf) cancelAnimationFrame(a.raf)
      a.ghost?.remove()
      if (a.lifted) el.style.scrollSnapType = a.snap
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      active = null
    }

    const target = (a: NonNullable<typeof active>) => touchTarget(readLanes(el), a.id, a.x, a.y)

    // Each frame while held: move the copy, scroll near an edge, tell the page where it would land.
    const frame = (t: number) => {
      const a = active
      if (!a?.lifted) return
      const dt = Math.min(64, t - a.last)
      a.last = t
      const view = el.getBoundingClientRect()
      el.scrollLeft += edgeScroll(a.x, Math.max(0, view.left), Math.min(window.innerWidth, view.right), dt)
      const lane = el.querySelector<HTMLElement>(`[data-lane="${CSS.escape(target(a)?.lane ?? '')}"] [data-testid="lane-cards"]`)
      if (lane) {
        const b = lane.getBoundingClientRect()
        lane.scrollTop += edgeScroll(a.y, b.top, b.bottom, dt)
      }
      if (a.ghost) a.ghost.style.transform = `translate(${a.x - a.grab.dx}px, ${a.y - a.grab.dy - RAISE_PX}px)${reduced() ? '' : ' scale(1.03)'}`
      h.current.onTarget(target(a))
      a.raf = requestAnimationFrame(frame)
    }

    const lift = () => {
      const a = active
      if (!a || a.lifted) return
      a.lifted = true
      const r = a.card.getBoundingClientRect()
      a.grab = { dx: a.press.x - r.left, dy: a.press.y - r.top }
      a.ghost = makeGhost(a.card, reduced())
      a.snap = el.style.scrollSnapType
      el.style.scrollSnapType = 'none' // snapping would fight the edge scroll
      navigator.vibrate?.(12)
      h.current.onLift(a.id)
      a.last = now()
      a.raf = requestAnimationFrame(frame)
    }

    const onMove = (e: PointerEvent) => {
      const a = active
      if (!a || e.pointerId !== a.pointerId) return
      a.x = e.clientX
      a.y = e.clientY
      if (a.lifted) return // the frame loop follows it
      if (pressNext(a.press, { type: 'move', x: e.clientX, y: e.clientY, now: now() }) === 'scroll') finish() // a swipe: the browser's
    }

    const noClick = (e: Event) => { e.stopPropagation(); e.preventDefault() }
    const onUp = (e: PointerEvent) => {
      const a = active
      if (!a || e.pointerId !== a.pointerId) return
      if (a.lifted) {
        a.x = e.clientX
        a.y = e.clientY
        const to = target(a)
        const id = a.id
        finish()
        // Letting go over the card would open it: swallow that one click.
        window.addEventListener('click', noClick, { capture: true, once: true })
        setTimeout(() => window.removeEventListener('click', noClick, true), 400)
        h.current.onDrop(id, to)
      } else finish() // a tap: the card's own click opens it
    }

    const onCancel = (e: PointerEvent) => {
      const a = active
      if (!a || e.pointerId !== a.pointerId) return
      const was = a.lifted
      finish()
      if (was) h.current.onCancel()
    }

    const onDown = (e: PointerEvent) => {
      touching = e.pointerType === 'touch'
      if (!touching || !e.isPrimary || active) return
      const card = (e.target as HTMLElement).closest<HTMLElement>('[data-task]')
      if (!card || !el.contains(card) || card.getAttribute('draggable') !== 'true') return
      const press = { x: e.clientX, y: e.clientY, at: now() }
      active = {
        pointerId: e.pointerId, id: card.dataset.task!, card, press, lifted: false, x: e.clientX, y: e.clientY,
        grab: { dx: 0, dy: 0 }, last: press.at, snap: '',
        timer: setTimeout(() => { if (active && pressNext(active.press, { type: 'time', now: now() }) === 'lift') lift() }, LONG_PRESS_MS),
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onCancel)
    }

    // Android would start its own drag on a long press of a draggable element; the finger path is ours.
    const onDragStart = (e: DragEvent) => { if (touching) e.preventDefault() }
    // No page scroll while a card is held (must be non-passive, and in place before the touch starts).
    const onTouchMove = (e: TouchEvent) => { if (active?.lifted && e.cancelable) e.preventDefault() }
    // No menu or text selection from the long press.
    const onMenu = (e: Event) => { if (active) e.preventDefault() }

    el.addEventListener('pointerdown', onDown)
    el.addEventListener('dragstart', onDragStart, true)
    el.addEventListener('contextmenu', onMenu)
    document.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('dragstart', onDragStart, true)
      el.removeEventListener('contextmenu', onMenu)
      document.removeEventListener('touchmove', onTouchMove)
      const was = active?.lifted
      finish()
      if (was) h.current.onCancel()
    }
  }, [root, enabled])
}
