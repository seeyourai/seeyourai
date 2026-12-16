// The dashboard's half of the window key (lib/access/window-key): kept in localStorage, which is per origin (the port
// included), so a program on another localhost port that got the cookie cannot read it. Sent on every call, never in a URL.

import { WINDOW_FIELD, WINDOW_HEADER, WINDOW_STORAGE, WINDOW_WS_PREFIX, WINDOW_WS_PROTOCOL } from '../lib/access/window-key.ts'

export function getWindowKey(): string | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(WINDOW_STORAGE) } catch { return null }
}

/** Keep the key a sign-in response carries (a body with `windowKey`). Anything else is ignored. */
export function rememberWindowKey(body: unknown): void {
  const k = (body as { [WINDOW_FIELD]?: unknown } | null)?.[WINDOW_FIELD]
  if (typeof k !== 'string' || !k) return
  try { localStorage.setItem(WINDOW_STORAGE, k) } catch { /* storage blocked: no window, the 5-minute rule applies */ }
}

/** `init` with the window header added (when there is a key). */
export function withWindowKey(init: RequestInit = {}): RequestInit {
  const k = getWindowKey()
  if (!k) return init
  const headers = new Headers(init.headers)
  headers.set(WINDOW_HEADER, k)
  return { ...init, headers }
}

/** Sec-WebSocket-Protocol entries for a socket (headers cannot be set on one). Undefined = none to offer. */
export function windowSocketProtocols(): string[] | undefined {
  const k = getWindowKey()
  return k ? [WINDOW_WS_PROTOCOL, WINDOW_WS_PREFIX + k] : undefined
}
