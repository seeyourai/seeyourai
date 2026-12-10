// The idle loop's movement (own-loop.ts draws it): where the spine, chest and head are, and how shut
// the eyes are, at `t`, a point in the loop from 0 to 1. Every movement is a whole number of sine
// waves over the loop, so the last frame leads back into the first without a jump; the eyes blink
// once, in the middle, never across the seam. Small angles, in radians: a figure at rest, breathing.
// No DOM, so a test reads it.

import { LOOP_FRAMES } from '../../lib/bot/avatar-loop.ts'

export interface LoopPose {
  spineX: number; spineZ: number
  chestX: number
  headX: number; headY: number; headZ: number
  /** 0 open .. 1 shut. */
  blink: number
}

/** The frames (of LOOP_FRAMES) in which the eyes close, and how far: one quick blink, a little after the middle. */
const SHUT = Math.round(LOOP_FRAMES * 0.58)
const BLINK: Record<number, number> = { [SHUT - 1]: 0.55, [SHUT]: 1, [SHUT + 1]: 0.35 }

export function loopPose(t: number): LoopPose {
  const a = 2 * Math.PI * (((t % 1) + 1) % 1)
  // In on the way up, out on the way down; the sway is a quarter turn behind, so the two do not move as one.
  const breathe = Math.sin(a) * 0.04
  const sway = Math.sin(a - Math.PI / 2) * 0.05
  // The frame this point falls in; the blink holds for the whole frame.
  const frame = Math.round((((t % 1) + 1) % 1) * LOOP_FRAMES) % LOOP_FRAMES
  return {
    spineX: breathe * 0.5,
    spineZ: sway * 0.35,
    chestX: breathe * 0.7,
    headX: -breathe * 0.35,
    headY: Math.sin(a - 0.8) * 0.045,
    headZ: sway * 0.55,
    blink: BLINK[frame] ?? 0,
  }
}
