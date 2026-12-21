// Pictures and files of a bot's Telegram messages, for the Chat timeline.
//
// The transcript names a file by an absolute path on the bot's computer, often in a temp or
// scratch folder that is cleared later. When the timeline is read, each viewable file is COPIED
// into the bot's own web attachments store (chat.ts attachmentsDir) and the page is given the
// copy's id; it then shows it exactly like a web attachment, through the same route (and, for a
// bot on another computer, the same proxy). A path from a transcript is never served.
//
// What is copied: a regular file, at most MAX_BYTES, whose first bytes say it is a picture
// (png, jpeg, gif, webp), a video (mp4, mov, webm) or a pdf, or which is plain text with a text
// extension. The type comes from the bytes, never from the name. Anything in a credentials
// place (ssh, cloud, keychains, env files, this tool's own config) is refused. Nothing is fetched
// from Telegram.
//
// The copy's id is a hash of the message's key and the file's place in it, so reading the same
// timeline again finds the copy (even after the original is gone) and copies nothing twice.

import { createHash, randomBytes } from 'node:crypto'
import { closeSync, copyFileSync, fstatSync, statSync, mkdirSync, openSync, readSync, realpathSync, renameSync, unlinkSync } from 'node:fs'
import { basename, extname, join, sep } from 'node:path'
import type { ChannelItem, ChannelMedia } from '../lib/claude/channel-activity.ts'
import { markerName } from '../chat/view.ts'

/** Largest file copied. */
export const MAX_BYTES = 25 * 1024 * 1024
/** Most bytes copied in one read of the timeline; the rest are copied by the next one. */
export const MAX_BYTES_PER_READ = 100 * 1024 * 1024

export type SniffedKind = { ext: string; kind: 'image' | 'video' | 'file' }

const TEXT_EXTS = new Set(['.txt', '.md', '.log', '.csv', '.json'])

/** What a file is, from its first bytes (and, for text, its extension); null when it is none we show. */
export function sniffMedia(head: Uint8Array, fileName: string): SniffedKind | null {
  const h = (i: number) => head[i] ?? 0
  const ascii = (from: number, s: string) => [...s].every((c, i) => h(from + i) === c.charCodeAt(0))
  if (h(0) === 0x89 && ascii(1, 'PNG')) return { ext: '.png', kind: 'image' }
  if (h(0) === 0xff && h(1) === 0xd8 && h(2) === 0xff) return { ext: '.jpg', kind: 'image' }
  if (ascii(0, 'GIF8')) return { ext: '.gif', kind: 'image' }
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return { ext: '.webp', kind: 'image' }
  if (ascii(4, 'ftyp')) return { ext: ascii(8, 'qt') ? '.mov' : '.mp4', kind: 'video' }
  if (h(0) === 0x1a && h(1) === 0x45 && h(2) === 0xdf && h(3) === 0xa3) return { ext: '.webm', kind: 'video' }
  if (ascii(0, '%PDF-')) return { ext: '.pdf', kind: 'file' }
  const ext = extname(fileName).toLowerCase()
  if (TEXT_EXTS.has(ext) && head.length > 0 && !head.includes(0)) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(head)
      return { ext, kind: 'file' }
    } catch {
      // a multi-byte character cut by the end of the sample is fine; anything else is not text
      const cut = head.subarray(0, head.length - 3)
      try { new TextDecoder('utf-8', { fatal: true }).decode(cut); return { ext, kind: 'file' } } catch { return null }
    }
  }
  return null
}

const SECRET_DIRS = new Set(['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.gcloud', '.password-store', 'keychains'])

/** Places a copy is never made from: credentials, keys, env files, and this tool's own config. */
export function isSecretPath(abs: string): boolean {
  const segs = abs.split(sep).filter(Boolean)
  const name = (segs[segs.length - 1] ?? '').toLowerCase()
  if (segs.some(s => SECRET_DIRS.has(s.toLowerCase()))) return true
  if (name === '.env' || name.startsWith('.env.') || name.endsWith('.env')) return true
  if (['.netrc', '.npmrc', '.pgpass', 'credentials', 'credentials.json', 'token', 'tokens.json', 'access.json'].includes(name)) return true
  if (/^id_[a-z0-9]+$/.test(name) || /\.(pem|key|p12|pfx|keystore)$/.test(name)) return true
  // ~/.seeyourai/bots (each bot's .env) and ~/.seeyourai/config
  const i = segs.indexOf('.seeyourai')
  if (i >= 0 && ['bots', 'config', 'secrets'].includes(segs[i + 1] ?? '')) return true
  return false
}

function idFor(key: string, index: number, src: string, ext: string): string {
  return `tg-${createHash('sha1').update(`${key}\0${index}\0${src}`).digest('hex').slice(0, 20)}${ext}`
}

const COPY_EXTS = ['.png', '.jpg', '.gif', '.webp', '.mp4', '.mov', '.webm', '.pdf', '.txt', '.md', '.log', '.csv', '.json']

function readHead(abs: string): { head: Uint8Array; size: number; real: string } | 'missing' | 'skipped' {
  let real: string
  try {
    real = realpathSync(abs)
  } catch {
    return 'missing'
  }
  if (isSecretPath(real)) return 'skipped'
  let fd: number
  try {
    fd = openSync(real, 'r')
  } catch {
    return 'skipped'
  }
  try {
    const st = fstatSync(fd)
    if (!st.isFile() || st.size === 0 || st.size > MAX_BYTES) return 'skipped'
    const head = new Uint8Array(Math.min(4096, st.size))
    const n = readSync(fd, head, 0, head.length, 0)
    return { head: head.subarray(0, n), size: st.size, real }
  } finally {
    closeSync(fd)
  }
}

/**
 * Items with their files copied into `dir` (the bot's attachments store) and described as `media`;
 * `paths` is gone from the result. Never throws: a file that cannot be copied is named with a note.
 */
export function attachTelegramMedia(items: readonly ChannelItem[], dir: string): ChannelItem[] {
  let budget = MAX_BYTES_PER_READ
  let made = false
  return items.map(it => {
    const { paths, ...rest } = it
    if (!paths?.length) return rest
    const media: ChannelMedia[] = []
    paths.forEach((src, i) => {
      const name = markerName(basename(src)) || 'file'
      // Already copied (a copy is named from the message and the file's place in it): use it, the original may be gone.
      for (const ext of COPY_EXTS) {
        const id = idFor(it.key, i, src, ext)
        const have = statOrNull(join(dir, id))
        if (have) {
          media.push({ id, name, size: have, kind: kindOfExt(ext) })
          return
        }
      }
      const got = readHead(src)
      if (got === 'missing' || got === 'skipped') { media.push({ name, note: got }); return }
      const sniffed = sniffMedia(got.head, name)
      if (!sniffed) { media.push({ name, note: 'skipped' }); return }
      if (got.size > budget) return // the next read copies it; until then it is only named (files keeps its name)
      const id = idFor(it.key, i, src, sniffed.ext)
      const tmp = join(dir, `.tmp-${randomBytes(6).toString('hex')}`)
      try {
        if (!made) { mkdirSync(dir, { recursive: true }); made = true }
        copyFileSync(got.real, tmp)
        renameSync(tmp, join(dir, id))
        budget -= got.size
        media.push({ id, name, size: got.size, kind: sniffed.kind })
      } catch {
        try { unlinkSync(tmp) } catch { /* not made */ }
        media.push({ name, note: 'skipped' })
      }
    })
    if (!media.length) return rest
    // What `media` shows is no longer only a name.
    const files = [...(rest.files ?? [])]
    for (const m of media) {
      const k = files.indexOf(basename(m.name))
      if (k >= 0) files.splice(k, 1)
      else { const k2 = files.findIndex(f => markerName(f) === m.name); if (k2 >= 0) files.splice(k2, 1) }
    }
    const out: ChannelItem = { ...rest, media }
    if (files.length) out.files = files
    else delete out.files
    return out
  })
}

function statOrNull(abs: string): number | null {
  try { const st = statSync(abs); return st.isFile() ? st.size : null } catch { return null }
}

function kindOfExt(ext: string): 'image' | 'video' | 'file' {
  if (['.png', '.jpg', '.gif', '.webp'].includes(ext)) return 'image'
  if (['.mp4', '.mov', '.webm'].includes(ext)) return 'video'
  return 'file'
}
