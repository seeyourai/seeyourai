// A deadline on the page's own reads. A dashboard that accepted the connection and never answers would
// otherwise hold one of the browser's six sockets for good and leave the page on "Loading…". Reads give
// up after READ_DEADLINE_MS; long-polls, streams and anything the caller manages with its own signal
// keep their own limits. DOM-free (the fetch and the timers are passed in), so tests need no clock.

/** How long a startup or data read may wait for its answer. */
export const READ_DEADLINE_MS = 10_000

/** A read that was given up on: the dashboard did not answer in time. */
export class DeadlineError extends Error {
  constructor(readonly ms: number) {
    super("The computer didn't answer in time.")
  }
}

export interface DeadlineTimers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const realTimers: DeadlineTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: h => clearTimeout(h as ReturnType<typeof setTimeout>),
}

/** A path that waits on purpose (a long-poll `?wait=`, a stream/socket route) or a report that can take long to build (insights, usage). */
const LONG = /[?&]wait=|\/(?:ws|stream|events|socket)(?:[/?]|$)|^\/api\/(?:computer\/insights|usage)(?:[/?]|$)/

/**
 * The deadline for one call, or null for none: only plain reads (GET, HEAD) get one; a write, an upload,
 * a long-poll, a stream, or a call whose caller passed its own signal keeps what it has.
 */
export function deadlineFor(path: string, method = 'GET', hasSignal = false): number | null {
  if (hasSignal) return null
  if (method !== 'GET' && method !== 'HEAD') return null
  if (LONG.test(path)) return null
  return READ_DEADLINE_MS
}

/** `doFetch(url, init)`, aborted with a DeadlineError when it has not answered within `ms`. */
export async function fetchWithin(
  doFetch: (url: string, init: RequestInit) => Promise<Response>,
  url: string,
  init: RequestInit,
  ms: number,
  timers: DeadlineTimers = realTimers,
): Promise<Response> {
  const ctl = new AbortController()
  let expired = false
  const handle = timers.setTimeout(() => { expired = true; ctl.abort() }, ms)
  try {
    return await doFetch(url, { ...init, signal: ctl.signal })
  } catch (e) {
    throw expired ? new DeadlineError(ms) : e
  } finally {
    timers.clearTimeout(handle)
  }
}
