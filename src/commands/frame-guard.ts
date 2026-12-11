/** Anti-framing headers for HTML answers: a page on another origin (even another port of the
 *  same host) must not frame a signed-in dashboard and trick a click. The dashboard frames its
 *  own pages, so the allowed ancestor is itself. */
export function withFrameGuard(res: Response): Response {
  if (!/^text\/html\b/i.test(res.headers.get('content-type') ?? '')) return res
  // 101 upgrades and similar have immutable headers; a rebuilt Response would break them.
  if (res.status < 200) return res
  const h = new Headers(res.headers)
  if (!h.has('x-frame-options')) h.set('x-frame-options', 'SAMEORIGIN')
  const csp = h.get('content-security-policy')
  if (!csp) h.set('content-security-policy', "frame-ancestors 'self'")
  else if (!/frame-ancestors/i.test(csp)) h.set('content-security-policy', `${csp}; frame-ancestors 'self'`)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h })
}
