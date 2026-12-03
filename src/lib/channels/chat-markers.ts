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
// A `file` marker with an audio extension becomes a player; `[attached audio: …]` is also
// accepted.

import { BOT_NAME_RE } from '../bot/bot-name.ts'

export type ChatPart =
  | { kind: 'text'; text: string }
  | { kind: 'image' | 'file' | 'audio'; path: string; url: string; name: string }

/** A stored attachment name: what saveAttachment() and the channel produce. */
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*(\.[A-Za-z0-9]{1,8})?$/
/** One whole (trimmed) marker line: group 1 is the kind, group 2 the path. */
export const MARKER_RE = /^\[attached (image|file|audio): (.+)\]$/

/** Extensions the chat view plays inline (what <audio> in Chrome/Android handles). */
const AUDIO_EXTS = new Set(['.ogg', '.oga', '.opus', '.mp3', '.m4a', '.aac', '.wav', '.flac', '.weba', '.webm'])

/** True when a stored attachment name is an audio file the page can play. */
function isAudioName(name: string): boolean {
  const m = String(name ?? '').toLowerCase().match(/\.[a-z0-9]{1,8}$/)
  return !!m && AUDIO_EXTS.has(m[0])
}

/** A single DNS label — the `@host` half of a remote bot's address. */
const HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i

/**
 * The serving URL for `path` if it is in the bot's attachments dir, else null. For a remote
 * address `<bot>@<host>` the path is on THAT host, and the URL goes through this host's proxy.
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
    const url = m ? attachmentUrl(bot, m[2]!) : null
    if (m && url) {
      flush()
      const name = m[2]!.trim().split('/').pop()!
      const kind = m[1] === 'image' ? 'image' : m[1] === 'audio' || isAudioName(name) ? 'audio' : 'file'
      out.push({ kind, path: m[2]!.trim(), url, name })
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
