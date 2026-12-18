// A full-screen layer (the media viewer) owns ONE history entry while it is open, so the browser's
// Back (a two-finger swipe, the phone's back gesture, the Android WebView's goBack) closes the layer
// and nothing else. Closing it another way (a button, Escape, a tap outside) pops that entry once, so
// the history stays as it was. The rules are plain functions over the History object so a test can
// drive them without a browser.

const KEY = 'layerOpen'

/** The part of the browser's History these rules use (no DOM types, so tests and the server build read it). */
export interface Hist { state: unknown; pushState(state: unknown, title: string, url?: string): void; back(): void }

/** The marked entry is on top of the history. */
export const layerMarked = (h: { state: unknown }): boolean => !!(h.state as Record<string, unknown> | null)?.[KEY]

/** Open: push one marked entry. Returns true when this call pushed it (false: one is already there). */
export function pushLayer(h: Hist, href: string): boolean {
  if (layerMarked(h)) return false
  h.pushState({ ...(h.state as object | null ?? {}), [KEY]: true }, '', href)
  return true
}

/** Closed by something other than Back: pop our entry, once. Returns whether it went back. */
export function popLayer(h: Hist): boolean {
  if (!layerMarked(h)) return false // Back already took it, or the route changed
  h.back()
  return true
}

