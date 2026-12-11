// Gzip for what the dashboard sends that is text: its JSON, its page and its scripts. A phone on
// the home network pays for every byte twice, once on the air and once in its slower CPU, and a
// board read or the page's bundle is mostly repeated words (255 KB of board JSON is ~20 KB gzipped).
//
// Only a whole answer is compressed (its body is read first), so only types that are never a
// stream: JSON, HTML, JavaScript, CSS, a manifest, an SVG. Pictures, audio, video and downloads are
// left as they are (already compressed, and a range request must see the file's own bytes).

const TEXT = /^(application\/(json|javascript|manifest\+json)|text\/(html|css|javascript|plain)|image\/svg\+xml)\b/i
/** Smaller than this, gzip's header and the work are not worth it. */
export const MIN_GZIP_BYTES = 1024

/** Does the request take gzip? (`gzip;q=0` says no.) */
export function acceptsGzip(req: Request): boolean {
  const ae = req.headers.get('accept-encoding') ?? ''
  return ae.split(',').some(p => {
    const [name, ...params] = p.trim().split(';').map(s => s.trim())
    if (name?.toLowerCase() !== 'gzip' && name !== '*') return false
    const q = params.find(x => x.startsWith('q='))
    return !q || Number(q.slice(2)) > 0
  })
}

/** Headers for a gzipped body: the encoding, `vary`, and no stale length. */
export function gzipHeaders(from: Headers): Headers {
  const h = new Headers(from)
  h.set('content-encoding', 'gzip')
  h.delete('content-length')
  const vary = h.get('vary')
  if (!vary) h.set('vary', 'Accept-Encoding')
  else if (!/\baccept-encoding\b/i.test(vary)) h.set('vary', `${vary}, Accept-Encoding`)
  return h
}

/** The answer, gzipped when the request takes it and the answer is whole text worth compressing. */
export async function maybeGzip(req: Request, res: Response): Promise<Response> {
  if (req.method !== 'GET' || !res.body || res.bodyUsed) return res
  if (res.status < 200 || res.status === 204 || res.status === 206 || (res.status >= 300 && res.status < 400)) return res
  if (res.headers.has('content-encoding') || res.headers.has('content-range')) return res
  if (!TEXT.test(res.headers.get('content-type') ?? '')) return res
  if (!acceptsGzip(req)) return res
  const len = Number(res.headers.get('content-length') ?? NaN)
  if (Number.isFinite(len) && len < MIN_GZIP_BYTES) return res
  const body = new Uint8Array(await res.arrayBuffer())
  if (body.byteLength < MIN_GZIP_BYTES) return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers })
  return new Response(Bun.gzipSync(body, { level: 6 }), { status: res.status, statusText: res.statusText, headers: gzipHeaders(res.headers) })
}
