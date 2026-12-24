// An agent's still picture: a JPG, PNG or WebP the owner uploaded, kept beside the agent as
// agent-picture.jpg, agent-picture.png or agent-picture.webp (one at a time). The bytes decide the type, never the
// name they were sent under and never the Content-Type. SVG is not a picture here, and neither is
// a web page, a GIF, an animated WebP or an APNG: a first version is a still.
//
// Shown through the same address as an avatar still (GET /api/bot/<name>/avatar-still) when
// BOT_PICTURE is `image`, so a phone and another computer already know how to ask for it. The
// upload itself is POST /api/bot/<name>/picture-image and does not change the kind; the picker sets
// that, the same way a .vrm upload does.
//
// A file already in the folder is trusted only as far as its first bytes. A hand-placed animation
// whose marker sits past those bytes can still be served; the upload path reads the whole file.

import { lstat, open, readFile, readlink, rm, stat, symlink, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic, writeStreamAtomic } from '../lib/core/atomic-write.ts'
import { MAX_PICTURE_IMAGE_BYTES } from './view.ts'

export const PICTURE_IMAGE_FILES = { 'image/jpeg': 'agent-picture.jpg', 'image/png': 'agent-picture.png', 'image/webp': 'agent-picture.webp' } as const
export type PictureImageType = keyof typeof PICTURE_IMAGE_FILES
const LEGACY_PICTURE_IMAGE_FILES = { 'image/jpeg': 'picture.jpg', 'image/png': 'picture.png', 'image/webp': 'picture.webp' }

/** How many leading bytes a serve checks. Enough for the magic, a VP8X flag and an acTL after IHDR. */
const SNIFF_BYTES = 256

const STILL_MSG = 'an image picture must be a still JPG, PNG or WebP'
const ANIMATED_MSG = 'an animated image is not supported yet; use a still JPG, PNG or WebP'

export class PictureImageError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'PictureImageError'
  }
}

export interface PictureImage { path: string; type: PictureImageType; size: number; mtimeMs: number; version: string }

const versionOf = (mtimeMs: number, size: number) => `${Math.round(mtimeMs).toString(36)}-${size.toString(36)}`

function u32le(b: Uint8Array, i: number): number {
  return (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0
}

function u32be(b: Uint8Array, i: number): number {
  return ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0
}

function tagAt(b: Uint8Array, i: number): string {
  return String.fromCharCode(b[i]!, b[i + 1]!, b[i + 2]!, b[i + 3]!)
}

/** JPEG, PNG or WebP by magic at the start of the file. Null for anything else, including SVG. */
export function imageType(head: Uint8Array): PictureImageType | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47 && head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a) return 'image/png'
  if (head.length >= 12 && tagAt(head, 0) === 'RIFF' && tagAt(head, 8) === 'WEBP') return 'image/webp'
  return null
}

/** A WebP whose animation flag or animation chunk is in `b`. A chunk that runs past `b` stops the walk. */
function animatedWebp(b: Uint8Array): boolean {
  let i = 12
  for (let n = 0; n < 64 && i + 8 <= b.length; n++) {
    const tag = tagAt(b, i)
    const size = u32le(b, i + 4)
    if (size > b.length - (i + 8)) return false
    if (tag === 'ANIM' || tag === 'ANMF') return true
    // VP8X flags are a little-endian word; the animation bit is 0x02 of the first payload byte.
    if (tag === 'VP8X' && size >= 1 && (b[i + 8]! & 0x02) !== 0) return true
    const step = 8 + size + (size & 1)
    if (step < 8) return false
    i += step
  }
  return false
}

/** An APNG: an acTL chunk before the first IDAT. A chunk that runs past `b` stops the walk. */
function apng(b: Uint8Array): boolean {
  let i = 8
  for (let n = 0; n < 64 && i + 8 <= b.length; n++) {
    const len = u32be(b, i)
    const type = tagAt(b, i + 4)
    if (type === 'IDAT' || type === 'IEND') return false
    if (type === 'acTL') return true
    if (len > b.length - (i + 12)) return false
    const next = i + 12 + len
    if (next <= i) return false
    i = next
  }
  return false
}

function withoutBom(b: Uint8Array): Uint8Array {
  let i = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0
  while (i < b.length && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d)) i++
  return i === 0 ? b : b.subarray(i)
}

/** Why these bytes are not a still picture, or null when they are. */
export function imageProblem(bytes: Uint8Array): string | null {
  if (bytes.length === 0) return 'no picture was sent'
  const head = withoutBom(bytes)
  if (head.length === 0) return 'no picture was sent'
  if (head[0] === 0x3c) {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(head.subarray(0, Math.min(head.length, 512))).toLowerCase()
    if (text.startsWith('<svg') || (text.startsWith('<?xml') && text.includes('<svg'))) return 'SVG is not allowed; use a still JPG, PNG or WebP'
    if (text.startsWith('<!doctype html') || text.startsWith('<html') || text.startsWith('<head') || text.startsWith('<body') || text.startsWith('<script')) return 'that is a web page, not a picture'
    return STILL_MSG
  }
  if (head.length >= 6) {
    const gif = String.fromCharCode(...head.subarray(0, 6))
    if (gif === 'GIF87a' || gif === 'GIF89a') return ANIMATED_MSG
  }
  const type = imageType(bytes)
  if (!type) return STILL_MSG
  if (type === 'image/webp' && animatedWebp(bytes)) return ANIMATED_MSG
  if (type === 'image/png' && apng(bytes)) return ANIMATED_MSG
  return null
}

/**
 * Read the newest still with one of these names. Check its size and leading bytes.
 */
async function findPictureImage(botDir: string, files: Record<PictureImageType, string>): Promise<PictureImage | null> {
  let best: PictureImage | null = null
  for (const [type, name] of Object.entries(files) as [PictureImageType, string][]) {
    const path = join(botDir, name)
    try {
      const st = await stat(path)
      if (!st.isFile() || st.size > MAX_PICTURE_IMAGE_BYTES || st.size < 12) continue
      const fh = await open(path, 'r')
      let head: Uint8Array
      try {
        head = new Uint8Array(Math.min(SNIFF_BYTES, st.size))
        await fh.read(head, 0, head.length, 0)
      } finally {
        await fh.close()
      }
      if (imageType(head) !== type || imageProblem(head) !== null) continue
      if (!best || st.mtimeMs > best.mtimeMs) best = { path, type, size: st.size, mtimeMs: st.mtimeMs, version: versionOf(st.mtimeMs, st.size) }
    } catch { /* none of this name */ }
  }
  return best
}

/** The saved upload, under a name reserved for agent pictures. */
export function uploadedPictureImage(botDir: string): Promise<PictureImage | null> {
  return findPictureImage(botDir, PICTURE_IMAGE_FILES)
}

/** The chosen image, including files saved by older versions. */
export async function pictureImage(botDir: string): Promise<PictureImage | null> {
  return (await uploadedPictureImage(botDir)) ?? findPictureImage(botDir, LEGACY_PICTURE_IMAGE_FILES)
}

/** The upload files as they are now. The returned call puts them back, for a change that failed half way. */
export async function holdPictureImages(botDir: string): Promise<() => Promise<void>> {
  const held = await Promise.all(Object.values(PICTURE_IMAGE_FILES).map(async name => {
    const path = join(botDir, name)
    const st = await lstat(path).catch(() => null)
    if (!st) return () => rm(path, { force: true })
    if (st.isSymbolicLink()) {
      const to = await readlink(path)
      return async () => { await rm(path, { force: true }); await symlink(to, path) }
    }
    // Anything else that is not a file is not a picture, and is left alone.
    if (!st.isFile()) return async () => {}
    const bytes = await readFile(path)
    return async () => { await writeFileAtomic(path, bytes, { mode: st.mode & 0o777 }); await utimes(path, st.atime, st.mtime) }
  }))
  return async () => { for (const restore of held) await restore() }
}

/**
 * Keep an uploaded still. `declared` is the Content-Length when the request sent one: over the cap,
 * nothing is read. The type is the bytes. A refusal leaves whatever picture was already there.
 */
export async function savePictureImage(botDir: string, body: ReadableStream<Uint8Array> | null, declared: number | null): Promise<PictureImage> {
  const tooBig = () => new PictureImageError(`an image picture can be at most ${MAX_PICTURE_IMAGE_BYTES / (1024 * 1024)} MB`, 413)
  if (declared !== null && declared > MAX_PICTURE_IMAGE_BYTES) throw tooBig()
  if (!body) throw new PictureImageError('no picture was sent', 400)
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_PICTURE_IMAGE_BYTES) {
        await reader.cancel().catch(() => {})
        throw tooBig()
      }
      chunks.push(value)
    }
  } catch (e) {
    if (e instanceof PictureImageError) throw e
    throw new PictureImageError(e instanceof Error ? e.message : String(e), 400)
  }
  const bytes = new Uint8Array(total)
  let at = 0
  for (const c of chunks) { bytes.set(c, at); at += c.byteLength }
  const problem = imageProblem(bytes)
  if (problem) throw new PictureImageError(problem, 400)
  const type = imageType(bytes)
  if (!type) throw new PictureImageError(STILL_MSG, 400)
  const name = PICTURE_IMAGE_FILES[type]
  try {
    await writeStreamAtomic(join(botDir, name), new Blob([bytes]).stream())
    for (const other of Object.values(PICTURE_IMAGE_FILES)) if (other !== name) await rm(join(botDir, other), { force: true })
  } catch (e) {
    if (e instanceof PictureImageError) throw e
    throw new PictureImageError(e instanceof Error ? e.message : String(e), 500)
  }
  const saved = await uploadedPictureImage(botDir)
  if (!saved) throw new PictureImageError('the picture was saved but cannot be read back', 500)
  return saved
}
