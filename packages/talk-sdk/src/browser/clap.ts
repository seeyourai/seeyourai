// CLAP CLAP: two claps toggle live talk off and on again (live.ts), heard from the same mic
// samples the level meter reads. Pure and clockless: every chunk of samples carries its time.
//
//   push(samples, sampleRate, t) → { kind: 'clap', n }   a clap; n = how many in this row
//                                  { kind: 'double' }     two claps, then quiet: toggle
//                                  { kind: 'single' }     (claps: 1) one clap, then quiet: toggle
//
// A CLAP is impulsive and broadband: from quiet to its peak within ~10 ms, far above the room,
// mostly high frequencies, and ~20 dB down again 60-80 ms later. Speech rises slower and goes
// on (a plosive is followed by its vowel), a knock is low and rings on.
//
// TWO, NOT A ROW. Onsets 120-700 ms apart, quiet between them, and then quiet for longer than
// the gap (and at least quietMs): one more clap in time with the two makes it a row (applause,
// a game), and a row toggles nothing until it has been quiet for ROW_QUIET_MS. So does a slow
// row: a clap that comes too late for the one before it (more than maxGapMs) but less than
// ROW_QUIET_MS after it, so that claps ~0.7-1 s apart cannot keep a clap pending for ever.
//
// ONE (claps: 1). One clap, then no clap for maxGapMs (and at least quietMs) and quiet from
// TAIL_SKIP_MS after it. A second clap inside that window makes it a row: a double clap toggles
// nothing, nor does applause, until ROW_QUIET_MS without a clap. Two claps further apart than
// maxGapMs are two toggles.
//
// A false pause is worse than a missed clap (clapping again is cheap), so every test must pass.
//
// WHAT WAS NOT HEARD IS NOT QUIET. A late timer (a busy page, a hidden tab) hands over only the
// newest samples: the ones before them are missing, not silent. After a gap no clap can begin
// until RISE_LOOK_MS have been heard again, a clap under way is dropped, a gesture under way is
// a row (no toggle), and every stretch a test looks at must have been heard to count.

export interface ClapOptions {
  /** How many claps toggle: 2 (the default), or 1. With 1, a second clap within maxGapMs makes a row. */
  claps: 1 | 2
  /** Onset to onset of the two claps. With claps: 1, maxGapMs is how long one clap waits alone. */
  minGapMs: number
  maxGapMs: number
  /** Quiet after the second clap before it counts (and at least 1.3 × the gap). */
  quietMs: number
  /** The peak, in a frame's RMS, this far above the room… */
  overFloorDb: number
  /** …and at least this loud (dBFS). */
  minDb: number
  /** This far above the loudest frame of the RISE_LOOK_MS before it: from quiet, at once. */
  riseDb: number
  /** This far below the peak, on average, 60-80 ms after it. */
  decayDb: number
  /** The peak frame's RMS frequency (from the energy of its slope) at least this high: not a voice, not a thump. */
  minHz: number
}
export const CLAP_DEFAULTS: ClapOptions = {
  claps: 2, minGapMs: 120, maxGapMs: 700, quietMs: 250, overFloorDb: 24, minDb: -42, riseDb: 15, decayDb: 18, minHz: 1500,
}

/** Analysis frame. */
export const FRAME_MS = 5
/** The rise is judged against this much before the onset… */
export const RISE_LOOK_MS = 100
/** …the peak is the loudest frame this soon after it… */
export const PEAK_WITHIN_MS = 15
/** …and the decay is measured over this window after the peak. */
export const DECAY_FROM_MS = 60
export const DECAY_TO_MS = 80
/** A candidate's onset moves to a later, sharper rise: over the loudest of this much just before it. */
export const RESET_LOOK_MS = 10
/** Between and after the claps it must be quiet: no louder than the room plus QUIET_OVER_DB, or
 *  the claps' peak less TAIL_UNDER_DB (a room's echo), from TAIL_SKIP_MS after a clap. */
export const QUIET_OVER_DB = 12
export const TAIL_UNDER_DB = 35
export const TAIL_SKIP_MS = 150
/** After a row of claps, this long with none before two can count again. */
export const ROW_QUIET_MS = 1000
/** Two onsets closer than this are one clap (its echo, a flam). */
const REFRACTORY_MS = 60
/** The room: followed down fast, up slowly (a voice is not the room), never below FLOOR_MIN_DB. */
const FLOOR_DOWN = 0.3
const FLOOR_UP_TAU_MS = 2000
const FLOOR_START_DB = -60
const FLOOR_MIN_DB = -80
/** Frames kept: at least this, and as long as the quiet a gesture is judged on (a slow double). */
const KEEP_MS = 1500
/** Samples this much later than the last ones, with none said to be missing, are a gap all the same. */
const GAP_SLACK_MS = 20
/** Samples timed by their count straying this far from the caller's clock: start again from it. */
const CLOCK_DRIFT_MS = 250
/** A stretch counts as heard with at most this many of its frames missing. */
const HOLES_OK = 1

export interface FrameMeasure { db: number; hz: number }

/**
 * A frame's loudness (RMS, dBFS) and its RMS frequency: sr/π · asin(√(Σ(Δx)² / Σx²) / 2), exact for
 * a sine, sr/4 for white noise. `prev` is the sample before x[from].
 */
export function measureFrame(x: ArrayLike<number>, from: number, to: number, prev: number, sampleRate: number): FrameMeasure {
  let e = 0, d = 0, p = prev
  for (let i = from; i < to; i++) { const v = x[i]!; e += v * v; d += (v - p) * (v - p); p = v }
  const n = to - from
  if (n <= 0 || e <= 0) return { db: -120, hz: 0 }
  const db = 10 * Math.log10(e / n)
  const hz = (sampleRate / Math.PI) * Math.asin(Math.min(1, Math.sqrt(d / e) / 2))
  return { db, hz }
}

/** How each test went for one sharp onset: ≥ 0 passed, by that much (dB, or Hz for `hz`). */
export interface ClapJudgement {
  t: number
  clap: boolean
  margins: { overFloor: number; loud: number; rise: number; decay: number; hz: number }
  peakDb: number
  floorDb: number
}
export type ClapSignal =
  | { kind: 'clap'; n: number; t: number }
  | { kind: 'double'; t: number; gapMs: number }
  | { kind: 'single'; t: number }

interface Fr { t: number; db: number; hz: number }
/** `t` is the onset, `from` where its leading edge began (the same, unless it rose twice). */
interface Cand { t: number; from: number; floor: number; pre: number; peak: Fr }
interface Clap { t: number; from: number; db: number }

const meanDb = (f: readonly Fr[]): number => {
  if (!f.length) return -120
  let s = 0
  for (const x of f) s += 10 ** (x.db / 10)
  return 10 * Math.log10(s / f.length)
}

/**
 * The longest a gesture can stay `pending`, from the onset of the clap that began it (or of a
 * candidate open at the time): its first clap judged, the second up to maxGapMs later, then the
 * quiet after it. Defaults: ~1.7 s for two claps, ~0.8 s for one. Whatever waits on `pending`
 * (live talk holding a turn) can know how long a configured gesture may take.
 */
export function pendingMaxMs(options: Partial<ClapOptions> = {}, claps: 1 | 2 = options.claps ?? CLAP_DEFAULTS.claps): number {
  const { maxGapMs, quietMs } = { ...CLAP_DEFAULTS, ...options }
  const judged = PEAK_WITHIN_MS + FRAME_MS + DECAY_TO_MS
  return judged + FRAME_MS + (claps === 1 ? Math.max(quietMs, maxGapMs) : maxGapMs + Math.max(quietMs, 1.3 * maxGapMs))
}

export function createClapDetector(options: Partial<ClapOptions> = {}, onJudge?: (j: ClapJudgement) => void) {
  const o = { ...CLAP_DEFAULTS, ...options }
  /** The quiet after a slow double is judged on its frames: keep them (else it never counts). */
  const keepMs = Math.max(KEEP_MS, Math.max(o.quietMs, 1.3 * o.maxGapMs, o.maxGapMs) + 4 * FRAME_MS)
  /** Gestures under way (a clap heard, its row not decided) that samples going missing cut short. */
  let cutRows = 0
  /** One clap toggles (else two). setClaps() changes it; reset() puts back `options.claps`. */
  let single = o.claps === 1
  /** (Two claps.) The last clap of a row that came to nothing: one more soon after is a slow row. */
  let lonely = -Infinity
  let floor = FLOOR_START_DB
  let hist: Fr[] = []
  let carry: number[] = []
  let prevSample = 0
  let cand: Cand | null = null
  let lastOnset = -Infinity
  /** The claps in this row. */
  let row: Clap[] = []
  /** Three or more, or two too quick: nothing toggles until it has been quiet for ROW_QUIET_MS. */
  let crowd = false
  let holdFloorUntil = -Infinity
  /** When the newest sample so far was (ms), to see a gap. */
  let heardTo: number | null = null

  const clear = () => { cand = null; row = []; crowd = false; lastOnset = -Infinity; lonely = -Infinity }
  const reset = () => { clear(); single = o.claps === 1; floor = FLOOR_START_DB; hist = []; carry = []; prevSample = 0; holdFloorUntil = -Infinity; heardTo = null }
  /** Samples went missing: forget what came before them (the room excepted). */
  const gap = () => {
    cand = null
    if (row.length && !crowd) cutRows++
    if (row.length) crowd = true // a gesture with a hole in it is not one
    hist = []
    carry = []
    prevSample = 0
  }
  const span = (from: number, to: number) => hist.filter(f => f.t >= from && f.t < to)
  /** Every frame of the stretch was heard (but HOLES_OK): one with holes says nothing. */
  const heard = (s: readonly Fr[], from: number, to: number) => s.length >= Math.floor((to - from) / FRAME_MS) - HOLES_OK
  const quiet = (from: number, to: number) => {
    if (to <= from) return true
    const s = span(from, to)
    if (!heard(s, from, to)) return false
    const loudest = Math.max(...row.map(c => c.db))
    return meanDb(s) <= Math.max(floor + QUIET_OVER_DB, loudest - TAIL_UNDER_DB)
  }

  const judge = (c: Cand): boolean => {
    const peak = c.peak
    const after = span(peak.t + DECAY_FROM_MS, peak.t + DECAY_TO_MS)
    const tail = heard(after, peak.t + DECAY_FROM_MS, peak.t + DECAY_TO_MS) ? meanDb(after) : Infinity
    const margins = {
      overFloor: peak.db - c.floor - o.overFloorDb,
      loud: peak.db - o.minDb,
      rise: peak.db - c.pre - o.riseDb,
      decay: peak.db - tail - o.decayDb,
      hz: peak.hz - o.minHz,
    }
    const clap = Object.values(margins).every(m => m >= 0)
    onJudge?.({ t: c.t, clap, margins, peakDb: peak.db, floorDb: c.floor })
    return clap
  }

  /** A clap: what it makes of the row. */
  const clapped = (c: Clap): ClapSignal => {
    const last = row[row.length - 1]
    const since = last ? c.t - last.t : Infinity
    // (Two claps: soon after a clap that came to nothing, this is a slow row, not a first.)
    if (!last) { row = [c]; crowd = !single && c.t - lonely <= ROW_QUIET_MS }
    else if (crowd ? since > ROW_QUIET_MS : single && since > o.maxGapMs) { row = [c]; crowd = false }
    // One clap: a second in time is a row. Two: one too late for the first while it still waits
    // (maxGapMs to the end of its row) is a slow row, so claps ~0.7-1 s apart never keep a clap pending.
    else if (crowd || single || since > o.maxGapMs) { row.push(c); crowd = true }
    else if (since < o.minGapMs) { row.push(c); crowd = true }
    else {
      row.push(c)
      if (row.length > 2) crowd = true
      // Talking (or anything) between the two: not a gesture. This one may begin the next.
      else if (!quiet(row[0]!.t + TAIL_SKIP_MS, c.from - FRAME_MS)) row = [c]
    }
    return { kind: 'clap', n: row.length, t: c.t }
  }

  const frame = (f: Fr): ClapSignal | null => {
    let out: ClapSignal | null = null
    const look = span(f.t - RISE_LOOK_MS, f.t)
    hist.push(f)
    while (f.t - hist[0]!.t > keepMs) hist.shift()

    // A sharp rise (from RISE_LOOK_MS that were all heard) opens a candidate; its peak is the
    // loudest frame within PEAK_WITHIN_MS.
    if (cand) {
      // A sharp, broadband rise on top of the one that opened it, before that is judged: the first
      // was only its leading edge (a phone's noise suppression lets a clap's first ms through
      // muffled), and the onset is here. Sharp: over the loudest of the RESET_LOOK_MS just before it
      // too, not only over the edge (a vowel swelling after a plosive's burst gets there in 70 ms).
      // Broadband: not a vowel. The rise is still judged against the quiet before the edge.
      let before = cand.peak.db
      for (const h of look) if (h.t >= f.t - RESET_LOOK_MS) before = Math.max(before, h.db)
      if (f.db - before >= o.riseDb - 6 && f.hz >= o.minHz) { cand.t = f.t; cand.peak = f; lastOnset = f.t; holdFloorUntil = f.t + TAIL_SKIP_MS }
      // (Half a frame over: at 44.1 kHz a frame is 221 samples, 5.011 ms, and the 4th is at 15.03.)
      else if (f.t - cand.t <= PEAK_WITHIN_MS + FRAME_MS / 2 && f.db > cand.peak.db) cand.peak = f
    }
    else if (f.t - lastOnset >= REFRACTORY_MS && heard(look, f.t - RISE_LOOK_MS, f.t)) {
      let pre = -120
      for (const h of look) pre = Math.max(pre, h.db)
      if (f.db - pre >= o.riseDb - 6 && f.db - floor >= 12) {
        cand = { t: f.t, from: f.t, floor, pre, peak: f }
        lastOnset = f.t
        holdFloorUntil = f.t + TAIL_SKIP_MS
      }
    }
    if (cand && f.t >= cand.peak.t + DECAY_TO_MS) {
      const c = cand
      cand = null
      if (judge(c)) out = clapped({ t: c.t, from: c.from, db: c.peak.db })
    }

    const last = row[row.length - 1]
    if (!out && last && !cand) {
      if (crowd) { if (f.t - last.t > ROW_QUIET_MS) { row = []; crowd = false } }
      else if (single) {
        // One, then neither a clap nor noise for as long as a second would take: that is the gesture.
        if (f.t >= last.t + Math.max(o.quietMs, o.maxGapMs)) {
          const ok = quiet(last.t + TAIL_SKIP_MS, f.t + 1)
          row = []
          if (ok) out = { kind: 'single', t: f.t }
        }
      } else if (row.length === 2) {
        // Two, then quiet for longer than they were apart: that is the gesture.
        const gap = last.t - row[0]!.t
        if (f.t >= last.t + Math.max(o.quietMs, 1.3 * gap)) {
          const ok = quiet(last.t + TAIL_SKIP_MS, f.t + 1)
          row = []
          if (ok) out = { kind: 'double', t: f.t, gapMs: gap }
          else lonely = last.t
        }
      } else if (f.t - last.t > o.maxGapMs + PEAK_WITHIN_MS + DECAY_TO_MS) { row = []; lonely = last.t }
    }

    // The room. Not learned from a sharp sound and its tail.
    if (f.db < floor) floor = Math.max(FLOOR_MIN_DB, floor + (f.db - floor) * FLOOR_DOWN)
    else if (f.t >= holdFloorUntil) floor += (f.db - floor) * Math.min(1, FRAME_MS / FLOOR_UP_TAU_MS)
    return out
  }

  return {
    clear,
    reset,
    /** Nothing was heard for a while (no samples, a hidden page): as a gap in them. */
    gap,
    get floorDb() { return floor },
    /** How many claps toggle now. */
    get claps(): 1 | 2 { return single ? 1 : 2 },
    /** From now on `n` claps toggle (live talk: one to pause, two to resume). Forgets claps under way, not the room. */
    setClaps(n: 1 | 2) { clear(); single = n === 1 },
    /**
     * A clap may be under way: whatever would act on a pause should wait. Never for long: a
     * lone clap ~0.8 s, two claps ~1.7 s; claps closer than ROW_QUIET_MS after one that came to
     * nothing are a row, which is not pending.
     */
    get pending(): boolean { return cand !== null || (!crowd && row.length > 0) },
    /**
     * Counts gestures cut short by unheard time: a clap was heard, and samples went missing before
     * its row was decided. It toggles nothing; what waited on it cannot know if it was meant.
     */
    get cut(): number { return cutRows },
    /**
     * `samples` were the newest at time `t` (ms). A short remainder is carried to the next chunk.
     *
     * With `missed` (how many samples just before these were never handed over: a late
     * reading) the samples are timed by their own count, not by `t`: in a browser the timer and
     * the audio clock disagree by ±15 ms from one reading to the next, and timing frames by the
     * timer makes holes and overlaps that are not in the sound. Only `missed` is a gap then (and
     * `t` straying more than CLOCK_DRIFT_MS from the samples' own time: a context that slept).
     * Without it, samples later than the last ones by more than GAP_SLACK_MS are a gap.
     */
    push(samples: ArrayLike<number>, sampleRate: number, t: number, missed?: number): ClapSignal | null {
      const ms = (samples.length / sampleRate) * 1000
      let end: number
      if (missed === undefined) {
        if (heardTo !== null && t - ms - heardTo > GAP_SLACK_MS) gap()
        end = t
      } else {
        end = (heardTo ?? t - ms) + ((missed + samples.length) / sampleRate) * 1000
        if (heardTo === null || Math.abs(end - t) > CLOCK_DRIFT_MS) { if (heardTo !== null) gap(); end = t }
        else if (missed > 0) gap()
      }
      heardTo = end
      t = end
      const len = Math.max(1, Math.round(sampleRate * FRAME_MS / 1000))
      const x: ArrayLike<number> = carry.length ? [...carry, ...Array.from(samples)] : samples
      const n = x.length
      let out: ClapSignal | null = null
      let i = 0
      for (; i + len <= n; i += len) {
        const m = measureFrame(x, i, i + len, i ? x[i - 1]! : prevSample, sampleRate)
        const s = frame({ t: t - ((n - i - len) / sampleRate) * 1000, db: m.db, hz: m.hz })
        if (s && (!out || s.kind !== 'clap')) out = s
      }
      if (i > 0) prevSample = x[i - 1]!
      carry = []
      for (let k = i; k < n; k++) carry.push(x[k]!)
      return out
    },
  }
}
export type ClapDetector = ReturnType<typeof createClapDetector>
