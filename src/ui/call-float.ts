// The call float (components/CallFloat.tsx): while a call is live and the page is anything but the
// call itself (/talk), a small pill floats near the foot of the screen, with the agent's picture, its
// name, the call's time and an End call. A tap on it goes back to the call. On a page with a message
// box it sits just above that box, never over its mic or send button; elsewhere, near the bottom.
// The rules are here, as plain functions, so they are tested without a browser.

/** Shown while a call is live, on every page but the call's own (Talk), and never in the canvas's frame. */
export function callFloatShown(i: { liveOn: boolean; onTalk: boolean; embed: boolean; bot: string | null }): boolean {
  return i.liveOn && !i.onTalk && !i.embed && !!i.bot
}

/** Where the call itself is: the Talk page for that agent. */
export const callHref = (bot: string): string => `/talk?bot=${encodeURIComponent(bot)}`

/** A box on the screen, as getBoundingClientRect gives it (only what the place needs). */
export interface Box { top: number; left: number; width: number; height: number }

/** Gap between the float and the message box under it, and its distance from a screen with none. */
export const FLOAT_GAP = 10
export const FLOAT_FLOOR = 16

/**
 * Where the float goes: `bottom` px up from the foot of the window, centred on `centerX`. Over a
 * message box (`composer`, the visible one lowest on the screen), its bottom is the box's top plus a
 * gap, so the box (and its mic or send button) is never covered; with none, `floor` above the
 * bottom (plus the phone's safe area). Centred on the box, or on the window: on a phone the chat's
 * own "jump to latest" arrow is at the right, and the centre stays clear of it.
 */
export function callFloatPlace(i: {
  viewport: { width: number; height: number }; composer: Box | null; safeBottom?: number
  /** The canvas sheet is up on a phone (it covers the foot of the screen): where it rests, and the foot of what stays clear above it. */
  sheet?: 'peek' | 'half' | 'full' | null; headerBottom?: number; sheetHeaderBottom?: number
}): { bottom: number; centerX: number; top?: number } {
  const { width, height } = i.viewport
  const safe = Math.max(0, i.safeBottom ?? 0)
  if (i.sheet) {
    // The sheet paints over the foot (strip, or most of the screen), so the float goes to the top: under the
    // page's header at peek and half; at full the sheet reaches the header, so under the sheet's own header.
    const under = i.sheet === 'full' ? (i.sheetHeaderBottom ?? i.headerBottom ?? 0) : (i.headerBottom ?? 0)
    return { bottom: Math.round(FLOAT_FLOOR + safe), centerX: Math.round(width / 2), top: Math.round(under + FLOAT_GAP) }
  }
  const c = i.composer
  if (!c || c.height <= 0 || c.top >= height || c.top + c.height <= 0) {
    return { bottom: Math.round(FLOAT_FLOOR + safe), centerX: Math.round(width / 2) }
  }
  return {
    bottom: Math.round(Math.max(FLOAT_FLOOR + safe, height - c.top + FLOAT_GAP)),
    centerX: Math.round(c.left + c.width / 2),
  }
}

/**
 * What the float sits on, for one message box: from the bottom of its message list (inside the list,
 * so on a wide screen it never straddles the list's border) down to the bottom of the box, centred
 * on the list. With no list, the box itself.
 */
export function floatAnchor(composer: Box, list: Box | null): Box {
  if (!list || list.height <= 0 || list.width <= 0) return composer
  const top = Math.min(list.top + list.height, composer.top)
  return { top, left: list.left, width: list.width, height: Math.max(0, composer.top + composer.height - top) }
}

/** Of the message boxes on the page, the one the float sits over: visible, and lowest on the screen. */
export function pickComposer(boxes: Box[], viewportHeight: number): Box | null {
  let best: Box | null = null
  for (const b of boxes) {
    if (b.height <= 0 || b.width <= 0 || b.top >= viewportHeight || b.top + b.height <= 0) continue
    if (!best || b.top > best.top) best = b
  }
  return best
}

/** How long the float's hang-up waits for its second tap, in ms. */
export const HANG_UP_ARM_MS = 3000

/**
 * The float's hang-up takes two taps: the float sits where a thumb scrolls, and one stray tap must not
 * end a live call. The first arms it ("End call?"); a second within HANG_UP_ARM_MS ends the call.
 */
export function hangUpTap(armedAt: number | null, now: number): 'arm' | 'end' {
  return armedAt !== null && now - armedAt >= 0 && now - armedAt < HANG_UP_ARM_MS ? 'end' : 'arm'
}

/** The page is one of this bot's own (its chat, a tab, a card): its name is in the header already. */
export function onBotPage(pathname: string, bot: string): boolean {
  const base = `/bot/${encodeURIComponent(bot)}`
  const path = pathname.split('?')[0]!
  return path === base || path.startsWith(`${base}/`)
}

/**
 * The float's edge: amber while muted, blue while the agent speaks, otherwise a neutral line. Green is
 * kept for "hearing you" (the picture's ring and the thread's dots), so it does not sit on the float
 * the whole time the call is merely listening.
 */
export function floatEdge(o: { muted: boolean; speaking: boolean }): 'border-warn/70' | 'border-info/70' | 'border-line' {
  return o.muted ? 'border-warn/70' : o.speaking ? 'border-info/70' : 'border-line'
}
