// Sending a file over HTTP: which bytes a Range header asks for, and a safe name for a download.

/**
 * One `Range: bytes=…` header against a file of `size` bytes.
 *   null            → serve the whole file (absent, malformed, or multi-range)
 *   'unsatisfiable' → 416
 *   { start, end }  → 206 for bytes start..end inclusive
 * Chrome only enables seeking and duration for media when the server answers 206.
 */
export function parseRange(header: string | null | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const h = String(header ?? '').trim()
  const m = /^bytes=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(h)
  if (!m) return null
  const [, a, z] = m as unknown as [string, string, string]
  if (a === '' && z === '') return null
  if (a === '') {
    const n = Number(z)
    if (n === 0 || size === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - n), end: size - 1 }
  }
  const start = Number(a)
  if (start >= size) return 'unsatisfiable'
  const end = z === '' ? size - 1 : Math.min(Number(z), size - 1)
  if (end < start) return null // a-b with b<a is invalid syntax: ignore it
  return { start, end }
}

const DISP_CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g
const DISP_NAME_MAX = 120

/**
 * Clean a display name for `Content-Disposition: attachment`: strips path separators,
 * traversal dots, quotes, control/bidi characters and CR/LF, and caps length (keeping the extension).
 * Returns `''` when nothing usable is left.
 */
export function sanitizeDispositionName(raw: unknown): string {
  const s = String(raw ?? '')
    .replace(DISP_CONTROL_RE, ' ')
    .replace(/[\\/"]/g, '')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
  if (!s) return ''
  if (s.length <= DISP_NAME_MAX) return s
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(s)?.[0] ?? ''
  return `${s.slice(0, DISP_NAME_MAX - ext.length).trimEnd()}${ext}`
}

/**
 * `Content-Disposition: attachment` with a safe ASCII `filename="..."` and
 * `filename*=UTF-8''<percent-encoded>`, or `undefined` when no usable name is given.
 */
export function contentDisposition(raw: unknown): string | undefined {
  const name = sanitizeDispositionName(raw)
  if (!name) return undefined
  const asciiRaw = name.replace(/[^\x20-\x7e]|[";\\]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '')
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0]?.replace(/[^\x20-\x7e]|[";\\]/g, '') ?? ''
  const ascii = asciiRaw || `file${ext}`
  const encoded = encodeURIComponent(name).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}
