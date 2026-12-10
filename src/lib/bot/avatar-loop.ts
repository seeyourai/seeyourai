// The shape of a bot's idle loop: a short, seamless loop of its own model breathing, swaying a
// little and blinking once, drawn in the browser from avatar.vrm (ui/avatar/own-loop.ts) and kept
// by the daemon beside the model (lib/bot/avatar.ts saveLoop) as `avatar-loop.webp`.
//
// It is a frame strip, not an animated picture: LOOP_FRAMES square frames side by side in one
// still WebP, which the page steps through with CSS (styles.css .avatar-loop). A browser can write a
// still WebP on its own (canvas.toBlob); writing an animated one needs a WebP encoder compiled to
// WebAssembly, a heavy download for two seconds of breathing. Stepping a strip also makes reduced
// motion trivial: the page shows the still instead.
//
// No I/O here: the page and the daemon both read it.

/** Frames in a loop. */
export const LOOP_FRAMES = 24
/** How long one pass of the loop takes, in milliseconds. */
export const LOOP_MS = 2000
/** One frame's width and height as the page makes it: sharp up to 40 px on a 3x screen, and small. */
export const LOOP_FRAME_PX = 128
/** The smallest and largest frame height the daemon keeps. */
export const LOOP_MIN_PX = 48
export const LOOP_MAX_PX = 256
/** The biggest loop taken or served. */
export const MAX_LOOP_BYTES = 300 * 1024

/** The bytes of a loop's header that loopProblem reads. */
export const LOOP_HEAD_BYTES = 30

const at = (b: Uint8Array, i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0))

/**
 * A WebP's width and height, from its first 30 bytes (a lossy `VP8 `, a lossless `VP8L`, or an
 * extended `VP8X` file), and whether it is animated. null when it is not a WebP.
 */
export function webpInfo(b: Uint8Array): { width: number; height: number; animated: boolean } | null {
  if (b.byteLength < LOOP_HEAD_BYTES || !at(b, 0, 'RIFF') || !at(b, 8, 'WEBP')) return null
  const u24 = (i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16)
  if (at(b, 12, 'VP8X')) return { width: u24(24) + 1, height: u24(27) + 1, animated: (b[20]! & 0x02) !== 0 }
  if (at(b, 12, 'VP8 ')) {
    // The frame tag (3 bytes) and the start code 9d 01 2a, then 14-bit width and height.
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null
    return { width: (b[26]! | (b[27]! << 8)) & 0x3fff, height: (b[28]! | (b[29]! << 8)) & 0x3fff, animated: false }
  }
  if (at(b, 12, 'VP8L')) {
    if (b[20] !== 0x2f) return null
    const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, animated: false }
  }
  return null
}

/** What is wrong with `head` (a file's first bytes) as a loop: null when nothing is. A still WebP, LOOP_FRAMES square frames wide. */
export function loopProblem(head: Uint8Array): string | null {
  const w = webpInfo(head)
  if (!w) return 'a loop must be a WebP picture'
  if (w.animated) return 'a loop is a still strip of frames, not an animated WebP'
  if (w.height < LOOP_MIN_PX || w.height > LOOP_MAX_PX) return `a loop's frames must be ${LOOP_MIN_PX} to ${LOOP_MAX_PX} px high`
  if (w.width !== w.height * LOOP_FRAMES) return `a loop must be ${LOOP_FRAMES} square frames side by side (${w.height * LOOP_FRAMES}×${w.height}), not ${w.width}×${w.height}`
  return null
}
