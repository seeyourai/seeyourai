// How wide the desktop's resizable panels are, and what this device remembers of it. Pure over an injected KV
// (the page passes localStorage); the drag itself is shadcn's Resizable (components/ui/resizable.tsx).
// THE KEY IS A CONTRACT: sya:panel-<name> = the width in px, as text. A phone has no handles, so no key.

import type { KV } from '../../packages/talk-sdk/src/browser/prefs.ts'

export interface WidthSpec { key: string; def: number; min: number; max: number }

/** The bot list down the left: today's 20rem to start; wide enough for a name, never most of the screen. */
export const LIST_WIDTH: WidthSpec = { key: 'sya:panel-list', def: 320, min: 240, max: 480 }
/** The list folded to pictures (shadcn's 4.25rem): not draggable. */
export const LIST_ICON_PX = 68
/** "Right now" beside the chat: today's 18.75rem (w-75) to start. `max` is only the outer bound of what is remembered;
 *  what fits is `rightNowMax(row)`: the pane may take nearly the row, leaving the chat a readable column. */
export const RIGHT_NOW_WIDTH: WidthSpec = { key: 'sya:panel-right-now', def: 300, min: 240, max: 4000 }
/** The chat column always keeps at least this much of the row (or a fifth of it, whichever is more). */
export const CHAT_MIN_SHARE = 0.2
export const CHAT_MIN_PX = 480
/** A comfortable chat: "Right now" opens by itself only when the chat keeps this much beside it. */
export const CHAT_COMFORT_PX = 720

/** The widest "Right now" can be in a row `total` px wide: all but the chat's share, never under its own minimum. */
export function rightNowMax(total: number): number {
  const chat = Math.max(CHAT_MIN_PX, total * CHAT_MIN_SHARE)
  return Math.max(RIGHT_NOW_WIDTH.min, Math.min(RIGHT_NOW_WIDTH.max, Math.floor(total - chat)))
}

/** Is there room for "Right now" beside the chat in a row `total` px wide? If not, it lies over the chat. */
export const rightNowFits = (total: number): boolean => total - RIGHT_NOW_WIDTH.min >= CHAT_MIN_PX

/** Whether "Right now" is open beside the chat: this device's own choice, else whether the chat stays comfortable. */
export function rightNowOpens(total: number, choice: 'open' | 'closed' | null): boolean {
  if (!rightNowFits(total)) return false
  return choice ? choice === 'open' : total - RIGHT_NOW_WIDTH.def >= CHAT_COMFORT_PX
}

/** Past this share of the window, the pane is wide enough that the left list folds to its icons to make room. */
export const LIST_FOLD_SHARE = 0.6

/** Is the pane past the fold threshold in a window `windowWidth` px wide? */
export function shouldFoldList(paneWidth: number, windowWidth: number): boolean {
  return windowWidth > 0 && paneWidth > windowWidth * LIST_FOLD_SHARE
}

/** One step of the crossing: `fold` is true only on the move from under the threshold to over it, so a list
 *  the owner unfolds while the pane stays wide is left alone, and nothing unfolds by itself. */
export function foldCrossing(wasOver: boolean, paneWidth: number, windowWidth: number): { over: boolean; fold: boolean } {
  const over = shouldFoldList(paneWidth, windowWidth)
  return { over, fold: over && !wasOver }
}

export function clampWidth(spec: WidthSpec, px: number): number {
  if (!Number.isFinite(px)) return spec.def
  return Math.round(Math.min(spec.max, Math.max(spec.min, px)))
}

/** What this device left, or the default (nothing saved, or text that is not a number). */
export function readWidth(kv: KV, spec: WidthSpec): number {
  const raw = kv.get(spec.key)
  if (raw === null || raw.trim() === '') return spec.def
  return clampWidth(spec, Number(raw))
}

export function saveWidth(kv: KV, spec: WidthSpec, px: number): number {
  const v = clampWidth(spec, px)
  kv.set(spec.key, String(v))
  return v
}

/** Double-click on a handle: back to the default, and remembered as that. */
export const resetWidth = (kv: KV, spec: WidthSpec): number => saveWidth(kv, spec, spec.def)

/** A panel group speaks in percent of its own width; the list's width is in px. */
export const toPercent = (px: number, total: number): number => (total > 0 ? (px / total) * 100 : 0)
export const toPx = (percent: number, total: number): number => (percent / 100) * total
