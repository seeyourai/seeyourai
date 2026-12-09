export interface VisualViewportInput {
  /** Layout viewport height (window.innerHeight). */
  layoutHeight: number
  /** Visual viewport height (visualViewport.height), if available. */
  height?: number
  /** Visual viewport offsetTop (visualViewport.offsetTop), if available. */
  offsetTop?: number
  /** Visual viewport scale (visualViewport.scale), if available. Default 1. */
  scale?: number
}

export interface ViewportBox {
  /** CSS top offset in px (relative to the layout viewport, for a fixed shell). */
  top: number
  /** CSS height in px. */
  height: number
}

/**
 * Computes the fixed shell's `top` and `height` from the layout and visual viewports.
 * On iOS (Safari and standalone home-screen mode), opening the keyboard shrinks
 * `visualViewport.height` AND may pan `visualViewport.offsetTop > 0`; pinning a fixed
 * shell to both keeps the top bar visible and the composer directly above the keyboard.
 * Pinch-zoom (`scale !== 1`) falls back to the un-panned layout height.
 */
export function visibleViewportBox(input: VisualViewportInput): ViewportBox {
  const layoutH = Number.isFinite(input.layoutHeight) && input.layoutHeight > 0 ? Math.round(input.layoutHeight) : 0
  const scale = input.scale ?? 1
  if (
    Math.abs(scale - 1) >= 0.01
    || input.height === undefined
    || !Number.isFinite(input.height)
    || input.height <= 0
  ) {
    return { top: 0, height: layoutH }
  }
  const height = Math.round(input.height)
  const top = input.offsetTop !== undefined && Number.isFinite(input.offsetTop)
    ? Math.max(0, Math.round(input.offsetTop))
    : 0
  return { top, height }
}

/** Minimum height reduction (px) that indicates a software keyboard rather than browser chrome. */
export const KEYBOARD_MIN_DELTA_PX = 120

/**
 * Reports whether the visual viewport has shrunk enough relative to the layout viewport
 * to indicate an on-screen software keyboard (which covers the bottom home-indicator inset).
 */
export function isSoftwareKeyboardOpen(input: VisualViewportInput): boolean {
  const layoutH = Number.isFinite(input.layoutHeight) && input.layoutHeight > 0 ? Math.round(input.layoutHeight) : 0
  const scale = input.scale ?? 1
  if (
    layoutH <= 0
    || Math.abs(scale - 1) >= 0.01
    || input.height === undefined
    || !Number.isFinite(input.height)
    || input.height <= 0
  ) {
    return false
  }
  return layoutH - Math.round(input.height) >= KEYBOARD_MIN_DELTA_PX
}
