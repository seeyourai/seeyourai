// WHOSE TURN: decides from mic readings when somebody started and stopped talking. Pure and
// clockless: every reading carries its time.
//
//   push(db, t) → 'start'  they are talking
//                 'end'    they stopped: a pause of `pauseMs` after enough speech
//                 'false'  it was a click, a cough or a noise: forget it
//                 'cap'    they have talked for `maxTurnMs`: send what there is
//   and, with `earlyMs`, inside a turn that looks like speech so far:
//                 'pause'  quiet for `earlyMs`: this may be the end
//                 'resume' it was not
//
// SPEECH OR A NOISE. Talking rises and falls several times a second; a fan does not. A turn
// that is long enough to tell and flat throughout is 'false', and a sound flat for STEADY_MS
// is the room. A quick "no" is too short to judge.
//
// Talking OVER an answer (`over`) must be louder than the speaker's own leak into the mic, go on
// for longer, and come in syllables. The leak is measured from the first AUDIBLE moment (a
// player starts late) and followed after that: an answer may open softly.

import { createLevelTracker, FLOOR_MAX_DB, type Level } from './level.ts'

export interface TurnOptions {
  /** A silence this long ends the turn. */
  pauseMs: number
  /** Sound for this long (within a short window) starts a turn. */
  startMs: number
  /** …and this long to start one over an answer. */
  overMs: number
  /** A turn with less sound than this in it was not speech. */
  minSpeechMs: number
  maxTurnMs: number
  /** The answer's own leak is measured for this long, from when it is first audible, before it can be talked over. */
  leakMs: number
  /** How far above that leak talking over it must be (and further at first: SETTLE_DB). */
  overDb: number
  /** Say 'pause' after this much quiet (less than pauseMs). 0 = never. */
  earlyMs: number
}
/**
 * The longest one open-mic turn may run, from its first sound, when nobody pauses for `pauseMs`.
 * A ramble with breaths in it never gets near this; it is only a guard for a sound that never
 * stops. It was 30 s, which cut real talk mid-sentence.
 */
export const MAX_TURN_MS = 300_000
export const TURN_DEFAULTS: TurnOptions = {
  pauseMs: 900, startMs: 100, overMs: 350, minSpeechMs: 250, maxTurnMs: MAX_TURN_MS, leakMs: 600, overDb: 8, earlyMs: 0,
}

/** Flatter than this between its loud and its quiet tenth (smoothed over ~100 ms, less than a syllable): not speech. */
export const FLAT_DB = 2.5
/** A turn with less sound than this is too short to be judged flat. */
export const FLAT_JUDGE_MS = 2000
/** Flat for this long in one go: it is the room. */
export const STEADY_MS = 3000
/** A few words over a steady noise: this far above its middle, for WORD_FRAMES readings. */
const WORD_DB = 5
const WORD_FRAMES = 3
/** Two syllables: a dip this deep with a rise as big after it. */
export const DIP_DB = 5
/** Sound over an answer that is flat for this long becomes part of the leak. */
const OVER_STEADY_MS = 1000
/** The leak is not known well yet: this much more on top of overDb, gone after SETTLE_MS of it. */
export const SETTLE_DB = 8
export const SETTLE_MS = 4000
/** The leak may be found to be louder this fast (dB a second) without being taken for a person. */
const LEAK_RISE = 20
/** While nothing is audible the leak is forgotten this fast (dB a second): slower than any pause in an answer. */
const LEAK_FADE = 3
/** Nothing audible for this long: the answer does not leak (headphones). Believed this loud from then on. */
export const LEAK_WAIT_MS = 2500
export const ASSUMED_LEAK_DB = -40

export type TurnEvent = 'start' | 'end' | 'false' | 'cap' | 'pause' | 'resume'

interface Frame { db: number; t: number; sound: boolean }

/** From the quiet tenth to the loud tenth, the meter's own jitter averaged out. */
function spread(f: readonly Frame[]): number {
  const s: number[] = []
  for (let i = 2; i < f.length; i++) s.push((f[i - 2]!.db + f[i - 1]!.db + f[i]!.db) / 3)
  s.sort((a, b) => a - b)
  const i = Math.floor(s.length * 0.1)
  return s.length ? s[s.length - 1 - i]! - s[i]! : 0
}
const middle = (f: readonly Frame[]): number => f.map(x => x.db).sort((a, b) => a - b)[Math.floor(f.length / 2)]!

/** Down DIP_DB and up again: two syllables, and not a bang dying away. */
function syllables(f: readonly Frame[]): boolean {
  let hi = -Infinity, lo = Infinity, dipped = false
  for (const { db } of f) {
    if (!dipped) { hi = Math.max(hi, db); if (hi - db >= DIP_DB) { dipped = true; lo = db } }
    else { lo = Math.min(lo, db); if (db - lo >= DIP_DB) return true }
  }
  return false
}

export function createTurnDetector(options: Partial<TurnOptions> = {}) {
  const o = { ...TURN_DEFAULTS, ...options }
  const tracker = createLevelTracker()
  let last: Level = { level: 0, heard: false, db: -90, floorDb: -60 }
  let lastT: number | null = null
  let talking = false
  let startedAt = 0
  let quietSince: number | null = null
  let paused = false
  /** Sound in this turn, ms (or in what may become one). */
  let voiced = 0
  /** Less than this is not a turn (more for one that talked over an answer). */
  let least = o.minSpeechMs
  /** Leaky count of recent sound, in ms: a syllable gap does not restart it. */
  let build = 0
  /** The readings of this turn, or of the sound that may become one. */
  let frames: Frame[] = []
  /** The last STEADY_MS of readings, whatever they are part of. */
  let recent: Frame[] = []
  let over = false
  let overAt = 0
  let leakFrom: number | null = null
  let leakDb = -90
  /** The pause that ends the turn under way (endAfter()), or null: `pauseMs`. */
  let endMs: number | null = null
  /** When the last turn that ended by a pause ('end') went quiet; null after any other end, and once a turn starts. */
  let endedQuiet: number | null = null

  const clear = () => { talking = false; quietSince = null; paused = false; voiced = 0; build = 0; frames = []; endMs = null }

  /** Is this loud enough, next to the answer's own leak, to be somebody else? null = not judged yet. */
  const overLeak = (t: number, dt: number): boolean | null => {
    if (leakFrom === null) {
      if (t - overAt >= LEAK_WAIT_MS) { leakFrom = -Infinity; leakDb = ASSUMED_LEAK_DB }
      else if (!last.heard) return null
      else leakFrom = t
    }
    if (t - leakFrom < o.leakMs) { leakDb = Math.max(leakDb, last.db); return null }
    if (!last.heard) {
      if (leakDb > ASSUMED_LEAK_DB) leakDb = Math.max(ASSUMED_LEAK_DB, leakDb - LEAK_FADE * dt / 1000)
      return false
    }
    const unsettled = SETTLE_DB * Math.max(0, 1 - (t - leakFrom) / SETTLE_MS)
    if (last.db > leakDb + o.overDb + unsettled) return true
    // The answer got louder. Not while somebody may be talking: their quiet moments are not its leak.
    if (build === 0 && last.db > leakDb) leakDb = Math.min(last.db, leakDb + LEAK_RISE * dt / 1000)
    return false
  }

  /** Flat for STEADY_MS: that is the room, however loud. */
  const steady = (f: Frame) => {
    recent.push(f)
    while (f.t - recent[0]!.t > STEADY_MS) recent.shift()
    // Enough readings to mean it (a throttled page has one a second), and only when the floor needs lifting.
    if (f.db > FLOOR_MAX_DB && recent.length >= 30 && f.t - recent[0]!.t >= STEADY_MS * 0.9 && spread(recent) < FLAT_DB) tracker.adopt()
  }

  const speechLike = (): boolean => {
    if (voiced < FLAT_JUDGE_MS) return true
    let end = frames.length
    while (end > 0 && !frames[end - 1]!.sound) end--
    const body = frames.slice(0, end)
    if (spread(body) >= FLAT_DB) return true
    const word = middle(body) + WORD_DB
    let run = 0
    for (const f of body) { run = f.db >= word ? run + 1 : 0; if (run >= WORD_FRAMES) return true }
    return false
  }
  /** The turn is over: was it one? */
  const close = (as: 'end' | 'cap'): TurnEvent => {
    const ok = voiced >= least && speechLike()
    const quiet = as === 'end' ? quietSince : null
    clear()
    endedQuiet = ok ? quiet : null
    return ok ? as : 'false'
  }

  return {
    get level(): Level { return last },
    get talking() { return talking },
    /** When the turn under way began (its first sound), or null. */
    get startedAt(): number | null { return talking ? startedAt : null },
    /**
     * When the speech of the turn that just ended by a pause ('end') went quiet (the first quiet
     * reading of that pause), for call-speed.ts. Null after a cap or a noise, and once a turn starts.
     */
    get endedQuietAt(): number | null { return endedQuiet },
    /** The answer is (not) playing now, as of time `t`. Forgets a turn in progress. */
    setOver(on: boolean, t: number) { over = on; overAt = t; leakFrom = null; leakDb = -90; lastT = null; clear() },
    /** Forget this turn; keep what was learned about the room. */
    clear,
    /**
     * The pause that ends the turn under way, from now on (endpoint.ts: chosen from its words so
     * far); null = `pauseMs` again. Forgotten when they talk on ('resume') and when the turn ends.
     */
    endAfter(ms: number | null) { if (talking) endMs = ms },
    reset() { tracker.reset(); clear(); recent = []; over = false; lastT = null; endedQuiet = null },

    push(db: number, t: number): TurnEvent | null {
      const dt = lastT === null ? 0 : Math.max(0, Math.min(200, t - lastT))
      lastT = t
      last = tracker.push(db)
      steady({ db: last.db, t, sound: last.heard })
      if (!talking) {
        let sound = last.heard
        if (over) {
          const loud = overLeak(t, dt)
          if (loud === null) return null
          sound = loud
        }
        build = sound ? build + dt : Math.max(0, build - (over ? dt / 2 : dt))
        if (!sound && build === 0) { frames = []; voiced = 0; return null }
        if (sound) voiced += dt
        frames.push({ db: last.db, t, sound })
        if (over) {
          if (build < o.overMs) return null
          if (!syllables(frames) && !(build >= 2 * o.overMs && spread(frames) >= FLAT_DB)) {
            if (build >= OVER_STEADY_MS) { leakDb = Math.max(leakDb, middle(frames)); clear() }
            return null
          }
        } else if (build < o.startMs) return null
        talking = true
        endedQuiet = null
        startedAt = t - build
        least = over ? Math.max(o.minSpeechMs, o.overMs + 100) : o.minSpeechMs
        quietSince = null
        build = 0
        return 'start'
      }
      const sound = last.heard
      frames.push({ db: last.db, t, sound })
      if (sound) { voiced += dt; quietSince = null } else quietSince ??= t
      if (t - startedAt >= o.maxTurnMs) return close('cap')
      if (quietSince === null) {
        endMs = null // (what the words so far said is old news)
        if (!paused) return null
        paused = false
        return 'resume'
      }
      if (t - quietSince >= (endMs ?? o.pauseMs)) return close('end')
      if (paused || o.earlyMs <= 0 || t - quietSince < o.earlyMs || voiced < least || !speechLike()) return null
      paused = true
      return 'pause'
    },
  }
}
export type TurnDetector = ReturnType<typeof createTurnDetector>
