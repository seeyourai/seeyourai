// How a job reaches its own preview server through its own proxy (egress-proxy.ts), and nothing else that way
// (docs/design/job-local-ports.md, option b). Pure: a request head in, a decision out.
//
// The job's sandbox cannot bind or reach a local port (macOS), but it can reach its proxy. The proxy knows one made-up name,
// `preview.invalid` (`.invalid` never resolves anywhere, so it cannot mean another site), and sends it to the job's preview
// sidecar's Unix socket and nowhere else:
//   - `CONNECT preview.invalid:80`                     a raw tunnel (a browser sends WebSockets this way: hot reload)
//   - `GET http://preview.invalid/path HTTP/1.1`       a plain HTTP request, passed on with the request line made
//                                                       `GET /path HTTP/1.1` and `Connection: close` (one request per
//                                                       connection, so each one is checked), its Upgrade kept
// Every other port of the name, `https://`, a name with a user part, and any other plain-HTTP target are refused. The proxy's
// other rules (CONNECT to port 443 of a public name only) are unchanged.

/** The one name the proxy sends to the job's preview. */
export const PREVIEW_HOST = 'preview.invalid'

export type PreviewDecision =
  | { kind: 'other' } // not for the preview: the proxy's usual rules decide
  | { kind: 'refuse'; why: string; status: string }
  | { kind: 'tunnel' } // CONNECT preview.invalid:80: answer 200, then pipe
  | { kind: 'forward'; head: Buffer } // plain HTTP: write this head upstream, then pipe

const isPreviewName = (h: string) => h.toLowerCase().replace(/\.$/, '') === PREVIEW_HOST

/** Headers meant for the proxy, never passed on. */
const HOP_HEADERS = /^(proxy-authorization|proxy-connection|proxy-authenticate|keep-alive):/i

/**
 * What to do with this request head (`line` the request line, `headers` the rest, without the blank line). `enabled` is false
 * when this job has no preview: then `preview.invalid` is refused by name, so the job hears why.
 */
export function previewRequest(line: string, headers: readonly string[], enabled: boolean): PreviewDecision {
  const off = (): PreviewDecision => ({ kind: 'refuse', why: 'this job has no preview server (only a repo job on a trusted Mac with a preview in .seeyourai/job.json gets one)', status: '404 Not Found' })
  const c = /^CONNECT (\S+) HTTP\/1\.[01]$/.exec(line)
  if (c) {
    const m = /^([^\s:@/]+):(\d{1,5})$/.exec(c[1]!)
    if (!m || !isPreviewName(m[1]!)) return { kind: 'other' }
    if (!enabled) return off()
    if (m[2] !== '80') return { kind: 'refuse', why: `${PREVIEW_HOST} is reached on port 80 only`, status: '403 Forbidden' }
    return { kind: 'tunnel' }
  }
  const r = /^([A-Z]{1,20}) (\S+) (HTTP\/1\.[01])$/.exec(line)
  if (!r) return { kind: 'other' }
  const target = r[2]!
  const u = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)(.*)$/.exec(target)
  if (!u) return { kind: 'other' }
  const authority = u[2]!
  if (authority.includes('@')) return isPreviewName(authority.slice(authority.lastIndexOf('@') + 1).replace(/:\d*$/, '')) ? { kind: 'refuse', why: `a ${PREVIEW_HOST} address with a user part`, status: '400 Bad Request' } : { kind: 'other' }
  const a = /^([^:]+)(?::(\d{0,5}))?$/.exec(authority)
  if (!a || !isPreviewName(a[1]!)) return { kind: 'other' }
  if (!enabled) return off()
  if (u[1]!.toLowerCase() !== 'http') return { kind: 'refuse', why: `${PREVIEW_HOST} is plain http://`, status: '400 Bad Request' }
  if (a[2] !== undefined && a[2] !== '' && a[2] !== '80') return { kind: 'refuse', why: `${PREVIEW_HOST} is reached on port 80 only`, status: '403 Forbidden' }
  let path = u[3]!
  if (path.startsWith('#')) path = ''
  path = path.replace(/#.*$/, '')
  if (!path.startsWith('/')) path = `/${path}`
  // A header split over lines (obsolete folding) or a bare CR could hide a second header from the check: refused.
  if (headers.some(h => /^[ \t]/.test(h) || h.includes('\r'))) return { kind: 'refuse', why: 'a folded or malformed header', status: '400 Bad Request' }
  const upgrade = headers.some(h => /^upgrade:/i.test(h))
  const kept = headers.filter(h => !HOP_HEADERS.test(h) && (upgrade || !/^connection:/i.test(h)))
  if (!upgrade) kept.push('Connection: close')
  if (!kept.some(h => /^host:/i.test(h))) kept.unshift(`Host: ${PREVIEW_HOST}`)
  return { kind: 'forward', head: Buffer.from(`${r[1]} ${path} ${r[3]}\r\n${kept.join('\r\n')}\r\n\r\n`, 'latin1') }
}

/** Where a preview is served, and how to tell, before and after each connection, that it is still the job's own. */
export interface PreviewRoute {
  /** The sidecar's Unix socket (there is no TCP form). */
  target(): { socket: string }
  /**
   * Whether the socket is there and the sidecar is running: `id` names the socket file (device and inode), so the proxy can tell
   * that what it connected to is what it checked. Otherwise why not (the connection is then refused).
   */
  check(): Promise<{ ok: true; id: string } | { ok: false; why: string }>
}

/**
 * Run `check` so that every caller gets the result of a check that STARTED after it called: at most one runs at a time and one
 * more waits, shared by everyone who asked while the first ran. So a page that opens fifty connections at once costs two checks,
 * and none of them is answered by a check older than its own request.
 */
export function freshChecks<T>(check: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null
  let next: Promise<T> | null = null
  const start = (): Promise<T> => {
    const p = check().finally(() => { if (running === p) running = null })
    running = p
    return p
  }
  return () => {
    if (!running) return start()
    if (!next) {
      const after = running
      next = after.then(() => undefined, () => undefined).then(() => { next = null; return start() })
    }
    return next
  }
}
