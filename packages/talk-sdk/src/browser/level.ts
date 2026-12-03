// MIC LEVEL. The analyser is injected (./dom-mic.ts has the real one). Everything is in dBFS
// (0 = full scale) except `level`, 0..1, for drawing. `heard`: the sound is ABOVE the room.

/** How often a meter reports. */
export const LEVEL_EVERY_MS = 33
/** The quietest value reported (digital silence has no dB). */
export const FLOOR_MIN_DB = -90
/** The room is never believed louder than this: someone who starts talking at once is not the
 *  room. adopt() lifts it for a judged noise (turns.ts). */
export const FLOOR_MAX_DB = -38
/** How far above the room counts as hearing something, and as no longer hearing it. */
export const ON_OVER_DB = 10
export const OFF_OVER_DB = 6
/** Nothing quieter than this is ever "heard", however silent the room. */
export const ON_MIN_DB = -52
/** What the room sounded like lately: the quiet tenth of this many ms. */
export const FLOOR_WINDOW_MS = 3000
/** Drawing range: this far above the floor is a full bar. */
export const LEVEL_SPAN_DB = 32

/** RMS of float samples (-1..1) as dBFS. */
export function rmsDb(samples: ArrayLike<number>): number {
  const n = samples.length
  if (!n) return FLOOR_MIN_DB
  let sum = 0
  for (let i = 0; i < n; i++) sum += samples[i]! * samples[i]!
  const rms = Math.sqrt(sum / n)
  return rms > 0 ? Math.max(FLOOR_MIN_DB, Math.min(0, 20 * Math.log10(rms))) : FLOOR_MIN_DB
}

/**
 * The samples new since the last reading (clap.ts listens to them; may be reused after the call).
 * `missed`: how many came before them that this reading could not hold (a late timer).
 */
export interface MeterFrame { samples: Float32Array; sampleRate: number; missed?: number }

export interface Level {
  /** 0..1, smoothed for drawing. 0 at the room's own noise. */
  level: number
  /** Louder than the room: somebody (or something) is making a sound. */
  heard: boolean
  /** The raw reading and the room, in dBFS. */
  db: number
  floorDb: number
}

/** Follows the room and turns readings into levels. One per open microphone. */
export function createLevelTracker() {
  // Seeded quiet, so talking the instant the mic opens is heard as talking.
  const seeds = Math.ceil(FLOOR_WINDOW_MS / LEVEL_EVERY_MS)
  let window: number[] = []
  let drawn = 0
  let heard = false
  let floorCap = FLOOR_MAX_DB
  const quietTenth = () => [...window].sort((a, b) => a - b)[Math.floor(window.length * 0.1)]!
  const reset = () => { window = new Array<number>(seeds).fill(-60); drawn = 0; heard = false; floorCap = FLOOR_MAX_DB }
  reset()
  return {
    reset,
    /** What is heard now IS the room, however loud. Forgotten as soon as it stops. */
    adopt() { floorCap = Math.max(FLOOR_MAX_DB, quietTenth() + 2) },
    push(db: number): Level {
      const v = Number.isFinite(db) ? Math.max(FLOOR_MIN_DB, Math.min(0, db)) : FLOOR_MIN_DB
      window.push(v)
      if (window.length > seeds) window.shift()
      const quiet = quietTenth()
      if (quiet < FLOOR_MAX_DB) floorCap = FLOOR_MAX_DB
      const floorDb = Math.min(floorCap, quiet)
      heard = heard
        ? v > Math.max(floorDb + OFF_OVER_DB, ON_MIN_DB - (ON_OVER_DB - OFF_OVER_DB))
        : v > Math.max(floorDb + ON_OVER_DB, ON_MIN_DB)
      const base = Math.max(floorDb + 3, ON_MIN_DB - 6)
      const to = Math.max(0, Math.min(1, (v - base) / LEVEL_SPAN_DB))
      // Up at once, down gently: a meter that flickers reads as broken.
      drawn = to > drawn ? to : drawn + (to - drawn) * 0.25
      if (drawn < 0.005) drawn = 0
      return { level: drawn, heard, db: v, floorDb }
    },
  }
}
export type LevelTracker = ReturnType<typeof createLevelTracker>
