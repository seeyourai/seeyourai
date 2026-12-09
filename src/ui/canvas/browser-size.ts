// Pure helpers for the live browser view: what size to ask the server for, and where the
// picture really sits inside a box that letterboxes it (object-contain).

export interface Size { width: number; height: number }

/** The pane in device pixels plus the pixel ratio it was measured at, so the server can size the page to it. */
export interface PaneSize extends Size { scale: number }

/** The size to request: the pane in device pixels (sharp on retina), whole numbers. Null if there is no pane yet. */
export function requestedSize(width: number, height: number, dpr: number): PaneSize | null {
  if (!(width > 0) || !(height > 0)) return null
  const scale = Number.isFinite(dpr) && dpr >= 1 ? Math.min(dpr, 3) : 1
  return { width: Math.round(width * scale), height: Math.round(height * scale), scale }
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
