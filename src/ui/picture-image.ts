// A still picture for an agent, prepared in the browser before it is uploaded
// (POST /api/bot/<bot>/picture-image). The server checks the bytes again. This file is the page's:
// it uses the canvas, and nothing here reads the disk.

import { MAX_PICTURE_IMAGE_BYTES } from '../lib/bot/picture.ts'

/** The square the page sends: sharp at the largest picture on a 3x screen, and still small. */
export const PICTURE_IMAGE_PX = 256

/** Where the uploaded still is, before or after it is the chosen kind. `version` makes a new one a new address. */
export function pictureImageUrl(bot: string, version = ''): string {
  const v = version ? `?v=${encodeURIComponent(version)}` : ''
  return `/api/bot/${encodeURIComponent(bot)}/picture-image${v}`
}

/** Whether this computer has an uploaded still for the bot. A bot on another computer is drawn from its listing, not this. */
export async function hasPictureImage(bot: string): Promise<boolean> {
  if (bot.includes('@')) return false
  try {
    const res = await fetch(pictureImageUrl(bot), { method: 'HEAD', cache: 'no-store' })
    return res.ok
  } catch {
    return false
  }
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) => new Promise<Blob | null>(resolve => canvas.toBlob(b => resolve(b), type, quality))

/**
 * Cover-crop `file` to a square still, as a WebP (a PNG from a browser that cannot write WebP).
 * A file the browser cannot decode is refused here, so the original bytes (an SVG, a page) are never sent.
 */
export async function preparePictureImage(file: File): Promise<Blob> {
  if (file.size > MAX_PICTURE_IMAGE_BYTES) throw new Error(`an image picture can be at most ${MAX_PICTURE_IMAGE_BYTES / (1024 * 1024)} MB`)
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(file)
    const side = PICTURE_IMAGE_PX
    const canvas = document.createElement('canvas')
    canvas.width = side
    canvas.height = side
    const g = canvas.getContext('2d')
    if (!g) throw new Error('no 2D canvas here')
    const scale = Math.max(side / bitmap.width, side / bitmap.height)
    const w = bitmap.width * scale
    const h = bitmap.height * scale
    g.imageSmoothingQuality = 'high'
    g.drawImage(bitmap, (side - w) / 2, (side - h) / 2, w, h)
    const blob = (await toBlob(canvas, 'image/webp', 0.9)) ?? (await toBlob(canvas, 'image/png'))
    if (!blob) throw new Error('the picture could not be written')
    return blob
  } catch (e) {
    if (e instanceof Error && (e.message.startsWith('an image picture') || e.message === 'no 2D canvas here' || e.message === 'the picture could not be written')) throw e
    throw new Error('that file is not a still JPG, PNG or WebP')
  } finally {
    bitmap?.close()
  }
}
