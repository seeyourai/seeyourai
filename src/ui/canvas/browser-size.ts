// Pure helpers for the live browser view: what size to ask the server for, and where the
// picture really sits inside a box that letterboxes it (object-contain).

export interface Size { width: number; height: number }

/** The pane in CSS pixels plus its device pixel ratio, so the server can size the page to it. */
export interface PaneSize extends Size { scale: number }

/** Quiet time before a later resize is sent. */
export const RESIZE_DEBOUNCE_MS = 300

/** The size to report: the pane in CSS pixels (whole numbers) and its pixel ratio. Null if there is no pane yet. */
export function requestedSize(width: number, height: number, dpr: number): PaneSize | null {
  if (!(width > 0) || !(height > 0)) return null
  const scale = Number.isFinite(dpr) && dpr >= 1 ? Math.min(dpr, 3) : 1
  return { width: Math.round(width), height: Math.round(height), scale }
}

/**
 * Where the page is drawn in its pane: scaled by the page's CSS size (what the server reports from the
 * screencast), never by the frame's pixel size, so a page rendered at 2x is not drawn small. Without a
 * reported page size it falls back to the picture's own size. Centred, undistorted, relative to the pane.
 */
export function pageRect(box: Size, page: Size | null | undefined, natural: Size | null | undefined) {
  const basis = page && page.width > 0 && page.height > 0 ? page : natural
  return basis ? containRect(box, basis) : null
}

/** Where a natural-size picture is drawn inside a box with `object-fit: contain`, relative to the box. */
export function containRect(box: Size, natural: Size): { x: number; y: number; width: number; height: number } | null {
  if (!(box.width > 0) || !(box.height > 0) || !(natural.width > 0) || !(natural.height > 0)) return null
  const scale = Math.min(box.width / natural.width, box.height / natural.height)
  const width = natural.width * scale
  const height = natural.height * scale
  return { x: (box.width - width) / 2, y: (box.height - height) / 2, width, height }
}

export interface SizeReporterOpts {
  send: (size: PaneSize) => void
  schedule: (fn: () => void, ms: number) => unknown
  cancel: (timer: unknown) => void
  /** Quiet time before a later resize is sent. */
  debounceMs: number
}

/** Sends the first size straight away, then only the last of a burst of resizes once it settles. */
export function createSizeReporter(opts: SizeReporterOpts) {
  let timer: unknown = null
  let last: PaneSize | null = null
  let sentOnce = false
  const emit = (size: PaneSize) => {
    if (last && last.width === size.width && last.height === size.height && last.scale === size.scale) return
    last = size
    opts.send(size)
  }
  return {
    /** A new socket needs the size again, whatever was sent to the last one. */
    reset() {
      if (timer != null) opts.cancel(timer)
      timer = null
      last = null
      sentOnce = false
    },
    report(size: PaneSize) {
      if (!sentOnce) {
        sentOnce = true
        emit(size)
        return
      }
      if (timer != null) opts.cancel(timer)
      timer = opts.schedule(() => {
        timer = null
        emit(size)
      }, opts.debounceMs)
    },
    dispose() {
      if (timer != null) opts.cancel(timer)
      timer = null
    },
  }
}
