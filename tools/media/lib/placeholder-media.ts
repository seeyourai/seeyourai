// Made-up pictures, video and files for the chat scenes: a PNG written from a colour gradient (no
// photo of anyone, nothing to license) and a few seconds of a colour field from ffmpeg.

import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

export type Rgb = [number, number, number]

const CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff
  for (const b of buf) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const v = new DataView(out.buffer)
  v.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

/** A PNG, `w` x `h`: a diagonal gradient from `a` to `b`, with a lighter disc (a sun) when `disc`. */
export function gradientPng(w: number, h: number, a: Rgb, b: Rgb, disc = true): Uint8Array {
  const raw = new Uint8Array((w * 3 + 1) * h)
  const cx = w * 0.7
  const cy = h * 0.35
  const r = Math.min(w, h) * 0.16
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0
    for (let x = 0; x < w; x++) {
      const t = (x / w + y / h) / 2
      const inDisc = disc && (x - cx) ** 2 + (y - cy) ** 2 < r * r
      for (let c = 0; c < 3; c++) {
        const base = a[c]! + (b[c]! - a[c]!) * t
        raw[y * (w * 3 + 1) + 1 + x * 3 + c] = Math.round(inDisc ? Math.min(255, base + 70) : base)
      }
    }
  }
  const head = new Uint8Array(13)
  const v = new DataView(head.buffer)
  v.setUint32(0, w)
  v.setUint32(4, h)
  head[8] = 8 // bit depth
  head[9] = 2 // truecolour
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

/** A small WebM (VP8, plays in every Chrome) of a moving colour field, at `path`. Needs ffmpeg (the stage's PATH has none: SEEYOURAI_MEDIA_FFMPEG is where it is). */
export function colourVideo(path: string, w = 320, h = 240, seconds = 2): void {
  const r = Bun.spawnSync([process.env.SEEYOURAI_MEDIA_FFMPEG || 'ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=${w}x${h}:d=${seconds}:r=15:c0=0x2a6f97:c1=0xf2a65a:seed=7:x0=0:y0=0:x1=${w}:y1=${h}:speed=0.02`,
    '-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-b:v', '200k', '-an', path], { stdout: 'ignore', stderr: 'pipe' })
  if (r.exitCode !== 0) throw new Error(`ffmpeg could not make the example video: ${r.stderr.toString().slice(0, 300)}`)
}

/** A one-page PDF, padded to about `size` bytes with a comment (what a real one would carry as content). */
export function examplePdf(path: string, size = 48_000): number {
  const body = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n'
  const tail = 'trailer<</Root 1 0 R>>\n%%EOF\n'
  const pad = `% ${'.'.repeat(Math.max(0, size - body.length - tail.length - 3))}\n`
  writeFileSync(path, body + pad + tail)
  return (body + pad + tail).length
}
