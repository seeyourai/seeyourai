// Which surface this page is running on, stated with each web message (see
// lib/channels/surface.ts: a hint, never an access decision). Pure, so the tests compile it.

import type { Surface } from '../lib/channels/surface.ts'

export interface SurfaceFacts {
  /** `window.seeyourai` is there: the page is inside the Android app (readAppFacts). */
  inApp: boolean
  /** The main pointer is coarse (a finger). */
  coarsePointer: boolean
  /** The viewport is phone-narrow. */
  narrow: boolean
}

/** The app says so; otherwise a finger on a narrow screen is a phone browser, anything else a computer. */
export function detectSurface(f: SurfaceFacts): Surface {
  if (f.inApp) return 'android-app'
  return f.coarsePointer && f.narrow ? 'phone-browser' : 'computer'
}

/** The part of `window` this reads (the tests' tsc program has no DOM types). */
interface PageLike { seeyourai?: unknown; matchMedia?: (q: string) => { matches: boolean } }

/** The facts from the live page; undefined where there is no page (tests, server render): unknown, not a guess. */
export function currentSurface(w: PageLike | undefined = globalThis as PageLike): Surface | undefined {
  if (!w || typeof w.matchMedia !== 'function') return undefined
  const mm = w.matchMedia.bind(w)
  return detectSurface({
    inApp: typeof w.seeyourai === 'object' && w.seeyourai !== null,
    coarsePointer: mm('(pointer: coarse)').matches,
    narrow: mm('(max-width: 640px)').matches,
  })
}
