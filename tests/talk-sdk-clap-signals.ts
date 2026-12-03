// Synthetic sounds for the clap tests (packages/talk-sdk/src/browser/clap.ts): claps, talking, a knock on a
// table, a room. Seeded, so every run is the same signal.

export const SR = 48_000

export function rng(seed = 1) {
  let x = seed >>> 0 || 1
  return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296 }
}
const ms = (n: number) => Math.round((n * SR) / 1000)
const amp = (db: number) => 10 ** (db / 20)

/** A recording being put together: sounds are added in at a time. */
export function tape(totalMs: number) {
  const x = new Float32Array(ms(totalMs))
  return {
    x,
    /** White noise this loud (RMS dBFS) all the way through: the room. */
    room(db = -65, seed = 7) { const r = rng(seed), a = amp(db) * Math.sqrt(3); for (let i = 0; i < x.length; i++) x[i]! += (2 * r() - 1) * a; return this },
    add(atMs: number, s: Float32Array) { const o = ms(atMs); for (let i = 0; i < s.length && o + i < x.length; i++) x[o + i]! += s[i]!; return this },
  }
}

/** A clap: a white-noise burst, ~2 ms attack, exponential decay (τ = `tauMs`), peak RMS `db`. */
export function clap(o: { db?: number; tauMs?: number; seed?: number; lowpassHz?: number; reverbDb?: number; rt60Ms?: number } = {}): Float32Array {
  const { db = -12, tauMs = 10, seed = 3, lowpassHz, reverbDb, rt60Ms = 400 } = o
  const len = ms(reverbDb !== undefined ? rt60Ms * 1.2 : 200)
  const r = rng(seed), out = new Float32Array(len), a = amp(db) * Math.sqrt(3)
  // One-pole low-pass: a duller clap (cupped hands, a far wall), less of the top end.
  const k = lowpassHz ? 1 - Math.exp((-2 * Math.PI * lowpassHz) / SR) : 1
  let lp = 0
  const att = ms(2)
  for (let i = 0; i < len; i++) {
    const env = i < att ? i / att : Math.exp(-((i - att) / SR) * 1000 / tauMs)
    lp += k * ((2 * r() - 1) - lp)
    out[i] = lp * env * a * (lowpassHz ? 1.8 : 1)
  }
  if (reverbDb !== undefined) {
    const tau = rt60Ms / 6.91, ra = amp(db + reverbDb) * Math.sqrt(3), rr = rng(seed + 99)
    for (let i = ms(3); i < len; i++) out[i]! += (2 * rr() - 1) * ra * Math.exp(-((i / SR) * 1000) / tau)
  }
  return out
}

/** Several claps `gapMs` apart (onset to onset). */
export function claps(n: number, gapMs: number, o: Parameters<typeof clap>[0] = {}): Float32Array {
  const len = ms(gapMs * (n - 1) + 400)
  const out = new Float32Array(len)
  for (let c = 0; c < n; c++) {
    const s = clap({ ...o, seed: (o.seed ?? 3) + c * 17 })
    const at = ms(gapMs * c)
    for (let i = 0; i < s.length && at + i < len; i++) out[at + i]! += s[i]!
  }
  return out
}

/**
 * Talking: a voiced tone (F0 `f0`, 24 harmonics falling 6 dB an octave, a little vibrato) in
 * syllables of ~120-260 ms with short gaps, louder and softer, and a plosive burst (8-15 ms of
 * noise) in front of every other syllable, the way "p", "t" and "k" open one.
 */
export function speech(totalMs: number, o: { db?: number; f0?: number; seed?: number; plosiveDb?: number } = {}): Float32Array {
  const { db = -20, f0 = 140, seed = 11, plosiveDb = 0 } = o
  const r = rng(seed), out = new Float32Array(ms(totalMs)), a = amp(db) * 1.6
  let t = 0, syl = 0
  while (t < totalMs - 100) {
    const len = 120 + r() * 140, gap = 30 + r() * 70, loud = 0.5 + r() * 0.5
    const s0 = ms(t), n = ms(len)
    if (syl % 2 === 0) {
      // the burst, then 10-25 ms of nothing much (the aspiration), then the vowel
      const bl = ms(8 + r() * 7), ba = amp(db + plosiveDb) * Math.sqrt(3)
      for (let i = 0; i < bl && s0 + i < out.length; i++) out[s0 + i]! += (2 * r() - 1) * ba * Math.exp(-i / ms(4))
    }
    const v0 = s0 + (syl % 2 === 0 ? ms(15 + r() * 10) : 0)
    for (let i = 0; i < n && v0 + i < out.length; i++) {
      const p = i / n
      const env = Math.sin(Math.PI * Math.min(1, p * 1.25)) ** 0.7 * loud
      const tt = (v0 + i) / SR
      const f = f0 * (1 + 0.02 * Math.sin(2 * Math.PI * 5 * tt))
      let v = 0
      for (let h = 1; h <= 24; h++) v += Math.sin(2 * Math.PI * f * h * tt) / h
      out[v0 + i]! += v * env * a
    }
    t += len + gap + (syl % 2 === 0 ? 20 : 0)
    syl++
  }
  return out
}

/** A knock on a table: a low thump (90 + 160 Hz), a 3 ms attack and a slower decay, with the knuckle's short click on top. */
export function knock(o: { db?: number; tauMs?: number; clickDb?: number; seed?: number } = {}): Float32Array {
  const { db = -10, tauMs = 45, clickDb = -14, seed = 5 } = o
  const len = ms(400), out = new Float32Array(len), a = amp(db) * Math.SQRT2, att = ms(3)
  const r = rng(seed), ca = amp(db + clickDb) * Math.sqrt(3)
  for (let i = 0; i < len; i++) {
    const tt = i / SR
    const env = i < att ? i / att : Math.exp(-((i - att) / SR) * 1000 / tauMs)
    out[i] = (0.8 * Math.sin(2 * Math.PI * 90 * tt) + 0.5 * Math.sin(2 * Math.PI * 160 * tt)) * env * a
    if (i < ms(4)) out[i]! += (2 * r() - 1) * ca * (1 - i / ms(4))
  }
  return out
}
