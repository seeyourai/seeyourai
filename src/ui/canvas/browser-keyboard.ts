// Pure decisions for the live browser on a phone: when the on-screen keyboard may appear, and how big the
// taken-over page is. The page is told the pane's size through the same size report the pane already uses.

import { requestedSize, type PaneSize } from './browser-size.ts'

/** What can change whether the on-screen keyboard is wanted. */
export type KeyboardEvent =
  | { t: 'focus'; editable: boolean }   // the remote page says whether its focused element takes text
  | { t: 'button' }                     // the owner pressed the keyboard button
  | { t: 'handback' }                   // control ended

/**
 * HARD RULE: the keyboard on the page picture opens only when the owner presses the keyboard button (which
 * toggles it). A tap on the page, in a text field or not, never opens it: Android ignores a keyboard asked for
 * after the tap (measured on a phone), and a keyboard from a plain tap is the bug this prevents.
 * A page reply about its focus only ever closes it.
 */
export function keyboardWanted(current: boolean, ev: KeyboardEvent): boolean {
  switch (ev.t) {
    case 'focus': return false
    case 'button': return !current
    case 'handback': return false
  }
}

/**
 * The small "type here, then Send" bar: shown on a phone while the remote page has a text field in focus. Its own
 * input is focused by the owner's tap on it, which is the one way Android opens the keyboard from a reply.
 */
export function typeBarWanted(controlling: boolean, phone: boolean, editable: boolean): boolean {
  return controlling && phone && editable
}

/** A phone: a coarse pointer on a narrow screen (the same split as the pop-out check). */
export function isPhoneLike(innerWidth: number, coarsePointer: boolean): boolean {
  return coarsePointer && innerWidth < 768
}

/** Taking over on a phone fills the screen. Elsewhere the view stays where it is. */
export function takeoverFullScreen(controlling: boolean, phone: boolean): boolean {
  return controlling && phone
}

/**
 * The size to ask for when the page fills the phone: the visual viewport less the bars above the picture.
 * Null while there is nothing to measure. The keyboard is not subtracted: it covers the page, it does not resize it.
 */
export function takeoverPageSize(viewport: { width: number; height: number }, barsHeight: number, dpr: number): PaneSize | null {
  return requestedSize(viewport.width, viewport.height - Math.max(0, barsHeight), dpr)
}

/** Whether a measured size differs from the last one sent, so a rotation is not sent twice. */
export function sizeChanged(prev: PaneSize | null, next: PaneSize): boolean {
  return !prev || prev.width !== next.width || prev.height !== next.height || prev.scale !== next.scale
}
