// Files in a chat: where they are kept, what kind they are, and sending one to a browser.

import { lstat, mkdir, open, realpath, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { cleanAttachmentId, sanitizeId } from './thread-id.ts'
import { markerLine } from './markers.ts'
import { HTML_ATTACHMENT_HEADERS, isHtmlAttachment } from './html-attachment.ts'
import { chatDir } from './store.ts'
import { contentDisposition, parseRange } from '../lib/core/http-file.ts'

/** Where a bot's chat attachments live. Beside the threads, not inside them. */
export function attachmentsDir(home: string, bot: string): string {
  return join(chatDir(home, bot), 'attachments')
}

/** Extension for a stored attachment. Only the client's extension is used, after stripping anything path-like. */
export function attachmentExt(filename: string | undefined, contentType: string | undefined): string {
  const fromName = String(filename ?? '')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .match(/\.([a-zA-Z0-9]{1,8})$/)
  const t = String(contentType ?? '').split(';')[0]!.trim().toLowerCase()
  // A voice note recorded in the browser is audio in a .webm: the chat shows .webm as a video, .weba as sound.
  if (fromName) return fromName[1]!.toLowerCase() === 'webm' && t.startsWith('audio/') ? '.weba' : `.${fromName[1]!.toLowerCase()}`
  const known: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/heic': '.heic',
    'application/pdf': '.pdf',
    'text/plain': '.txt',
    // Audio, so a voice note with no filename still plays inline (decided by extension).
    'audio/ogg': '.ogg',
    'audio/opus': '.opus',
    'audio/mpeg': '.mp3',
    'audio/mp3': '.mp3',
    'audio/mp4': '.m4a',
    'audio/m4a': '.m4a',
    'audio/x-m4a': '.m4a',
    'audio/aac': '.aac',
    'audio/x-aac': '.aac',
    'audio/wav': '.wav',
    'audio/wave': '.wav',
    'audio/x-wav': '.wav',
    'audio/vnd.wave': '.wav',
    'audio/flac': '.flac',
    'audio/x-flac': '.flac',
    'audio/webm': '.weba',
  }
  return known[t] ?? '.bin'
}

/**
 * The audio type of a file from its first bytes, or null. Names extension-less
 * uploads and types served attachments, since an extension can lie.
 * Only audio is sniffed, never html/svg/script.
 */
export function sniffAudioType(head: Uint8Array): string | null {
  const b = head
  const ascii = (at: number, s: string) => {
    if (b.length < at + s.length) return false
    for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false
    return true
  }
  if (ascii(0, 'OggS')) return 'audio/ogg'
  if (ascii(0, 'ID3')) return 'audio/mpeg'
  if (ascii(0, 'RIFF') && ascii(8, 'WAVE')) return 'audio/wav'
  if (ascii(0, 'fLaC')) return 'audio/flac'
  // ISO BMFF: only the audio brands — a generic isom/mp42 could be video.
  if (ascii(4, 'ftyp') && (ascii(8, 'M4A ') || ascii(8, 'M4B '))) return 'audio/mp4'
  // EBML (Matroska/WebM). Cannot tell audio from video; the caller keeps a video/* extension type.
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm'
  // Bare frame sync (no ID3 tag): 11 set bits. Layer bits 00 = ADTS AAC,
  // anything else = MPEG audio layer I-III.
  if (b.length >= 2 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0) {
    if ((b[1]! & 0xf6) === 0xf0) return 'audio/aac'
    if ((b[1]! & 0x06) !== 0) return 'audio/mpeg'
  }
  return null
}

/** Extension for a sniffed audio type (the inverse of attachmentExt's map). */
const SNIFFED_EXT: Record<string, string> = {
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/flac': '.flac',
  'audio/mp4': '.m4a',
  'audio/webm': '.weba',
  'audio/aac': '.aac',
}

/**
 * The response for GET /api/chat/<bot>/attachments/<id>, given the resolved path and the Range header.
 *
 * The download and source URL keeps HTML and SVG inert with nosniff and a sandbox CSP. `img-src`/`media-src 'self'`
 * let a picture or voice sample load when opened in its own tab.
 *
 * Audio/video get `sandbox allow-same-origin`, because under a bare `sandbox`
 * Chrome's media document has an opaque origin and never loads the file. That
 * token is only dangerous with allow-scripts, which is never granted.
 */
export async function attachmentResponse(abs: string, range: string | null, downloadName?: string | null): Promise<Response> {
  const f = Bun.file(abs)
  if (!(await f.exists())) return Response.json({ error: 'no such attachment' }, { status: 404 })
  const size = f.size
  const extType = f.type || 'application/octet-stream'
  const sniffed = sniffAudioType(new Uint8Array(await f.slice(0, 16).arrayBuffer()))
  // A sniffed audio type wins over the extension, except that a .webm/.mp4 video keeps its own.
  const type = sniffed && !extType.startsWith('video/') ? sniffed : extType
  const disp = downloadName ? contentDisposition(downloadName) : undefined
  const headers: Record<string, string> = {
    'content-type': type,
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=3600',
    'x-content-type-options': 'nosniff',
    'content-security-policy': `${/^(audio|video)\//.test(type) ? 'sandbox allow-same-origin' : 'sandbox'}; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'`,
    ...(disp ? { 'content-disposition': disp } : {}),
  }
  const r = parseRange(range, size)
  if (r === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } })
  }
  if (r) {
    return new Response(f.slice(r.start, r.end + 1), {
      status: 206,
      headers: { ...headers, 'content-range': `bytes ${r.start}-${r.end}/${size}`, 'content-length': String(r.end - r.start + 1) },
    })
  }
  return new Response(f, { headers: { ...headers, 'content-length': String(size) } })
}

/** Serve a whole HTML page with an opaque origin for the attachment viewer. */
export async function htmlAttachmentResponse(home: string, bot: string, abs: string, id: string): Promise<Response> {
  if (!isHtmlAttachment(id) || abs !== join(attachmentsDir(home, bot), id)) {
    return Response.json({ error: 'bad HTML attachment id' }, { status: 400 })
  }
  const canonicalHome = await realpath(home).catch(() => null)
  const canonicalFile = await realpath(abs).catch(() => null)
  if (!canonicalFile || !canonicalHome || canonicalFile !== join(attachmentsDir(canonicalHome, bot), id)) {
    return Response.json({ error: 'no such HTML attachment' }, { status: 404 })
  }
  // Open without following a replacement symlink, and only serve a regular file.
  const file = await open(canonicalFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null)
  if (!file) return Response.json({ error: 'no such HTML attachment' }, { status: 404 })
  try {
    const opened = await file.stat()
    const entry = await lstat(canonicalFile).catch(() => null)
    if (opened.isFile() && entry?.dev === opened.dev && entry.ino === opened.ino &&
        await realpath(canonicalFile).catch(() => null) === canonicalFile) {
      return new Response(file.readableWebStream({ autoClose: true }), {
        headers: { ...HTML_ATTACHMENT_HEADERS, 'content-length': String(opened.size) },
      })
    }
  } catch (err) {
    await file.close()
    throw err
  }
  await file.close()
  return Response.json({ error: 'no such HTML attachment' }, { status: 404 })
}

export interface StoredAttachment {
  id: string
  /** Absolute path on the host — this is what goes in the message text. */
  path: string
  /** Original client-side name, for display only. */
  name: string
  size: number
  contentType: string
}

/** Persist one uploaded file and return where it landed. */
export async function saveAttachment(
  home: string,
  bot: string,
  threadId: string,
  bytes: Uint8Array,
  opts: { filename?: string; contentType?: string } = {},
): Promise<StoredAttachment> {
  const dir = attachmentsDir(home, bot)
  await mkdir(dir, { recursive: true })
  // The id carries the thread, plus a random tail so same-second shares cannot collide.
  let ext = attachmentExt(opts.filename, opts.contentType)
  // No usable name or type (voice notes often arrive as octet-stream): name it from its bytes if audio.
  if (ext === '.bin') ext = SNIFFED_EXT[sniffAudioType(bytes.subarray(0, 16)) ?? ''] ?? ext
  const id = `${sanitizeId(threadId)}-${randomBytes(4).toString('hex')}${ext}`
  const abs = join(dir, id)
  await writeFile(abs, bytes)
  return {
    id,
    path: abs,
    name: String(opts.filename ?? id).slice(0, 200),
    size: bytes.byteLength,
    contentType: String(opts.contentType ?? 'application/octet-stream').split(';')[0]!.trim(),
  }
}

/** Resolve an attachment id to a path, refusing anything but a plain filename in the bot's attachments dir. */
export function attachmentPath(home: string, bot: string, id: string): string | null {
  const dir = attachmentsDir(home, bot)
  const clean = cleanAttachmentId(id)
  if (!clean) return null
  const abs = join(dir, clean)
  return abs.startsWith(dir + '/') ? abs : null
}

/**
 * The message text for a share. The model reads this: it names the absolute path
 * and says the file is local, so the next step is Read.
 */
export function attachmentMessage(caption: string, files: StoredAttachment[]): string {
  const head = caption.trim()
  // The original name and size ride in the marker (see chat-markers.ts); a file with no name of its own has nothing to add.
  const lines = files.map(f =>
    markerLine(f.contentType.startsWith('image/') ? 'image' : 'file', f.path, f.name === f.id ? '' : f.name, f.size),
  )
  return [head, ...lines].filter(Boolean).join('\n')
}
