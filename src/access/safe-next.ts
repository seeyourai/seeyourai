/**
 * Where to go after signing in, as a full address on this very origin; `/` for
 * anything else. The browser's own parser decides: `/\host`, a tab inside `//` and
 * `/.//host` all look like a path and are not one. Runs on the server, and as
 * source text in the sign-in page, so it may use nothing from outside itself.
 */
export function safeNext(raw: string | null, origin: string): string {
  try {
    const u = new URL(raw || '/', origin)
    if (raw && raw.startsWith('/') && u.origin === new URL(origin).origin) return u.href
  } catch { /* not an address */ }
  return '/'
}
