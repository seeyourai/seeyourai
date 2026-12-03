// Clap clap (packages/talk-sdk/src/browser/clap.ts): two claps toggle live talk; nothing else does. Synthetic
// sounds (./talk-sdk-clap-signals.ts) fed in the meter's own chunks (~33 ms at 48 kHz).
//
// Each case also prints its MARGINS: for every sharp onset the detector judged, how far it
// passed (+) or missed (−) each test, in dB (Hz for `hz`). A clap must pass all five; anything
// else must miss at least one, and the closest miss is the case's margin of safety.

import { afterAll, describe, expect, test } from 'bun:test'
import { createClapDetector, type ClapJudgement, type ClapOptions, type ClapSignal } from '../packages/talk-sdk/src/browser/clap.ts'
import { LEVEL_EVERY_MS } from '../packages/talk-sdk/src/browser/level.ts'
import { clap, claps, knock, speech, SR, tape } from './talk-sdk-clap-signals.ts'

const CHUNK = Math.round((LEVEL_EVERY_MS * SR) / 1000)

/** Feed a recording through a detector, chunk by chunk. */
export function listen(x: Float32Array, options: Partial<ClapOptions> = {}) {
  const judged: ClapJudgement[] = []
  const d = createClapDetector(options, j => judged.push(j))
  const out: ClapSignal[] = []
  for (let i = 0; i + CHUNK <= x.length; i += CHUNK) {
    const s = d.push(x.subarray(i, i + CHUNK), SR, ((i + CHUNK) / SR) * 1000)
    if (s) out.push(s)
  }
  return {
    judged, signals: out,
    doubles: out.filter(s => s.kind === 'double').length,
    singles: out.filter(s => s.kind === 'single').length,
    claps: out.filter(s => s.kind === 'clap').length,
  }
}

/** Newest samples a reading can carry: domMeter's analyser holds 4096. */
const HOLD = 4096
/**
 * Feed it as domMeter does when its timer fires only every `everyMs`: each reading carries the
 * newest min(HOLD, everyMs of) samples, and says how many before them it never saw (`missed`).
 */
export function listenEvery(x: Float32Array, everyMs: number, options: Partial<ClapOptions> = {}) {
  const judged: ClapJudgement[] = []
  const d = createClapDetector(options, j => judged.push(j))
  const out: ClapSignal[] = []
  let prev = 0
  for (let k = 1; ; k++) {
    const end = Math.round((k * everyMs * SR) / 1000)
    if (end > x.length) break
    const fresh = Math.min(HOLD, end - prev)
    const s = d.push(x.subarray(end - fresh, end), SR, (end / SR) * 1000, end - prev - fresh)
    prev = end
    if (s) out.push(s)
  }
  return {
    judged, signals: out,
    onsets: judged.filter(j => j.clap).length,
    toggles: out.filter(s => s.kind !== 'clap').length,
  }
}

/**
 * One line a case: for its claps, the weakest pass (the test that came closest to failing); for
 * every other sharp onset, the closest it came to being a clap (its worst test, the one that
 * stopped it). dB, except `hz`.
 */
const report: string[] = []
function margins(name: string, r: ReturnType<typeof listen>) {
  const f = (n: number) => (n >= 0 ? '+' : '') + n.toFixed(1)
  const worst = (j: ClapJudgement) => (Object.entries(j.margins) as [string, number][])
    .map(([k, v]): [string, number] => [k, k === 'hz' ? v / 100 : v]) // 100 Hz ≈ 1 dB, only to pick one
    .reduce((a, b) => (b[1] < a[1] ? b : a))
  const show = ([k, v]: [string, number]) => `${k} ${f(k === 'hz' ? v * 100 : v)}`
  const yes = r.judged.filter(j => j.clap).map(worst)
  const no = r.judged.filter(j => !j.clap).map(worst)
  const weakest = yes.length ? yes.reduce((a, b) => (b[1] < a[1] ? b : a)) : null
  const closest = no.length ? no.reduce((a, b) => (b[1] > a[1] ? b : a)) : null
  report.push(`${name}: ${r.doubles + r.singles} toggle, ${yes.length} clap(s)${weakest ? ` (weakest pass ${show(weakest)})` : ''}` +
    `, ${no.length} other onset(s)${closest ? ` (closest miss ${show(closest)})` : ''}`)
}
afterAll(() => { console.log('\nCLAP MARGINS (dB; hz in Hz)\n  ' + report.join('\n  ')) })

const room = (ms: number, db = -65) => tape(ms).room(db)
/** A 48 kHz recording resampled (linear) to 44.1 kHz, the rate Chrome ran at. */
const to441 = (x: Float32Array) => { const n = Math.floor((x.length * 44100) / SR), y = new Float32Array(n); for (let i = 0; i < n; i++) { const p = (i * SR) / 44100, k = Math.floor(p), f = p - k; y[i] = (x[k] ?? 0) * (1 - f) + (x[k + 1] ?? 0) * f } return y }

describe('clap clap: toggles', () => {
  test('a double clap in a quiet room', () => {
    const r = listen(room(2500).add(500, claps(2, 300)).x)
    margins('double clap 300 ms, room -65', r)
    expect(r.doubles).toBe(1)
  })
  for (const gap of [150, 450, 650]) {
    test(`claps ${gap} ms apart`, () => {
      const r = listen(room(3000).add(500, claps(2, gap)).x)
      margins(`double clap ${gap} ms`, r)
      expect(r.doubles).toBe(1)
    })
  }
  test('claps set slower (maxGapMs, quietMs) are still decided: the quiet after them is kept long enough', () => {
    // (With 1.5 s of frames kept, a double more than ~1.25 s apart, or quietMs over ~1.65 s, never counted.)
    const missed: string[] = []
    for (const [maxGapMs, quietMs, gap] of [[2000, 250, 1500], [2000, 250, 1900], [3000, 250, 2500], [700, 3000, 300]] as const) {
      const r = listen(room(gap + 600 + Math.max(quietMs, 1.3 * gap) + 1500).add(500, claps(2, gap)).x, { maxGapMs, quietMs })
      if (r.doubles !== 1) missed.push(`maxGapMs ${maxGapMs} quietMs ${quietMs} gap ${gap}`)
    }
    expect(missed).toEqual([])
  })
  test('softer claps, a duller clap, a louder room', () => {
    const soft = listen(room(2500).add(500, claps(2, 300, { db: -26 })).x)
    margins('double clap at -26 dBFS', soft)
    expect(soft.doubles).toBe(1)
    const dull = listen(room(2500).add(500, claps(2, 300, { lowpassHz: 2500 })).x)
    margins('double clap low-passed at 2.5 kHz', dull)
    expect(dull.doubles).toBe(1)
    const noisy = listen(room(2500, -50).add(500, claps(2, 300)).x)
    margins('double clap, room -50', noisy)
    expect(noisy.doubles).toBe(1)
  })
  test('claps in a room that echoes (a -22 dB tail, RT60 400 ms)', () => {
    const r = listen(room(3000).add(500, claps(2, 300, { reverbDb: -22 })).x)
    margins('double clap with room echo', r)
    expect(r.doubles).toBe(1)
  })
  test('claps whose first ms come through muffled (a phone\'s noise suppression opening on them), wherever the frames fall', () => {
    // Measured in real Chrome (5 ms frames from the first that rose): -63, -62, -33, -10 dB. The
    // muffled edge opened the clap and its real peak fell 15 ms later, outside the window: missed.
    const muffle = (c: Float32Array, leadMs: number) => { const y = c.slice(), n = Math.round((leadMs * SR) / 1000); for (let i = 0; i < n; i++) y[i]! *= 10 ** (-50 / 20); return y }
    const missed: string[] = []
    for (const leadMs of [4, 8, 12, 16, 20, 24]) {
      for (const shiftMs of [0, 1.3, 2.6, 3.9]) {
        const at = 500 + shiftMs
        const r = listen(room(2500, -85).add(at, muffle(clap(), leadMs)).add(at + 300, muffle(clap({ seed: 20 }), leadMs)).x)
        if (r.doubles !== 1) missed.push(`lead ${leadMs} shift ${shiftMs}`)
        if (leadMs === 12 && shiftMs === 0) margins('double clap, first 12 ms muffled 50 dB', r)
      }
    }
    expect(missed).toEqual([])
  })
  test('muffled claps at 44.1 kHz (the rate Chrome ran at), wherever the frames fall', () => {
    // 48 kHz recording, resampled (linear) to 44.1 kHz. A muffled edge also must not count as
    // noise between the two claps: the quiet between them ends where the second one's edge began.
    const muffle = (c: Float32Array, leadMs: number) => { const y = c.slice(), n = Math.round((leadMs * SR) / 1000); for (let i = 0; i < n; i++) y[i]! *= 10 ** (-50 / 20); return y }
    const missed: number[] = []
    for (let shiftMs = 0; shiftMs < 5; shiftMs += 0.5) {
      const at = 500 + shiftMs
      const x = to441(room(2500, -85).add(at, muffle(clap(), 15)).add(at + 300, muffle(clap({ seed: 20 }), 15)).x)
      const d = createClapDetector({})
      let doubles = 0
      const chunk = Math.round((LEVEL_EVERY_MS * 44100) / 1000)
      for (let i = 0; i + chunk <= x.length; i += chunk) if (d.push(x.subarray(i, i + chunk), 44100, ((i + chunk) / 44100) * 1000)?.kind === 'double') doubles++
      if (doubles !== 1) missed.push(shiftMs)
    }
    expect(missed).toEqual([])
  })
  test('the peak may be the 4th frame from the onset at 44.1 kHz as at 48 kHz (a 44.1 kHz frame is 5.011 ms)', () => {
    // Built at each rate, frame-aligned: 3 frames 6 dB down (too little to re-anchor), then the clap.
    const peakAt = (sr: number) => {
      const len = Math.round((sr * 5) / 1000), x = new Float32Array(sr), r = (() => { let s = 5; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 } })()
      const at = 100 * len, a = 10 ** (-12 / 20) * Math.sqrt(3)
      for (let i = 0; i < 0.2 * sr; i++) x[at + i] = (2 * r() - 1) * a * (i < 3 * len ? 0.5 : Math.exp(-((i - 3 * len) / sr) * 1000 / 10))
      const peaks: number[] = []
      const d = createClapDetector({}, j => peaks.push(j.peakDb))
      const chunk = Math.round((LEVEL_EVERY_MS * sr) / 1000)
      for (let i = 0; i + chunk <= x.length; i += chunk) d.push(x.subarray(i, i + chunk), sr, ((i + chunk) / sr) * 1000)
      return peaks
    }
    for (const sr of [48_000, 44_100]) {
      const p = peakAt(sr)
      expect(p.length).toBe(1)
      expect(p[0]!).toBeGreaterThan(-16) // the clap's first frame (~-14 dB), not its lead (-18 dB)
    }
  })
  test('a double clap right after talking stops', () => {
    const t = room(4000).add(200, speech(1800)).add(2300, claps(2, 300))
    const r = listen(t.x)
    margins('speech, 300 ms, then double clap', r)
    expect(r.doubles).toBe(1)
  })
  test('how soon after the last word a double clap is heard (the first clap needs ~100 ms of quiet before it)', () => {
    // speech(1800) at 200 ms has its last sound at 1885 ms.
    for (const gap of [0, 50, 100, 150, 200]) {
      const r = listen(room(5000).add(200, speech(1800)).add(1885 + gap, claps(2, 300)).x)
      margins(`double clap ${gap} ms after the last word`, r)
      if (gap >= 150) expect(r.doubles).toBe(1)
    }
  })
  test('two double claps a while apart: two toggles', () => {
    const r = listen(room(5000).add(500, claps(2, 300)).add(2800, claps(2, 300, { seed: 40 })).x)
    expect(r.doubles).toBe(2)
  })
})

describe('clap clap: nothing else toggles', () => {
  test('one clap', () => {
    const r = listen(room(2500).add(500, clap()).x)
    margins('single clap', r)
    expect(r.claps).toBe(1)
    expect(r.doubles).toBe(0)
  })
  test('two claps 1.2 s apart', () => {
    const r = listen(room(3500).add(500, clap()).add(1700, clap({ seed: 9 })).x)
    margins('claps 1.2 s apart', r)
    expect(r.claps).toBe(2)
    expect(r.doubles).toBe(0)
  })
  test('two claps closer than 120 ms (one flam)', () => {
    const r = listen(room(2500).add(500, claps(2, 90)).x)
    expect(r.doubles).toBe(0)
  })
  for (const [n, gap] of [[4, 250], [6, 180], [8, 300], [5, 450], [12, 140]] as const) {
    test(`a row of ${n} claps ${gap} ms apart (applause, a game) never toggles`, () => {
      const r = listen(room(gap * n + 2500).add(500, claps(n, gap)).x)
      margins(`row of ${n} claps, ${gap} ms`, r)
      expect(r.doubles).toBe(0)
    })
  }
  test('talking, with plosives, for 12 s', () => {
    for (const [seed, f0, db] of [[11, 140, -20], [12, 220, -14], [13, 110, -26]] as const) {
      const r = listen(room(12_500).add(200, speech(12_000, { seed, f0, db })).x)
      margins(`speech f0 ${f0} at ${db} dBFS`, r)
      expect(r.claps).toBe(0)
      expect(r.doubles).toBe(0)
    }
  })
  test('talking with plosives louder than the vowels', () => {
    const r = listen(room(8500).add(200, speech(8000, { plosiveDb: 8, seed: 21 })).x)
    margins('speech, plosives +8 dB', r)
    expect(r.doubles).toBe(0)
  })
  test('a knock on the table, and two knocks', () => {
    const one = listen(room(2500).add(500, knock()).x)
    margins('knock', one)
    expect(one.claps).toBe(0)
    const two = listen(room(2500).add(500, knock()).add(800, knock({ seed: 8 })).x)
    margins('two knocks 300 ms', two)
    expect(two.doubles).toBe(0)
  })
  test('silence and a room', () => {
    expect(listen(new Float32Array(SR * 3)).judged.length).toBe(0)
    for (const db of [-70, -55, -40]) expect(listen(room(4000, db).x).judged.length).toBe(0)
  })
  test('two claps with talking between them', () => {
    const r = listen(room(3000).add(500, clap()).add(700, speech(350, { seed: 4 })).add(1150, clap({ seed: 9 })).x)
    margins('clap, speech, clap (650 ms)', r)
    expect(r.doubles).toBe(0)
  })
  test('claps 0.7-1 s apart are a slow row: no toggle, and a clap is never pending for long', () => {
    // (A turn's end waits while one is pending.) Before the slow row, claps 700-795 ms apart kept it pending for ever.
    for (const gap of [720, 760, 790, 850, 950]) {
      const x = room(gap * 8 + 2500).add(500, claps(8, gap)).x
      const d = createClapDetector()
      let toggles = 0, from: number | null = null, longest = 0
      for (let i = 0; i + CHUNK <= x.length; i += CHUNK) {
        const t = ((i + CHUNK) / SR) * 1000
        const s = d.push(x.subarray(i, i + CHUNK), SR, t)
        if (s && s.kind !== 'clap') toggles++
        if (!d.pending) from = null
        else { from ??= t; longest = Math.max(longest, t - from) }
      }
      expect([gap, toggles, longest < 1000]).toEqual([gap, 0, true])
    }
  })
  test('one stray clap, then a double clap within 1 s of it: a slow row (the cost of the rule above)', () => {
    expect(listen(room(4000).add(500, clap()).add(1400, claps(2, 300, { seed: 40 })).x).doubles).toBe(0)
    expect(listen(room(4000).add(500, clap()).add(1700, claps(2, 300, { seed: 40 })).x).doubles).toBe(1)
  })
  test('a double clap with talking straight after it', () => {
    const r = listen(room(3500).add(500, claps(2, 300)).add(950, speech(1500, { seed: 6 })).x)
    margins('double clap then speech at +150 ms', r)
    expect(r.doubles).toBe(0)
  })
})

describe('readings that come late (a busy page, a hidden tab): what was not heard is not quiet', () => {
  const sparse: string[] = []
  afterAll(() => { console.log('\nSPARSE READINGS (20 s of speech; clap onsets / toggles, summed over 4 voices)\n  ' + sparse.join('\n  ')) })
  const voices = [
    { seed: 11, f0: 140, db: -20 }, { seed: 12, f0: 220, db: -14 }, { seed: 13, f0: 110, db: -26 }, { seed: 21, plosiveDb: 8 },
  ]
  const talk = voices.map(v => room(20_500).add(200, speech(20_000, v)).x)
  for (const every of [33, 120, 200, 1000]) {
    for (const n of [1, 2] as const) {
      test(`speech read every ${every} ms (claps: ${n}): no clap, no toggle`, () => {
        let onsets = 0, toggles = 0
        for (const x of talk) { const r = listenEvery(x, every, { claps: n }); onsets += r.onsets; toggles += r.toggles }
        sparse.push(`every ${every} ms, claps: ${n}: ${onsets} clap onset(s), ${toggles} toggle(s)`)
        expect([onsets, toggles]).toEqual([0, 0])
      })
    }
  }
  test('a real double clap, read every 33 ms (no gaps), still toggles; claps: 1 a single one', () => {
    expect(listenEvery(room(2500).add(500, claps(2, 300)).x, 33).toggles).toBe(1)
    expect(listenEvery(room(2500).add(500, clap()).x, 33, { claps: 1 }).toggles).toBe(1)
  })
  test('claps whose readings had gaps toggle nothing (they could not be checked)', () => {
    for (const every of [120, 200, 1000]) {
      const d = listenEvery(room(3000).add(500, claps(2, 300)).x, every)
      const s = listenEvery(room(3000).add(500, clap()).x, every, { claps: 1 })
      sparse.push(`real double clap every ${every} ms: ${d.onsets} onset(s), ${d.toggles} toggle(s); single: ${s.onsets}, ${s.toggles}`)
      expect([every, d.toggles, s.toggles]).toEqual([every, 0, 0])
    }
  })
  test('a gap inside a gesture spoils it: the samples between two claps went missing', () => {
    // Read every 33 ms, but one reading 300 ms late lands between the two claps.
    const x = room(3000).add(500, claps(2, 400)).x
    const d = createClapDetector()
    let prev = 0, toggles = 0
    for (let end = 1584; end <= x.length; end += 1584) {
      if (end > SR * 0.62 && end < SR * 0.92) continue // the timer was late
      const fresh = Math.min(HOLD, end - prev)
      const s = d.push(x.subarray(end - fresh, end), SR, (end / SR) * 1000, end - prev - fresh)
      prev = end
      if (s && s.kind !== 'clap') toggles++
    }
    expect(toggles).toBe(0)
  })
  test('a caller that cannot say what it missed: a gap in the times is a gap all the same', () => {
    let onsets = 0
    for (const x of talk) {
      const d = createClapDetector({}, j => { if (j.clap) onsets++ })
      for (let end = 9600; end <= x.length; end += 9600) d.push(x.subarray(end - HOLD, end), SR, (end / SR) * 1000) // no `missed`
    }
    expect(onsets).toBe(0)
  })

  // The tests above pass on either of the next two guards alone; each of these needs its own.
  const FRAME = (SR * 5) / 1000
  /** A frame at a time, timed by the caller's clock (no `missed`): `skip` drops one, `gapAt` says one was not heard (d.gap()). */
  function frames(x: Float32Array, options: Partial<ClapOptions>, skip: (ms: number) => boolean, gapAt: (ms: number) => boolean = () => false) {
    const d = createClapDetector(options)
    let toggles = 0
    for (let end = FRAME; end <= x.length; end += FRAME) {
      const ms = (end / SR) * 1000
      if (skip(ms)) continue
      if (gapAt(ms)) d.gap()
      const s = d.push(x.subarray(end - FRAME, end), SR, ms)
      if (s && s.kind !== 'clap') toggles++
    }
    return toggles
  }
  const none = () => false
  test('quiet that was only partly heard is not quiet: holes too short to be a gap, two in three frames missing', () => {
    // Each hole is 10 ms (under GAP_SLACK_MS, so no gap): only the quiet() test can see them.
    const holes = (from: number, to: number) => (ms: number) => ms > from && ms < to && Math.round(ms / 5) % 3 !== 0
    const double = room(3000).add(500, claps(2, 300)).x // second clap 800; quiet looked at 950-1190
    expect(frames(double, {}, none)).toBe(1) // the control: every frame heard
    expect(frames(double, {}, holes(960, 1180))).toBe(0)
    const one = room(3000).add(500, clap()).x // quiet looked at 650-1200
    expect(frames(one, { claps: 1 }, none)).toBe(1)
    expect(frames(one, { claps: 1 }, holes(700, 1150))).toBe(0)
  })
  test('a gap the caller declares between two claps (a hidden page) spoils the gesture, every sample around it heard', () => {
    // d.gap() at 620 ms, after the first clap was judged: what follows is heard in full, so only
    // the row being marked a crowd stops it.
    const at = (ms: number) => Math.abs(ms - 620) < 1
    const double = room(3000).add(500, claps(2, 300)).x
    expect(frames(double, {}, none)).toBe(1)
    expect(frames(double, {}, none, at)).toBe(0)
    const one = room(3000).add(500, clap()).x
    expect(frames(one, { claps: 1 }, none)).toBe(1)
    expect(frames(one, { claps: 1 }, none, at)).toBe(0)
  })
})

describe('one clap (claps: 1): toggles', () => {
  const ONE = { claps: 1 } as const
  test('one clap in a quiet room, and the default (2) does not take it', () => {
    const r = listen(room(2500).add(500, clap()).x, ONE)
    margins('[1] single clap, room -65', r)
    expect(r.singles).toBe(1)
    expect(r.doubles).toBe(0)
    expect(listen(room(2500).add(500, clap()).x).singles).toBe(0)
  })
  test('softer, duller, a louder room, an echoing room', () => {
    for (const [name, x] of [
      ['[1] single clap at -26 dBFS', room(2500).add(500, clap({ db: -26 })).x],
      ['[1] single clap low-passed at 2.5 kHz', room(2500).add(500, clap({ lowpassHz: 2500 })).x],
      ['[1] single clap, room -50', room(2500, -50).add(500, clap()).x],
      ['[1] single clap with room echo', room(2500).add(500, clap({ reverbDb: -22 })).x],
    ] as const) {
      const r = listen(x, ONE)
      margins(name, r)
      expect([name, r.singles]).toEqual([name, 1])
    }
  })
  test('one clap right after talking stops', () => {
    const r = listen(room(4000).add(200, speech(1800)).add(2185, clap()).x, ONE)
    margins('[1] speech, 300 ms, then one clap', r)
    expect(r.singles).toBe(1)
  })
  test('one clap, then another 1.2 s later: two toggles', () => {
    const r = listen(room(3500).add(500, clap()).add(1700, clap({ seed: 9 })).x, ONE)
    margins('[1] claps 1.2 s apart', r)
    expect(r.singles).toBe(2)
  })
  test('it is decided after maxGapMs: no sooner, and not much later', () => {
    const r = listen(room(2500).add(500, clap()).x, ONE)
    const s = r.signals.find(x => x.kind === 'single')!
    expect(s.t - 500).toBeGreaterThanOrEqual(700)
    expect(s.t - 500).toBeLessThan(700 + 2 * LEVEL_EVERY_MS)
  })
})

describe('one clap (claps: 1): nothing else toggles', () => {
  const ONE = { claps: 1 } as const
  for (const gap of [150, 300, 450, 650]) {
    test(`a double clap ${gap} ms apart: a row, no toggle at all (not two)`, () => {
      const r = listen(room(3000).add(500, claps(2, gap)).x, ONE)
      margins(`[1] double clap ${gap} ms`, r)
      expect(r.claps).toBe(2)
      expect(r.singles).toBe(0)
    })
  }
  test('a double clap, then one clap after the row has gone quiet: that one toggles', () => {
    const r = listen(room(4000).add(500, claps(2, 300)).add(2100, clap({ seed: 9 })).x, ONE)
    expect(r.singles).toBe(1)
  })
  for (const [n, gap] of [[4, 250], [6, 180], [8, 300], [5, 450], [12, 140]] as const) {
    test(`a row of ${n} claps ${gap} ms apart never toggles`, () => {
      const r = listen(room(gap * n + 2500).add(500, claps(n, gap)).x, ONE)
      margins(`[1] row of ${n} claps, ${gap} ms`, r)
      expect(r.singles).toBe(0)
    })
  }
  test('talking, with plosives, never', () => {
    for (const [seed, f0, db] of [[11, 140, -20], [12, 220, -14], [13, 110, -26]] as const) {
      const r = listen(room(12_500).add(200, speech(12_000, { seed, f0, db })).x, ONE)
      margins(`[1] speech f0 ${f0} at ${db} dBFS`, r)
      expect(r.singles).toBe(0)
    }
    const loud = listen(room(8500).add(200, speech(8000, { plosiveDb: 8, seed: 21 })).x, ONE)
    margins('[1] speech, plosives +8 dB', loud)
    expect(loud.singles).toBe(0)
  })
  test('soft plosives (a t or k burst under its vowel), at 48 and 44.1 kHz, wherever the frames fall: no onset is a clap, nor stopped by its frequency alone', () => {
    // The burst opens a candidate, and its vowel swells to 12 dB over it, broadband by then, 70 ms
    // later: that is no sharp rise (a clap's onset may move to one), so it is judged as the burst.
    // And a vowel is never where it moves to, so no onset is left to the frequency test alone.
    const claps: string[] = [], hzOnly: string[] = []
    for (const sr of [48_000, 44_100]) for (const plosiveDb of [-9, -6]) for (const [seed, f0, db] of [[11, 140, -20], [12, 220, -14], [13, 110, -26], [14, 300, -12]] as const) for (const shiftMs of [0, 1.7, 3.4]) {
      const x48 = room(6500).add(200 + shiftMs, speech(6000, { seed, f0, db, plosiveDb })).x
      const x = sr === SR ? x48 : to441(x48)
      const judged: ClapJudgement[] = []
      const d = createClapDetector(ONE, j => judged.push(j))
      const chunk = Math.round((LEVEL_EVERY_MS * sr) / 1000)
      for (let i = 0; i + chunk <= x.length; i += chunk) d.push(x.subarray(i, i + chunk), sr, ((i + chunk) / sr) * 1000)
      const name = `${sr} plosives ${plosiveDb} f0 ${f0} shift ${shiftMs}`
      for (const j of judged) {
        const failed = Object.entries(j.margins).filter(([, v]) => v < 0).map(([k]) => k)
        if (j.clap) claps.push(`${name} t ${j.t.toFixed(0)}`)
        else if (failed.length === 1 && failed[0] === 'hz') hzOnly.push(`${name} t ${j.t.toFixed(0)}`)
      }
    }
    expect(claps).toEqual([])
    expect(hzOnly).toEqual([])
  }, 30_000) // (~3 s alone; more with other suites running)
  test('a knock, two knocks, silence, a room', () => {
    const one = listen(room(2500).add(500, knock()).x, ONE)
    margins('[1] knock', one)
    expect(one.singles).toBe(0)
    const two = listen(room(3000).add(500, knock()).add(1700, knock({ seed: 8 })).x, ONE)
    margins('[1] two knocks 1.2 s', two)
    expect(two.singles).toBe(0)
    expect(listen(new Float32Array(SR * 3), ONE).singles).toBe(0)
    for (const db of [-70, -55, -40]) expect(listen(room(4000, db).x, ONE).singles).toBe(0)
  })
  test('one clap with talking straight after it (it was not a gesture)', () => {
    const r = listen(room(3500).add(500, clap()).add(650, speech(1500, { seed: 6 })).x, ONE)
    margins('[1] clap then speech at +150 ms', r)
    expect(r.singles).toBe(0)
  })
})

describe('setClaps: how many toggle can change as it listens (live talk: one to pause, two to resume)', () => {
  test('one clap toggles; switched to 2 one does nothing and a double toggles; switched back, one does; reset() puts back the option', () => {
    const x = room(8000).add(500, clap()).add(2000, clap({ seed: 9 })).add(4000, claps(2, 300, { seed: 40 })).add(6000, clap({ seed: 11 })).x
    const d = createClapDetector({ claps: 1 })
    const got: string[] = []
    for (let i = 0; i + CHUNK <= x.length; i += CHUNK) {
      const t = ((i + CHUNK) / SR) * 1000
      if (t >= 1500 && t < 1500 + LEVEL_EVERY_MS) d.setClaps(2)
      if (t >= 5500 && t < 5500 + LEVEL_EVERY_MS) d.setClaps(1)
      const s = d.push(x.subarray(i, i + CHUNK), SR, t)
      if (s && s.kind !== 'clap') got.push(`${s.kind} ${Math.floor(t / 1000)}`)
    }
    expect(got).toEqual(['single 1', 'double 4', 'single 6'])
    d.setClaps(2)
    d.reset()
    expect(d.claps).toBe(1)
  })
})
