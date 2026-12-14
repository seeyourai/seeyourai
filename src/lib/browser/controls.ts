// Pure rules for the owner controls on an agent's live browser view:
// which addresses may be opened, and how a point on the picture maps onto the page.
// No sockets, no clock, no DOM — the hub and the tests both call these.

/** How long owner control lasts with no input before it hands back. */
export const OWNER_CONTROL_IDLE_MS = 60_000

/** What the agent's browser tools get while the owner has taken over. */
export const OWNER_USING_BROWSER = 'the owner is using this browser'

/** Sent when a viewer clicks or types before taking over. */
export const TAKE_OVER_FIRST = 'Take over the browser before sending input.'

/** Another dashboard window already has the browser. */
export const TAKEN_BY_OTHER_WINDOW = 'Another window is controlling this browser. Hand back there first.'

/** Sent when the session is no longer a full-access owner. Checked on input messages (a positive check is kept briefly). */
export const OWNER_ONLY_INPUT = 'Only the owner can control this browser.'

export const BROWSER_NOT_RUNNING = 'The browser is not running.'

export const WAITING_FOR_FRAME = 'Waiting for a picture of the page before input can land on it.'

export const POINT_OUTSIDE = 'That point is outside the page picture.'

export type ControlResult = { ok: true } | { ok: false; error: string }

/**
 * Only http and https may be opened. `file:`, `javascript:`, `chrome:`, `data:`,
 * and every other scheme are refused with a message that names the scheme.
 */
export function checkNavigateUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const text = raw.trim()
  if (!text) return { ok: false, error: 'Enter an http or https address.' }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { ok: false, error: 'Enter a full address, including http:// or https://.' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: `Only http and https addresses can be opened. ${url.protocol} is not allowed.` }
  }
  if (!url.hostname) return { ok: false, error: 'Enter an http or https address with a host.' }
  return { ok: true, url: url.toString() }
}

/**
 * The viewport a screencast frame was captured from.
 *
 * `deviceWidth` / `deviceHeight` are CSS pixels (CDP `ScreencastFrameMetadata`, DIP).
 * `deviceScaleFactor` is the page's device pixel ratio. The JPEG is that many device
 * pixels wide, then scaled down to the screencast's max size: `frameWidth` is the
 * bitmap actually shown. `pageScaleFactor` is pinch-zoom; the device size is already
 * the screen in DIP, so it is checked but not applied again. `offsetTop` is the DIP
 * inset DevTools subtracts from the Y coordinate.
 */
export interface ViewportFrame {
  deviceWidth: number
  deviceHeight: number
  deviceScaleFactor: number
  pageScaleFactor: number
  offsetTop: number
  frameWidth: number
  frameHeight: number
  /** How far the page is scrolled, in CSS pixels (CDP `scrollOffsetX` / `scrollOffsetY`). Absent counts as 0. */
  scrollX?: number
  scrollY?: number
}

export function viewportFromScreencast(opts: {
  metadata: unknown
  frameWidth: number
  frameHeight: number
  /** `window.devicePixelRatio` when the frame metadata does not carry one. */
  deviceScaleFactor: number
  /** The CSS width the page was set to, when one was. Lets a frame that reports device pixels be read back in CSS pixels. */
  cssWidth?: number
}): ViewportFrame | null {
  if (!opts.metadata || typeof opts.metadata !== 'object') return null
  const m = opts.metadata as Record<string, unknown>
  const deviceWidth = Number(m.deviceWidth)
  const deviceHeight = Number(m.deviceHeight)
  if (!(deviceWidth > 0) || !(deviceHeight > 0)) return null
  if (!(opts.frameWidth > 0) || !(opts.frameHeight > 0)) return null
  const fromMeta = Number(m.deviceScaleFactor)
  const deviceScaleFactor = Number.isFinite(fromMeta) && fromMeta > 0 ? fromMeta : opts.deviceScaleFactor
  if (!(deviceScaleFactor > 0)) return null
  const pageScale = Number(m.pageScaleFactor)
  const offsetTop = Number(m.offsetTop)
  const scrollX = Number(m.scrollOffsetX)
  const scrollY = Number(m.scrollOffsetY)
  // Some frames give the page size in device pixels (twice the CSS width at 2x) while their neighbours give CSS
  // pixels. Taken as is, such a frame flips the picture's shape and maps every tap to the wrong place.
  const inDevicePixels = deviceScaleFactor > 1 && opts.cssWidth !== undefined && opts.cssWidth > 0
    && Math.round(deviceWidth) !== Math.round(opts.cssWidth)
    && Math.round(deviceWidth / deviceScaleFactor) === Math.round(opts.cssWidth)
  const toCss = inDevicePixels ? deviceScaleFactor : 1
  return {
    deviceWidth: deviceWidth / toCss,
    deviceHeight: deviceHeight / toCss,
    deviceScaleFactor,
    pageScaleFactor: Number.isFinite(pageScale) && pageScale > 0 ? pageScale : 1,
    offsetTop: Number.isFinite(offsetTop) ? offsetTop / toCss : 0,
    frameWidth: opts.frameWidth,
    frameHeight: opts.frameHeight,
    // Only a scrolled page carries them; an unscrolled one reads as 0.
    ...(Number.isFinite(scrollX) && scrollX > 0 ? { scrollX: scrollX / toCss } : {}),
    ...(Number.isFinite(scrollY) && scrollY > 0 ? { scrollY: scrollY / toCss } : {}),
  }
}

/**
 * CSS pixels per displayed pixel. The screencast scale is JPEG pixels per device
 * pixel (`frame / (device × deviceScaleFactor)`); dividing by that scale and by
 * the device pixel ratio lands on CSS pixels of the page viewport.
 */
function cssPerDisplayPixel(displayWidth: number, displayHeight: number, frame: ViewportFrame): { sx: number; sy: number } | null {
  if (!(displayWidth > 0) || !(displayHeight > 0)) return null
  if (!(frame.frameWidth > 0) || !(frame.frameHeight > 0)) return null
  if (!(frame.deviceWidth > 0) || !(frame.deviceHeight > 0)) return null
  if (!(frame.deviceScaleFactor > 0) || !(frame.pageScaleFactor > 0)) return null
  const scaleX = frame.frameWidth / (frame.deviceWidth * frame.deviceScaleFactor)
  const scaleY = frame.frameHeight / (frame.deviceHeight * frame.deviceScaleFactor)
  if (!(scaleX > 0) || !(scaleY > 0)) return null
  const sx = (frame.frameWidth / displayWidth) / scaleX / frame.deviceScaleFactor
  const sy = (frame.frameHeight / displayHeight) / scaleY / frame.deviceScaleFactor
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null
  return { sx, sy }
}

/**
 * A point on the displayed image → CSS pixels for `Input.dispatchMouseEvent`. Outside the image is null.
 * The picture shows the page zoomed by `pageScaleFactor` (a page with no mobile viewport is drawn zoomed out),
 * while input is in the page's own CSS pixels, so the point is divided by that zoom.
 */
export function mapPointerToViewport(
  point: { x: number; y: number; displayWidth: number; displayHeight: number },
  frame: ViewportFrame,
): { x: number; y: number } | null {
  const scale = cssPerDisplayPixel(point.displayWidth, point.displayHeight, frame)
  if (!scale) return null
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null
  if (point.x < 0 || point.y < 0 || point.x > point.displayWidth || point.y > point.displayHeight) return null
  const x = point.x * scale.sx / frame.pageScaleFactor
  const y = (point.y * scale.sy - frame.offsetTop) / frame.pageScaleFactor
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return { x, y }
}

/**
 * The way back: a point in the page's viewport (CSS pixels) → a point on the displayed image. The same scale
 * and zoom as mapPointerToViewport, run the other way, so a pin lands where the tap that made it was.
 * Null when the mapping is unknown; the point may lie outside the picture (a pin scrolled out of view).
 */
export function mapViewportToDisplay(
  point: { x: number; y: number },
  display: { displayWidth: number; displayHeight: number },
  frame: ViewportFrame,
): { x: number; y: number } | null {
  const scale = cssPerDisplayPixel(display.displayWidth, display.displayHeight, frame)
  if (!scale) return null
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null
  const x = (point.x * frame.pageScaleFactor) / scale.sx
  const y = (point.y * frame.pageScaleFactor + frame.offsetTop) / scale.sy
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return { x, y }
}

/** A wheel delta on the displayed image → CSS pixels. `offsetTop` is an origin, so it does not apply to a delta. */
export function mapWheelDelta(
  delta: { deltaX: number; deltaY: number; displayWidth: number; displayHeight: number },
  frame: ViewportFrame,
): { deltaX: number; deltaY: number } | null {
  const scale = cssPerDisplayPixel(delta.displayWidth, delta.displayHeight, frame)
  if (!scale) return null
  if (!Number.isFinite(delta.deltaX) || !Number.isFinite(delta.deltaY)) return null
  const deltaX = delta.deltaX * scale.sx / frame.pageScaleFactor
  const deltaY = delta.deltaY * scale.sy / frame.pageScaleFactor
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return null
  return { deltaX, deltaY }
}

/** Width and height from a JPEG's SOF marker, or null when the bytes are not a JPEG. */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let i = 2
  while (i + 8 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i++
      continue
    }
    const marker = bytes[i + 1]!
    const sized = marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3
      || marker === 0xc5 || marker === 0xc6 || marker === 0xc7
      || marker === 0xc9 || marker === 0xca || marker === 0xcb
    if (sized) {
      const height = (bytes[i + 5]! << 8) | bytes[i + 6]!
      const width = (bytes[i + 7]! << 8) | bytes[i + 8]!
      return width > 0 && height > 0 ? { width, height } : null
    }
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2
      continue
    }
    if (i + 3 >= bytes.length) return null
    const len = (bytes[i + 2]! << 8) | bytes[i + 3]!
    if (len < 2) return null
    i += 2 + len
  }
  return null
}
