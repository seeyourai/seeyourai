// The window key: the second secret behind the 12-hour window at the computer (scope-policy LOCAL_WINDOW_MS).
//
// A localhost cookie is sent to every localhost port, so a program serving on another port can replay it. The window
// therefore also needs a key that is made with the sign-in, returned once in its response, and kept by the dashboard in
// localStorage (per origin, port included, so another localhost port cannot read it). The dashboard sends it on every
// call. The server stores only its digest. Never log it, never put it in a URL.

/** The header the dashboard sends the key in. */
export const WINDOW_HEADER = 'x-seeyourai-window'
/** A WebSocket cannot set headers: the terminal socket offers these in Sec-WebSocket-Protocol. The server answers with WINDOW_WS_PROTOCOL. */
export const WINDOW_WS_PROTOCOL = 'sya-terminal'
export const WINDOW_WS_PREFIX = 'sya-window.'
/** The field a sign-in response carries the key in. */
export const WINDOW_FIELD = 'windowKey'
/** localStorage name. */
export const WINDOW_STORAGE = 'sya-window-key'

const KEY_RE = /^[A-Za-z0-9_-]{20,100}$/

/** The key a request carries: the header, or (a socket) a Sec-WebSocket-Protocol entry. Null = none, or not shaped like a key. */
export function windowKeyOf(headers: Headers): string | null {
  const h = headers.get(WINDOW_HEADER)?.trim()
  if (h) return KEY_RE.test(h) ? h : null
  for (const p of (headers.get('sec-websocket-protocol') ?? '').split(',')) {
    const t = p.trim()
    if (t.startsWith(WINDOW_WS_PREFIX)) {
      const k = t.slice(WINDOW_WS_PREFIX.length)
      return KEY_RE.test(k) ? k : null
    }
  }
  return null
}
