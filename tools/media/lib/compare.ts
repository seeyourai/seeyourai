// Is a new picture the same as the one it would replace, to the eye? Both are decoded to RGBA
// (dwebp, libwebp's own decoder, beside cwebp) and compared with pixelmatch: a pixel differs
// when its colour is further off than THRESHOLD, anti-aliased edges not counted. Same = the size
// is the same and no more than MAX_CHANGED_PIXELS differ. A picture that is the same keeps its old
// bytes, so a pull request never carries a file that only re-encoding changed.

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pixelmatch from 'pixelmatch'

/** pixelmatch's per-pixel colour distance, 0 (exact) to 1. */
export const THRESHOLD = 0.1
/**
 * The most pixels that may differ for two pictures to be the same: a COUNT, not a share, so a
 * real change (a word is some dozens of pixels) is not lost in a big picture, as a share of
 * 0.1% lost a 0.07% text change.
 *
 * Set just above the noise of a rerun: 5 December 2026, every scene made 4 times in a row on
 * unchanged code (and 30 loads of one page), the most pixels that differed between two renders of
 * a scene without a 3D buddy or a chat composer was 12. Scenes that are noisier than that say so
 * themselves, with the measurement: `maxChanged` on the scene (scene-kit.ts COMPOSER_NOISE,
 * AVATAR_NOISE, and a few in scenes/).
 */
export const MAX_CHANGED_PIXELS = 20

export interface Rgba {
  width: number
  height: number
  data: Uint8Array
}

export interface Verdict {
  same: boolean
  /** How many pixels differ (the larger picture's pixel count when the sizes differ). */
  changed: number
  /** Share of pixels that differ, 0 to 1 (1 when the sizes differ). */
  differ: number
}

/** Two decoded pictures, compared. `diff`, if given, is drawn with the differing pixels in red. */
export function compareRgba(a: Rgba, b: Rgba, diff?: Uint8Array, maxChanged = MAX_CHANGED_PIXELS): Verdict {
  if (a.width !== b.width || a.height !== b.height) return { same: false, changed: Math.max(a.width * a.height, b.width * b.height), differ: 1 }
  const n = a.width * a.height
  const bad = pixelmatch(a.data, b.data, diff ?? null, a.width, a.height, { threshold: THRESHOLD, includeAA: false })
  const differ = n ? bad / n : 0
  return { same: bad <= maxChanged, changed: bad, differ }
}

export function dwebp(): string {
  const bin = Bun.which('dwebp')
  if (!bin) throw new Error('dwebp is not on PATH: install libwebp (`brew install webp`, or `apt install webp`)')
  return bin
}

/** A PAM (P7) file, as `dwebp -pam` writes it: a text header, then RGBA rows. */
export function parsePam(buf: Uint8Array): Rgba {
  const head = new TextDecoder().decode(buf.subarray(0, Math.min(buf.length, 256)))
  const end = head.indexOf('ENDHDR\n')
  if (!head.startsWith('P7\n') || end < 0) throw new Error('not a PAM file')
  const field = (k: string) => Number(new RegExp(`^${k} (\\d+)$`, 'm').exec(head)?.[1])
  const width = field('WIDTH'), height = field('HEIGHT'), depth = field('DEPTH')
  if (depth !== 4) throw new Error(`PAM depth ${depth}, expected RGBA`)
  const data = buf.subarray(end + 'ENDHDR\n'.length)
  if (data.length < width * height * 4) throw new Error('PAM file is short')
  // A copy: pixelmatch reads it as 32-bit words, and the header leaves it unaligned.
  return { width, height, data: new Uint8Array(data.subarray(0, width * height * 4)) }
}

let scratch: string | null = null

/** A WebP file (path or bytes) decoded to RGBA. dwebp reads only files, so bytes go through one. */
export function decodeWebp(src: string | Uint8Array): Rgba {
  let file = src as string
  if (typeof src !== 'string') {
    scratch ??= mkdtempSync(join(tmpdir(), 'seeyourai-compare-'))
    file = join(scratch, 'in.webp')
    writeFileSync(file, src)
  }
  const p = Bun.spawnSync([dwebp(), '-quiet', '-pam', file, '-o', '-'], { stdout: 'pipe', stderr: 'pipe' })
  if (p.exitCode !== 0) throw new Error(`dwebp failed: ${p.stderr.toString().trim()}`)
  return parsePam(p.stdout)
}

/** RGBA as a PAM file, which cwebp reads. */
export function toPam(img: Rgba): Uint8Array {
  const head = new TextEncoder().encode(`P7\nWIDTH ${img.width}\nHEIGHT ${img.height}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n`)
  const out = new Uint8Array(head.length + img.data.length)
  out.set(head)
  out.set(img.data, head.length)
  return out
}

/** "unchanged" (with the pixels that moved, if any), or how much differs. */
export const describe = (v: Verdict): string => (v.same ? (v.changed ? `unchanged (${v.changed} px noise)` : 'unchanged') : v.differ >= 1 ? 'updated (new size)' : `updated (${v.changed} px differ, ${(v.differ * 100).toFixed(2)}%)`)
