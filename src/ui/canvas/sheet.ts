// Where the canvas sheet rests on a phone, as pure rules (no DOM, no store), so tests read them directly.
//
//   peek   a slim strip at the foot of the screen, just above the message box: the grab bar, "Canvas", the title
//   half   most of the screen, the chat still showing above it (where a new canvas opens)
//   full   nearly the whole screen under the top bar
//
// The sheet keeps its position while the bot changes the canvas: a canvas that arrives while the person has
// it at peek does not jump open over what they are doing, it marks the strip "New". A canvas that comes after
// none (or after a Close) opens at half. The position is kept for this visit only, as putting the canvas away was.

export type Snap = 'peek' | 'half' | 'full'

/** The position and the canvas rev the person had in view when they last moved it. */
export interface SheetMemo { snap: Snap; seen: number }

/** The strip's height, and what stays clear above the screen's foot for the top bar when the sheet is full, in pixels; half is this share of the window. */
export const PEEK_PX = 60
export const FULL_TOP_PX = 64
export const HALF_SHARE = 0.7

/** The memo after the canvas store learns of a state: a canvas that was not shown and now is opens at half, anything else keeps its place, nothing shown keeps nothing. */
export function onPublish(memo: SheetMemo | undefined, wasShown: boolean, isShown: boolean, rev: number): SheetMemo | undefined {
  if (!isShown) return undefined
  if (!wasShown || !memo) return { snap: 'half', seen: rev }
  return memo
}

/** The person moved the sheet (dragged it, tapped, used the chevron): they have now seen this rev. */
export const moved = (snap: Snap, rev: number): SheetMemo => ({ snap, seen: rev })

/** Tapping the grab bar or the strip: peek and half swap, and from full it comes down to half. */
export const tapHandle = (snap: Snap): Snap => (snap === 'peek' ? 'half' : snap === 'half' ? 'peek' : 'half')

/** The live browser's sheet reaches the very top of the screen (below the status bar), so the page gets the full height. */
export const topClearFor = (kind: string): number => (kind === 'browser' ? 0 : FULL_TOP_PX)

/** The expand button: from peek or half it goes to full, from full it comes back to half. */
export const tapExpand = (snap: Snap): Snap => (snap === 'full' ? 'half' : 'full')

/** The chevron: from peek it opens to half, from anywhere else it collapses to peek. */
export const tapChevron = (snap: Snap): Snap => (snap === 'peek' ? 'half' : 'peek')

/** Escape comes down one step: full to half, half to peek. */
export const stepDown = (snap: Snap): Snap => (snap === 'full' ? 'half' : 'peek')

/** The strip says "New" when the bot changed the canvas since the person last moved the sheet, and the sheet is at peek. */
export const hasNew = (memo: SheetMemo | undefined, rev: number): boolean => !!memo && memo.snap === 'peek' && rev > memo.seen

/** The label of the handle / chevron for a position. */
export const handleLabel = (snap: Snap): string => (snap === 'peek' ? 'Open the canvas' : 'Collapse the canvas')

/**
 * The snap points vaul takes, in pixels visible from the screen's foot, lowest first: peek is the strip's height plus
 * whatever lifts it clear of the message box (`dock`); half is most of the window; full leaves the top bar.
 */
export function snapPoints(dock: number, windowHeight: number, safeTop = 0, topClear = FULL_TOP_PX): [string, string, string] {
  const peek = PEEK_PX + Math.max(0, Math.round(dock))
  const full = Math.max(peek + 2, Math.round(windowHeight) - Math.max(0, topClear) - Math.max(0, Math.round(safeTop)))
  const half = Math.min(full - 1, Math.max(peek + 1, Math.round(windowHeight * HALF_SHARE)))
  return [`${peek}px`, `${half}px`, `${full}px`]
}

/** Which position a snap point vaul reports is (the same list as `snapPoints`); half when it is none of them. */
export function snapOf(point: string | number | null | undefined, dock: number, windowHeight: number, safeTop = 0, topClear = FULL_TOP_PX): Snap {
  const [p, h, f] = snapPoints(dock, windowHeight, safeTop, topClear)
  return point === f ? 'full' : point === p ? 'peek' : point === h ? 'half' : 'half'
}

/** The snap point of a position. */
export function pointOf(snap: Snap, dock: number, windowHeight: number, safeTop = 0, topClear = FULL_TOP_PX): string {
  const [p, h, f] = snapPoints(dock, windowHeight, safeTop, topClear)
  return snap === 'peek' ? p : snap === 'half' ? h : f
}

/** How far the message box's top edge is above the bottom of the window (what lifts the strip clear of it); 0 when there is none or it is off screen. */
export function dockFrom(composerTop: number | null, windowHeight: number): number {
  if (composerTop === null || !Number.isFinite(composerTop)) return 0
  return Math.max(0, Math.min(Math.round(windowHeight - composerTop), Math.round(windowHeight / 2)))
}
