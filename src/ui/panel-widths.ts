// How wide the desktop's resizable panels are, and what this device remembers of it. Pure over an injected KV
// (the page passes localStorage); the drag itself is shadcn's Resizable (components/ui/resizable.tsx).
// THE KEY IS A CONTRACT: sya:panel-<name> = the width in px, as text. A phone has no handles, so no key.

import type { KV } from '../../packages/talk-sdk/src/browser/prefs.ts'

export interface WidthSpec { key: string; def: number; min: number; max: number }

/** The bot list down the left: today's 20rem to start; wide enough for a name, never most of the screen. */
export const LIST_WIDTH: WidthSpec = { key: 'sya:panel-list', def: 320, min: 240, max: 480 }
/** The list folded to pictures (shadcn's 4.25rem): not draggable. */
export const LIST_ICON_PX = 68
/** "Right now" beside the chat: today's 18.75rem (w-75). Wide enough for a card, never most of the row. */
export const RIGHT_NOW_WIDTH: WidthSpec = { key: 'sya:panel-right-now', def: 300, min: 240, max: 480 }
/** The pane folded to its rail (w-11): not draggable. */
export const RIGHT_NOW_RAIL = 44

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
