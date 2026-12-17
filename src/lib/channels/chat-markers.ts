// Attachment markers in web-chat text. Pure, no DOM: the dashboard, the talk SDK and the
// server (app talk API, talk journal) all read them with these rules.
//
// A file travels as a whole line naming its ABSOLUTE path on the host:
//   [attached image: /…/.seeyourai/channels/<bot>/web/attachments/<id>]
//   [attached file:  /…/…/<id>]
// written by the /attach upload, or by the bot (`reply { files }`, or by hand). Here it
// becomes a URL: GET /api/chat/<bot>/attachments/<id>.
//
// ONLY a path inside THAT bot's attachments dir maps. The page does not know
// SEEYOURAI_HOME, so the check is structural: absolute, ending in
// /channels/<bot>/web/attachments/<one plain filename>, no dot or empty segment, no
// backslash. Anything else stays text. The server (attachmentPath() in chat.ts) is the real
// boundary.
//
// A `file` marker with an audio extension becomes a player, one with a video extension a video;
// `[attached audio: …]` is also accepted.
//
// A marker may carry what the person called the file and its size, after the path:
//   [attached file: /…/<id> | Quarterly report.pdf | 20480 bytes]
// The stored <id> is a random name; this is the only place the ORIGINAL name survives, so a
// file bubble can show it. Old markers (just the path) still work: the page falls back to the
// stored name. The name is untrusted text: markerName() makes it one safe line.

import { BOT_NAME_RE } from '../bot/bot-name.ts'

/** One attachment of a message; `K` is how the page shows it. */
export interface Attachment<K extends 'image' | 'file' | 'audio' | 'video'> {
  kind: K
  path: string
  url: string
  /** The stored name (the id). */
  name: string
  /** What the sender called it, when the marker says (see markerName). */
  label?: string
  /** Its size in bytes, when the marker says. */
  size?: number
}

export type ChatPart =
  | { kind: 'text'; text: string }
  | Attachment<'image'> | Attachment<'file'> | Attachment<'audio'> | Attachment<'video'>

/** A stored attachment name: what saveAttachment() and the channel produce. */
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*(\.[A-Za-z0-9]{1,8})?$/
/** One whole (trimmed) marker line: group 1 is the kind, group 2 the path. */
export const MARKER_RE = /^\[attached (image|file|audio): (.+)\]$/

/** Extensions the chat view plays inline (what <audio> in Chrome/Android handles). */
const AUDIO_EXTS = new Set(['.ogg', '.oga', '.opus', '.mp3', '.m4a', '.aac', '.wav', '.flac', '.weba'])

/** Extensions the chat view shows as a video (what <video> in Chrome/Safari handles; .webm is video here, a voice note is .weba). */
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v'])

function extOf(name: string): string {
  return String(name ?? '').toLowerCase().match(/\.[a-z0-9]{1,8}$/)?.[0] ?? ''
}

/** True when a stored attachment name is an audio file the page can play. */
function isAudioName(name: string): boolean {
  return AUDIO_EXTS.has(extOf(name))
}

/** True when a stored attachment name is a video the page can play. */
export function isVideoName(name: string): boolean {
  return VIDEO_EXTS.has(extOf(name))
}

// C0, DEL, C1, zero-width and bidi controls, BOM: nothing a file name needs, and some of it
// reorders or hides the text next to it.
const NAME_CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g
/** Longest name a marker carries. */
export const MARKER_NAME_MAX = 120

/**
 * A file name from outside (an upload, a bot's file) as ONE safe line of text for a marker or a
 * bubble: no control or bidi characters, no slash (it is a name, not a path), no `[` `]` (they
 * would end the marker line early) and no `|` (the marker's separator). Long names are cut in the
 * middle so the extension stays. '' when nothing is left.
 */
export function markerName(raw: unknown): string {
  const name = String(raw ?? '')
    .replace(NAME_CONTROL_RE, ' ')
    .replace(/[\\/]/g, '_')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .replace(/\|/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
  if (name.length <= MARKER_NAME_MAX) return name
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0] ?? ''
  return `${name.slice(0, MARKER_NAME_MAX - ext.length - 1).trimEnd()}…${ext}`
}

/** One marker line. With a name, the size always goes too (a lone `N bytes` would read as a name). */
export function markerLine(kind: 'image' | 'file' | 'audio', path: string, name?: string, size?: number): string {
  const n = markerName(name)
  const tail = n ? ` | ${n} | ${Number.isSafeInteger(size) && size! >= 0 ? size : 0} bytes` : ''
  return `[attached ${kind}: ${path}${tail}]`
}

/** The body of a marker line split into the path and the optional name and size. */
export function parseMarkerBody(body: string): { path: string; label?: string; size?: number } {
  const parts = String(body ?? '').trim().split(' | ')
  const path = parts[0]!.trim()
  if (parts.length < 2) return { path }
  const last = /^(\d{1,15}) bytes$/.exec(parts[parts.length - 1]!.trim())
  const nameParts = last && parts.length >= 3 ? parts.slice(1, -1) : parts.slice(1)
  const label = markerName(nameParts.join(' | '))
  return { path, ...(label ? { label } : {}), ...(last && parts.length >= 3 ? { size: Number(last[1]) } : {}) }
}

/** A single DNS label — the `@host` half of a remote bot's address. */
const HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i

/**
 * The serving URL for `path` if it is in the bot's attachments dir, else null. For a remote
 * address `<bot>@<host>` the path is on THAT host, and the URL goes through this computer's proxy.
 */
export function attachmentUrl(address: string, path: string): string | null {
  const at = address.indexOf('@')
  const bot = at === -1 ? address : address.slice(0, at)
  if (at !== -1 && !HOST_RE.test(address.slice(at + 1))) return null
  if (!BOT_NAME_RE.test(bot)) return null
  const p = String(path ?? '').trim()
  if (!p.startsWith('/') || p.includes('\\') || p.includes('\0') || p.includes('//')) return null
  const segs = p.split('/').slice(1)
  if (segs.some(s => s === '' || s === '.' || s === '..')) return null
  if (segs.length < 5) return null
  const [c, b, w, a, name] = segs.slice(-5) as [string, string, string, string, string]
  if (c !== 'channels' || b !== bot || w !== 'web' || a !== 'attachments') return null
  if (!NAME_RE.test(name)) return null
  return `/api/chat/${encodeURIComponent(address)}/attachments/${encodeURIComponent(name)}`
}

/** Split a chat line into text and attachments. A marker is a WHOLE line; one that does not
 *  map is kept as text. */
export function splitMarkers(bot: string, text: string): ChatPart[] {
  const out: ChatPart[] = []
  let buf: string[] = []
  const flush = () => {
    if (buf.length) {
      const t = buf.join('\n')
      if (t.trim()) out.push({ kind: 'text', text: t })
      buf = []
    }
  }
  for (const line of String(text ?? '').split('\n')) {
    const m = MARKER_RE.exec(line.trim())
    const body = m ? parseMarkerBody(m[2]!) : null
    const url = body ? attachmentUrl(bot, body.path) : null
    if (m && body && url) {
      flush()
      const name = body.path.split('/').pop()!
      const kind = m[1] === 'image' ? 'image'
        : m[1] === 'audio' || isAudioName(name) ? 'audio'
        : isVideoName(name) ? 'video' : 'file'
      out.push({
        kind, path: body.path, url, name,
        ...(body.label ? { label: body.label } : {}),
        ...(body.size !== undefined ? { size: body.size } : {}),
      })
    } else buf.push(line)
  }
  flush()
  return out
}

/** The text with every attachment marker line removed (for speech, titles). */
export function stripMarkers(text: string): string {
  return String(text ?? '')
    .split('\n')
    .filter(l => !MARKER_RE.test(l.trim()))
    .join('\n')
    .trim()
}
