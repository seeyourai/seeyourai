// "The app came back to the front." The Android app's web view does not reliably say so itself (a view
// kept alive in a Compose host may never see `visibilitychange`, and its socket can be dead after a long
// time away), so the app tells the page: it dispatches this event on `document` on every resume. Every
// view that holds data handles it like `online`: read again now, replace a socket it cannot trust, and
// never reload (a reload would lose a draft). Cheap by design: it fires on every resume.

export const RESUME_EVENT = 'seeyourai:resume'

/** The slice of `document` this needs. */
export interface ResumeTarget {
  addEventListener(type: typeof RESUME_EVENT, fn: () => void): void
  removeEventListener(type: typeof RESUME_EVENT, fn: () => void): void
}

/** Run `fn` on every resume; returns the way to stop. With no document, it never runs. */
export function onResume(fn: () => void, target: ResumeTarget | undefined = (globalThis as { document?: ResumeTarget }).document): () => void {
  target?.addEventListener(RESUME_EVENT, fn)
  return () => target?.removeEventListener(RESUME_EVENT, fn)
}
