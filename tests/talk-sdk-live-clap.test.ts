// Clap clap in live talk (live.ts with the `clap` option, and converse.ts on top): the meter is
// fed real samples (./talk-sdk-clap-signals.ts), its level computed from them as domMeter does,
// on a manual clock. What is checked is what LEAVES: clips handed to the page, early
// transcriptions, recorders running, and the cues asked for.

import { describe, expect, test } from 'bun:test'
import { createConverse, type ConverseIO } from '../packages/talk-sdk/src/browser/converse.ts'
import { LEVEL_EVERY_MS, rmsDb, type MeterFrame } from '../packages/talk-sdk/src/browser/level.ts'
import { CLAP_HOLD_MAX_MS, createLive, CUE_GUARD_MS, type ClapCue, type Live, type ClapNews, type LiveOptions, type LivePhase, type LiveTurn } from '../packages/talk-sdk/src/browser/live.ts'
import { clap, claps, knock, speech, SR, tape } from './talk-sdk-clap-signals.ts'
import { fakeClock, fakeMic, flush } from './talk-sdk-fakes.ts'

const CHUNK = Math.round((LEVEL_EVERY_MS * SR) / 1000)
const CUE_LEN = 200

/** A meter over a sound: chunks of LEVEL_EVERY_MS, the level of the newest 2048 samples. */
function feeder(clock: ReturnType<typeof fakeClock>, onDb: () => ((db: number, f?: MeterFrame) => void) | null, frames = true) {
  const win = new Float32Array(2048)
  return async (x: Float32Array) => {
    for (let i = 0; i + CHUNK <= x.length; i += CHUNK) {
      const chunk = x.slice(i, i + CHUNK)
      win.copyWithin(0, CHUNK) // (CHUNK < 2048)
      win.set(chunk, 2048 - CHUNK)
      clock.advance(LEVEL_EVERY_MS)
      onDb()?.(rmsDb(win), frames ? { samples: chunk, sampleRate: SR } : undefined)
      await flush(3)
    }
  }
}
/** A meter whose timer fires only every `everyMs`: as domMeter, the newest ≤ 4096 samples and how many it missed. */
function sparseFeeder(clock: ReturnType<typeof fakeClock>, onDb: () => ((db: number, f?: MeterFrame) => void) | null) {
  return async (x: Float32Array, everyMs: number) => {
    const step = Math.round((everyMs * SR) / 1000)
    for (let end = step; end <= x.length; end += step) {
      const fresh = Math.min(4096, step)
      clock.advance(everyMs)
      onDb()?.(rmsDb(x.subarray(end - 2048, end)), { samples: x.slice(end - fresh, end), sampleRate: SR, missed: step - fresh })
      await flush(3)
    }
  }
}
/**
 * A meter as real Chrome drives domMeter (measured 2026-12-02, headless Chrome, fake mic): the
 * timer fires 0-145 ms apart (not every 33), the audio clock moves in 128-sample render quanta so
 * some readings carry NO new samples, and the wall clock (deps.now) wanders ±15 ms (now and then
 * ~50) against the audio clock. Each reading carries what the analyser (`hold` samples) has that
 * is new by the audio clock, an empty frame if nothing is, and what it `missed`.
 */
function chromeFeeder(clock: ReturnType<typeof fakeClock>, onDb: () => ((db: number, f?: MeterFrame) => void) | null, hold = 16384) {
  let seed = 12345
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  let wall = clock.now()
  return async (x: Float32Array) => {
    const t0 = wall
    let audioMs = 0, pos = 0
    for (;;) {
      const r = rnd()
      audioMs += r < 0.06 ? 2 + 6 * rnd() : r < 0.18 ? 95 + 50 * rnd() : 12 + 60 * rnd()
      const at = Math.floor((audioMs * SR) / 1000 / 128) * 128 // the audio clock, in render quanta
      if (at > x.length) break
      const jitter = rnd() < 0.04 ? 30 + 25 * rnd() : (rnd() - 0.5) * 30
      const next = Math.max(wall + 1, Math.round(t0 + audioMs + jitter))
      clock.advance(next - wall)
      wall = next
      const since = at - pos, fresh = Math.min(hold, since)
      pos = at
      onDb()?.(rmsDb(x.subarray(Math.max(0, at - 2048), at)), { samples: x.slice(at - fresh, at), sampleRate: SR, missed: since - fresh })
      await flush(3)
    }
  }
}
/** `ms` of a quiet room with these sounds in it, at these offsets. */
const scene = (ms: number, ...at: [number, Float32Array][]) => { const t = tape(ms).room(-65, Math.round(ms)); for (const [o, s] of at) t.add(o, s); return t.x }
const quiet = (ms: number) => scene(ms)

function rig(o: { options?: LiveOptions; prepare?: boolean; noCue?: boolean; onPhase?: (p: LivePhase, live: Live) => void } = {}) {
  const page = { hidden: false }
  const clock = fakeClock()
  const mic = fakeMic(clock, { asyncStop: true })
  let onDb: ((db: number, f?: MeterFrame) => void) | null = null
  const phases: LivePhase[] = []
  const said: Blob[] = []
  const turns: { turn: LiveTurn; done: () => void }[] = []
  const cues: ClapCue[] = []
  const news: ClapNews[] = []
  const prepared: AbortSignal[] = []
  let stops = 0
  const live = createLive({
    ...mic.deps,
    meter: (_s, fn) => { onDb = fn; return () => { onDb = null } },
    ...(o.noCue ? {} : { cue: (c: ClapCue) => { cues.push(c); return CUE_LEN } }),
    hidden: () => page.hidden,
  }, {
    onPhase: p => { phases.push(p); o.onPhase?.(p, live) },
    stopSpeech: () => { stops++ },
    onClap: n => { news.push(n) },
    onUtterance: (b, turn) => { said.push(b); return new Promise<void>(done => turns.push({ turn, done })) },
    ...(o.prepare ? { prepare: (_a: Blob, signal: AbortSignal) => { prepared.push(signal); return new Promise<unknown>(() => {}) } } : {}),
  }, { clap: true, ...o.options })
  const play = feeder(clock, () => onDb)
  const playLevelsOnly = feeder(clock, () => onDb, false)
  const playEvery = sparseFeeder(clock, () => onDb)
  const playChrome = chromeFeeder(clock, () => onDb)
  const playChrome4096 = chromeFeeder(clock, () => onDb, 4096)
  return {
    clock, mic, live, phases, said, turns, cues, news, prepared, play, playLevelsOnly, playEvery, playChrome, playChrome4096, page,
    get stops() { return stops },
    get recording() { return mic.recorders.filter(r => r.state === 'recording').length },
  }
}
const at = (r: ReturnType<typeof rig>) => r.live.phase

describe('clap clap in live talk', () => {
  test('off by default: two claps change nothing', async () => {
    const r = rig({ options: { clap: false } })
    await r.live.start()
    await r.play(scene(2500, [500, claps(2, 300)]))
    expect(r.phases).not.toContain('paused')
    expect(r.cues).toEqual([])
  })

  test('two claps pause, two more resume, and talk after that is a turn again', async () => {
    const r = rig()
    await r.live.start()
    await r.play(quiet(800))
    expect(r.recording).toBe(1)
    await r.play(scene(1800, [200, claps(2, 300)]))
    expect(at(r)).toBe('paused')
    expect(r.news).toEqual([{ action: 'paused', discarded: false, discardedTurn: null, by: 'clap', cue: 'pause' }])
    expect(r.cues).toEqual(['pause'])
    expect(r.recording).toBe(0) // nothing is recorded while paused
    // Talking while paused: nothing.
    await r.play(scene(3000, [200, speech(2000)]))
    expect(at(r)).toBe('paused')
    expect(r.said.length).toBe(0)
    expect(r.recording).toBe(0)
    await r.play(scene(1800, [200, claps(2, 300, { seed: 50 })]))
    expect(at(r)).toBe('listening')
    expect(r.cues).toEqual(['pause', 'resume'])
    expect(r.news[1]).toEqual({ action: 'resumed', discarded: false, discardedTurn: null, by: 'clap', cue: 'resume' })
    expect(r.recording).toBe(1)
    const resumedAt = r.clock.now()
    await r.play(scene(3000, [300, speech(1200)]))
    expect(r.said.length).toBe(1)
    expect(r.phases.filter(p => p === 'paused').length).toBe(1)
    expect(resumedAt).toBeGreaterThan(0)
  })

  // speech(1800) starting at 100 ms has its last sound at 1785 ms (measured).
  const TALK_END = 1785

  test('two claps while talking: the turn is thrown away, never handed over', async () => {
    for (const [prepare, gap] of [[false, 300], [true, 300], [false, 150], [true, 150]] as const) {
      const r = rig({ prepare })
      await r.live.start()
      await r.play(quiet(500))
      await r.play(scene(TALK_END + gap + 2500, [100, speech(1800)], [TALK_END + gap, claps(2, 300)]))
      expect([gap, at(r)]).toEqual([gap, 'paused'])
      expect(r.phases).toContain('hearing')
      expect(r.said.length).toBe(0) // never transcribed, never sent
      expect(r.prepared.length).toBe(0) // not even early
      expect(r.news).toEqual([{ action: 'paused', discarded: true, discardedTurn: 'unsent', by: 'clap', cue: 'discard' }])
      expect(r.cues).toEqual(['discard'])
      expect(r.recording).toBe(0)
      // And nothing of it turns up later either.
      await r.play(quiet(3000))
      expect(r.said.length).toBe(0)
    }
  })

  test('talking, a 600 ms pause, then claps: an early transcription already begun is aborted, and nothing is handed over', async () => {
    const r = rig({ prepare: true })
    await r.live.start()
    // The early clip goes after 400 ms of quiet, before any clap: a known limit (docs/talk-sdk.md).
    await r.play(scene(TALK_END + 600 + 2500, [100, speech(1800)], [TALK_END + 600, claps(2, 300)]))
    expect(at(r)).toBe('paused')
    expect(r.said.length).toBe(0)
    expect(r.prepared.length).toBe(1)
    expect(r.prepared.every(s => s.aborted)).toBe(true)
  })

  test('claps far apart (650 ms) straight after talking: paused, nothing sent', async () => {
    const r = rig()
    await r.live.start()
    await r.play(scene(TALK_END + 200 + 2500, [100, speech(1800)], [TALK_END + 200, claps(2, 650)]))
    expect(r.said.length).toBe(0)
    expect(at(r)).toBe('paused')
  })

  test('the end of a turn waits while a clap may be coming (a slow pair, maxGapMs 2000)', async () => {
    // The turn's 900 ms pause ends between the claps: it is held, then thrown away.
    const r = rig({ options: { clap: { maxGapMs: 2000 } } })
    await r.live.start()
    await r.play(scene(TALK_END + 200 + 3500, [100, speech(1800)], [TALK_END + 200, claps(2, 1200)]))
    expect(r.said.length).toBe(0)
    expect(at(r)).toBe('paused')
    // …and with only the one clap it is sent once that clap cannot be the first of two.
    const one = rig({ options: { clap: { maxGapMs: 2000 } } })
    await one.live.start()
    await one.play(scene(TALK_END + 200 + 1500, [100, speech(1800)], [TALK_END + 200, clap()]))
    expect(one.said.length).toBe(0) // (held)
    await one.play(quiet(1500))
    expect(one.said.length).toBe(1)
    expect(one.phases).not.toContain('paused')
  })

  test('one clap after talking: the turn is still sent', async () => {
    const r = rig()
    await r.live.start()
    await r.play(scene(TALK_END + 200 + 3000, [100, speech(1800)], [TALK_END + 200, clap()]))
    expect(r.said.length).toBe(1)
    expect(r.phases).not.toContain('paused')
  })

  test('the clap audio is in no clip: after a resume the recorder starts once the cue is over', async () => {
    const r = rig()
    await r.live.start()
    await r.play(scene(1800, [200, claps(2, 300)]))
    await r.play(scene(1800, [200, claps(2, 300, { seed: 60 })]))
    expect(at(r)).toBe('listening')
    const opened = r.mic.recorders.filter(x => x.state === 'recording')
    expect(opened.length).toBe(1)
    // The double was confirmed ≥ 250 ms after the second clap; the cue window is on top of that.
    const resumeNews = r.news[1]!
    expect(resumeNews.action).toBe('resumed')
    const secondClapAt = r.clock.now() - 1800 + 200 + 300
    expect(opened[0]!.startedAt).toBeGreaterThanOrEqual(secondClapAt + 250 + CUE_LEN + CUE_GUARD_MS - LEVEL_EVERY_MS)
  })

  test('the cue is not heard: a loud sound in the cue window opens no turn and is no clap', async () => {
    const r = rig()
    await r.live.start()
    await r.play(scene(1500, [200, claps(2, 300)]))
    await r.play(scene(1100, [200, claps(2, 300, { seed: 70 })]))
    // The resume was confirmed inside that last stretch; whatever is left of the cue window, fill it with "the cue":
    const resumed = r.phases.lastIndexOf('listening')
    expect(resumed).toBeGreaterThan(r.phases.indexOf('paused'))
    const loudCue = scene(CUE_LEN + CUE_GUARD_MS - 40, [0, speech(CUE_LEN + CUE_GUARD_MS - 60, { db: -12 })])
    const before = r.phases.length
    await r.play(loudCue)
    expect(r.phases.slice(before)).not.toContain('hearing')
  })

  test('a single clap, claps 1.2 s apart, a row of claps, a knock, talking: never paused', async () => {
    const r = rig()
    await r.live.start()
    await r.play(scene(2000, [300, clap()]))
    await r.play(scene(2500, [300, clap({ seed: 8 })], [1500, clap({ seed: 9 })]))
    await r.play(scene(4000, [300, claps(6, 200)]))
    await r.play(scene(4000, [300, claps(4, 250, { seed: 30 })]))
    await r.play(scene(2000, [300, knock()], [600, knock({ seed: 2 })]))
    await r.play(scene(6000, [300, speech(5000, { seed: 33 })]))
    expect(r.phases).not.toContain('paused')
    expect(r.cues).toEqual([])
  })

  test('two claps while the answer is awaited: the turn is aborted (not sent if it was not yet)', async () => {
    const r = rig()
    await r.live.start()
    await r.play(scene(3200, [100, speech(1500)]))
    expect(at(r)).toBe('busy')
    expect(r.said.length).toBe(1)
    await r.play(scene(1800, [200, claps(2, 300)]))
    expect(at(r)).toBe('paused')
    expect(r.turns[0]!.turn.signal.aborted).toBe(true)
    expect(r.news[0]).toMatchObject({ action: 'paused', discarded: true, discardedTurn: 'handed-over', cue: 'discard' })
    r.turns[0]!.done(); await flush()
    expect(at(r)).toBe('paused') // its end does not start listening again
  })

  test('two claps while the answer plays: it stops, and nothing of theirs is thrown away', async () => {
    const r = rig()
    await r.live.start()
    await r.play(scene(3200, [100, speech(1500)]))
    r.turns[0]!.turn.speaking()
    expect(at(r)).toBe('speaking')
    const stops = r.stops
    await r.play(scene(1800, [200, claps(2, 300)]))
    expect(at(r)).toBe('paused')
    expect(r.stops).toBeGreaterThan(stops)
    expect(r.turns[0]!.turn.signal.aborted).toBe(true)
    expect(r.news[0]).toMatchObject({ discarded: false, cue: 'pause' })
  })

  test('cues: false plays none; a function plays the app\'s own instead', async () => {
    const off = rig({ options: { clap: { cues: false } } })
    await off.live.start()
    await off.play(scene(1800, [200, claps(2, 300)]))
    expect(at(off)).toBe('paused')
    expect(off.cues).toEqual([])
    expect(off.news[0]!.cue).toBeNull()
    const mine: ClapCue[] = []
    const own = rig({ options: { clap: { cues: c => { mine.push(c); return 100 } } } })
    await own.live.start()
    await own.play(scene(1800, [200, claps(2, 300)]))
    await own.play(scene(1800, [200, claps(2, 300, { seed: 80 })]))
    expect(mine).toEqual(['pause', 'resume'])
    expect(own.cues).toEqual([])
  })

  test('pause() and resume() do what claps do; a page can draw a pause button', async () => {
    const r = rig()
    await r.live.start()
    await r.play(scene(1200, [100, speech(1000)]))
    expect(at(r)).toBe('hearing')
    expect(r.live.pause()).toBe(true)
    expect(r.live.pause()).toBe(false)
    expect(r.news[0]).toEqual({ action: 'paused', discarded: true, discardedTurn: 'unsent', by: 'call', cue: 'discard' })
    await r.play(quiet(1500))
    expect(r.said.length).toBe(0)
    expect(r.live.resume()).toBe(true)
    expect(r.live.resume()).toBe(false)
    expect(at(r)).toBe('listening')
  })

  test('paused for pausedMaxMs hands the mic back', async () => {
    const r = rig({ options: { pausedMaxMs: 5000 } })
    await r.live.start()
    await r.play(scene(1800, [200, claps(2, 300)]))
    expect(at(r)).toBe('paused')
    await r.play(quiet(6000))
    expect(at(r)).toBe('off')
    expect(r.mic.tracks.every(t => t.stopped)).toBe(true)
  })

  test('a meter that gives no samples: clap clap is simply not there', async () => {
    const r = rig()
    await r.live.start()
    await r.playLevelsOnly(scene(2500, [500, claps(2, 300)]))
    expect(r.phases).not.toContain('paused')
    expect(at(r)).toBe('listening')
  })
})

// The sequence the owner's real-Chrome harness plays (clap-seq.wav / single-seq.wav), through a
// meter that reads as real Chrome does. 0cbf495 missed the first gesture here and sent the half sentence.
describe('clap clap through readings as real Chrome gives them', () => {
  const TALK_END = 1785
  const sequence = (pause: Float32Array, resume: Float32Array) => scene(13_000,
    [100, speech(1800)], [TALK_END + 200, pause], // a half sentence, cut (TALK_END is this seed's)
    [5200, speech(2000, { seed: 62 })], // talking while paused
    [8000, resume], // resume
    [9300, speech(1500, { seed: 63 })], [11_400, quiet(1)]) // a whole sentence
  const one = (seed: number) => clap({ seed }), two = (seed: number) => claps(2, 300, { seed })
  for (const [name, clapO, pause, resume] of [
    ['claps: 2 (double, double)', { claps: 2 }, two, two],
    ['claps: 1 (single, then double: single-resume-double.wav)', { claps: 1 }, one, two],
    ['claps: 1, resumeClaps: 1 (single, single)', { claps: 1, resumeClaps: 1 }, one, one],
  ] as const) {
    test(`${name}: the cut sentence is not sent, talk while paused is not sent, the resume works, the next sentence is`, async () => {
      for (const prepare of [false, true]) {
        const r = rig({ prepare, options: { clap: clapO } })
        await r.live.start()
        await r.playChrome(quiet(600))
        await r.playChrome(sequence(pause(1), resume(2)))
        await r.playChrome(quiet(2000))
        expect([name, prepare, r.news.map(x => `${x.action}${x.discarded ? ' (discarded)' : ''}`)]).toEqual([name, prepare, ['paused (discarded)', 'resumed']])
        expect([name, prepare, r.said.length, r.prepared.length > 0 ? r.prepared.slice(0, -1).every(s => s.aborted) : true]).toEqual([name, prepare, 1, true])
      }
    })
  }
  test('claps: 1, single then single (single-seq.wav): it pauses and STAYS paused; nothing is sent', async () => {
    for (const prepare of [false, true]) {
      const r = rig({ prepare, options: { clap: { claps: 1 } } })
      await r.live.start()
      await r.playChrome(quiet(600))
      await r.playChrome(sequence(one(1), one(2)))
      await r.playChrome(quiet(2000))
      expect([prepare, r.news.map(x => `${x.action}${x.discarded ? ' (discarded)' : ''}`), r.said.length, at(r)]).toEqual([prepare, ['paused (discarded)'], 0, 'paused'])
    }
  })
  test('speech only, read as real Chrome does (a 16384 or a 4096 analyser): never paused', async () => {
    for (const n of [1, 2] as const) {
      for (const big of [true, false]) {
        const r = rig({ options: { clap: { claps: n } } })
        await r.live.start()
        const x = scene(21_000, [200, speech(20_000, { seed: 70 + n })])
        await (big ? r.playChrome(x) : r.playChrome4096(x))
        expect([n, big, r.phases.includes('paused')]).toEqual([n, big, false])
      }
    }
  })
})

// Each of these fails if the guard it names is taken out (checked by hand, one at a time).
describe('clap clap: the guards that keep a discarded sentence from leaving', () => {
  const TALK_END = 1785

  test('a clip still being stopped when pause() comes is never handed over (finish: ep === epoch)', async () => {
    let paused = false
    const r = rig({ onPhase: (p, live) => { if (p === 'busy' && !paused) { paused = true; live.pause() } } })
    await r.live.start()
    await r.play(scene(TALK_END + 1500, [100, speech(1800)]))
    expect(paused).toBe(true)
    expect(at(r)).toBe('paused')
    await r.play(quiet(500))
    expect(r.said.length).toBe(0)
    expect(r.news[0]).toMatchObject({ action: 'paused', discarded: true, discardedTurn: 'handed-over', by: 'call' })
  })

  test('no early transcription while a clap is pending (prepare waits for !pending)', async () => {
    // The 400 ms pause comes between two claps 650 ms apart: the first clap is in the clip by then.
    const r = rig({ prepare: true })
    await r.live.start()
    await r.play(scene(TALK_END + 150 + 2500, [100, speech(1800)], [TALK_END + 150, claps(2, 650)]))
    expect(at(r)).toBe('paused')
    expect(r.prepared.length).toBe(0)
  })

  test('pause() aborts an early transcription under way (unprepare in pause)', async () => {
    const r = rig({ prepare: true })
    await r.live.start()
    await r.play(scene(TALK_END + 550, [100, speech(1800)])) // 400 ms of quiet: prepared, not yet ended
    expect(r.prepared.length).toBe(1)
    expect(r.prepared[0]!.aborted).toBe(false)
    r.live.pause()
    expect(r.prepared[0]!.aborted).toBe(true)
    await r.play(quiet(2000))
    expect(r.said.length).toBe(0)
  })

  test('claps while the cue plays are not heard (the cue window clears the detector)', async () => {
    const r = rig()
    await r.live.start()
    await r.play(scene(1100, [200, claps(2, 300)]))
    expect(at(r)).toBe('paused')
    // Two clap-like clicks inside the cue window (CUE_LEN + CUE_GUARD_MS after the pause), as a cue through the speaker could make.
    await r.play(scene(1500, [5, claps(2, 150, { seed: 77 })]))
    expect(at(r)).toBe('paused')
    expect(r.cues).toEqual(['pause'])
  })

  /** A rig that notes when recording stopped for the turn (busy), and when its first sound was. */
  const timed = async (options: LiveOptions) => {
    let busyAt = -1
    const r = rig({ options, onPhase: p => { if (p === 'busy' && busyAt < 0) busyAt = r.clock.now() } })
    await r.live.start()
    const from = r.clock.now() + 100 // the scenes' first sound
    return { r, from, get cut() { return busyAt < 0 ? NaN : busyAt - from } }
  }
  /** Recording stopped at the limit (within a reading), not before and not after. */
  const atLimit = (cut: number, L: number) => Math.abs(cut - L) <= LEVEL_EVERY_MS

  test('a turn reaching maxTurnMs with no clap pending is cut there, at its full length, and sent', async () => {
    // (It was cut 2.2 s sooner, or at half of maxTurnMs, whenever claps were on.)
    for (const L of [2400, 4000, 8000]) {
      const x = await timed({ maxTurnMs: L })
      await x.r.play(scene(L + 1000, [100, speech(L + 500)]))
      expect([L, x.cut, atLimit(x.cut, L), x.r.said.length]).toEqual([L, expect.any(Number), true, 1])
    }
  })

  test('a clap pending at maxTurnMs: recording stops there, and the clip waits unsent; two claps throw it away, one lets it go', async () => {
    // Talking, a clap 150 ms after it, the limit (2.4 s from the first sound) 565 ms after that.
    const L = 2400
    const two = await timed({ maxTurnMs: L })
    await two.r.play(scene(L + 200, [100, speech(1800)], [TALK_END + 150, claps(2, 300)]))
    expect(atLimit(two.cut, L)).toBe(true)
    expect([at(two.r), two.r.recording, two.r.said.length]).toEqual(['busy', 0, 0]) // held
    await two.r.play(quiet(1500))
    expect([at(two.r), two.r.said.length]).toEqual(['paused', 0])
    expect(two.r.news[0]).toMatchObject({ action: 'paused', discarded: true, discardedTurn: 'unsent', cue: 'discard' })

    const one = await timed({ maxTurnMs: L })
    await one.r.play(scene(L + 200, [100, speech(1800)], [TALK_END + 150, clap()]))
    expect(atLimit(one.cut, L)).toBe(true)
    expect(one.r.said.length).toBe(0) // held
    await one.r.play(quiet(1500)) // the clap is alone: sent, and it was never recorded past the limit
    expect([one.r.said.length, one.r.phases]).toEqual([1, expect.not.arrayContaining(['paused'])])
  })

  test('a held clip whose meter goes quiet is not sent: live talk ends (mic-lost)', async () => {
    const x = await timed({ maxTurnMs: 2400 })
    await x.r.play(scene(2600, [100, speech(1800)], [TALK_END + 150, clap()]))
    expect([at(x.r), x.r.said.length]).toEqual(['busy', 0])
    x.r.clock.advance(5000)
    await flush(10)
    expect([at(x.r), x.r.said.length]).toEqual(['off', 0])
  })

  test('an end held for a clap that reaches maxTurnMs: recording stops at the limit, and the clip still waits for the clap', async () => {
    // maxGapMs 2000: a lone clap is pending ~2.1 s, so the turn's end (900 ms after the clap) is held,
    // and the limit (3.6 s from the first sound) comes while it is.
    const L = 3600
    const x = await timed({ maxTurnMs: L, clap: { maxGapMs: 2000 } })
    await x.r.play(scene(L + 300, [100, speech(1800)], [TALK_END + 200, clap()]))
    // (Without the limit on a held end, recording ran on to ~4 s, when the clap stopped pending.)
    expect(atLimit(x.cut, L)).toBe(true)
    expect(x.r.said.length).toBe(0)
    await x.r.play(quiet(1000))
    expect(x.r.said.length).toBe(1)
  })

  test('talking on after a held end is the same turn: it is cut at maxTurnMs from its FIRST sound', async () => {
    // maxGapMs 2000, as above; they talk on 1.3 s after the clap, after the end was held.
    const L = 6000
    const control = await timed({ maxTurnMs: L, clap: { maxGapMs: 2000 } })
    await control.r.play(scene(TALK_END + 1500, [100, speech(1800)]))
    expect(control.r.said.length).toBe(1) // (no clap: by then the turn had ended, and was sent)
    const x = await timed({ maxTurnMs: L, clap: { maxGapMs: 2000 } })
    await x.r.play(scene(TALK_END + 1500, [100, speech(1800)], [TALK_END + 200, clap()]))
    const held = at(x.r) === 'hearing' && x.r.said.length === 0
    await x.r.play(scene(L, [50, speech(L, { seed: 64 })]))
    // (Without the cut counted from the turn's first sound, it ran on: the talking restarted it.)
    expect([held, x.cut, atLimit(x.cut, L)]).toEqual([true, expect.any(Number), true])
    await x.r.play(quiet(500))
    expect(x.r.said.length).toBe(1)
  })

  // quietMs 8000: two claps stay pending 8 s, longer than any hold (CLAP_HOLD_MAX_MS).
  test('a held CLIP whose clap stays pending past the hold (CLAP_HOLD_MAX_MS) is sent then', async () => {
    const L = 2400
    const x = await timed({ maxTurnMs: L, clap: { quietMs: 8000 } })
    await x.r.play(scene(L + 200, [100, speech(1800)], [TALK_END + 150, claps(2, 300)]))
    expect([atLimit(x.cut, L), at(x.r), x.r.said.length]).toEqual([true, 'busy', 0]) // held
    await x.r.play(quiet(CLAP_HOLD_MAX_MS - 600))
    expect(x.r.said.length).toBe(0) // still held: it waits longer than CLAP_HOLD_MS for slower claps
    await x.r.play(quiet(900))
    // (Without the hold's limit it waited on until the claps were decided, ~2.7 s later.)
    expect([x.r.said.length, x.r.said[0]!.size > 0]).toEqual([1, true])
  })

  test('a held END whose clap stays pending past the hold (CLAP_HOLD_MAX_MS) is sent then', async () => {
    const x = await timed({ clap: { quietMs: 8000 } })
    await x.r.play(scene(TALK_END + 1500, [100, speech(1800)], [TALK_END + 150, claps(2, 300)]))
    expect([at(x.r), x.r.said.length]).toEqual(['hearing', 0]) // the end is held
    const heldFrom = x.r.clock.now()
    await x.r.play(quiet(CLAP_HOLD_MAX_MS + 300))
    // (Without the hold's limit it waited on until the claps were decided: 8 s after the second.)
    expect([x.r.said.length, x.r.clock.now() - heldFrom < 8000 - 300]).toEqual([1, true])
  })

  test('a slow double (maxGapMs 2000, claps 1.5 s apart) after talking is still in time: the turn is not sent', async () => {
    // The hold scales with the claps (pendingMaxMs): ~4.9 s here, not CLAP_HOLD_MS. (And the
    // detector keeps the frames the quiet after such a double is judged on.)
    const r = rig({ options: { clap: { maxGapMs: 2000 } } })
    await r.live.start()
    await r.play(scene(TALK_END + 150 + 1500 + 3000, [100, speech(1800)], [TALK_END + 150, claps(2, 1500)]))
    expect([at(r), r.said.length]).toEqual(['paused', 0])
    expect(r.news[0]).toMatchObject({ action: 'paused', discardedTurn: 'unsent' })
  })

  test('stop() while a clip is held, then start(): the old clip is never sent (dropHeld in end)', async () => {
    const L = 2400
    const x = await timed({ maxTurnMs: L })
    await x.r.play(scene(L + 200, [100, speech(1800)], [TALK_END + 150, clap()]))
    expect([at(x.r), x.r.recording, x.r.said.length]).toEqual(['busy', 0, 0]) // held, its recorder stopped
    await flush(10)
    x.r.live.stop()
    await x.r.live.start()
    await x.r.play(quiet(3000))
    expect([at(x.r), x.r.said.length]).toEqual(['listening', 0])
  })

  test('unknown is not "no clap": a held clip whose clap goes unheard (the page hidden) is NOT sent; a turn not caught', async () => {
    const L = 2400
    const x = await timed({ maxTurnMs: L, keepWhenHidden: true })
    await x.r.play(scene(L + 200, [100, speech(1800)], [TALK_END + 150, clap()]))
    expect([at(x.r), x.r.said.length]).toEqual(['busy', 0]) // held: one clap heard, a second may come
    x.r.page.hidden = true
    await x.r.play(quiet(1500))
    // (It was released, i.e. SENT: the hole made the clap a "row", and a row is not pending.)
    expect(x.r.said.map(b => b.size)).toEqual([0]) // an empty clip: "didn't catch that"
    expect([x.r.news, x.r.phases.includes('paused')]).toEqual([[], false]) // no clap was decided
    x.r.turns[0]!.done()
    x.r.page.hidden = false
    await x.r.play(quiet(500))
    expect(at(x.r)).toBe('listening')
  })

  test('unknown is not "no clap": a held end whose clap goes unheard (readings ~1 s apart) is NOT sent', async () => {
    // maxGapMs 2000: the lone clap is pending ~2.1 s, so the end (900 ms after it) is held.
    const x = await timed({ keepWhenHidden: true, clap: { maxGapMs: 2000 } })
    await x.r.play(scene(TALK_END + 1300, [100, speech(1800)], [TALK_END + 150, clap()]))
    expect([at(x.r), x.r.said.length]).toEqual(['hearing', 0]) // the end is held
    await x.r.playEvery(quiet(4000), 1000)
    expect(x.r.said.map(b => b.size)).toEqual([0])
    expect(x.r.news).toEqual([])
  })

  test('unknown is not "no clap": a clap cut short in the turn, before its end, makes the end not sent either', async () => {
    const r = rig({ options: { keepWhenHidden: true } })
    await r.live.start()
    await r.play(scene(TALK_END + 300, [100, speech(1800)], [TALK_END + 150, clap()]))
    expect([at(r), r.said.length]).toEqual(['hearing', 0]) // a clap heard, the turn not ended yet
    r.page.hidden = true
    const theTurns = r.mic.recorders.length
    await r.play(quiet(1500))
    expect(r.said.map(b => b.size)).toEqual([0])
    expect(r.news).toEqual([])
    // Its recorder stopped, not left running (busy listens on with a new one: live.ts BUSY STILL LISTENS).
    expect([at(r), r.mic.recorders.slice(0, theTurns).filter(x => x.state === 'recording').length]).toEqual(['busy', 0])
  })

  test('a clap cut short in a FALSE start (a noise, not a turn) does not drop the next, real turn', async () => {
    const r = rig({ options: { keepWhenHidden: true } })
    await r.live.start()
    // A 150 ms burst, a clap 200 ms after it, then a hole while it is still hearing and the clap pending.
    await r.play(scene(600, [100, speech(150, { seed: 21 })], [450, clap()]))
    const heard = r.phases.includes('hearing')
    r.page.hidden = true
    await r.play(quiet(200))
    r.page.hidden = false
    await r.play(quiet(1800)) // too short to be a turn: forgotten ('false')
    expect([heard, at(r), r.said.length]).toEqual([true, 'listening', 0])
    await r.play(scene(TALK_END + 1500, [100, speech(1800)]))
    // (Without the reset at a turn's start, this real turn was dropped as not caught: size 0.)
    expect(r.said.map(b => b.size > 0)).toEqual([true])
  })

  test('a clap cut short in a turn that then reaches maxTurnMs: cut there, and not sent', async () => {
    const L = 2400
    const x = await timed({ maxTurnMs: L, keepWhenHidden: true })
    await x.r.play(scene(1300, [100, speech(1000)], [1150, clap()]))
    x.r.page.hidden = true
    await x.r.play(quiet(150))
    x.r.page.hidden = false
    await x.r.play(scene(2000, [0, speech(2000, { seed: 64 })])) // talking on, to the limit
    expect(atLimit(x.cut, L)).toBe(true)
    expect(x.r.said.map(b => b.size)).toEqual([0]) // (it was sent whole at the cap: the cap ignored `unheard`)
  })

  test('speech opening candidates through holes in the readings: the turn is SENT (an open candidate is not a clap cut short)', async () => {
    // One reading in every seven unheard (the page hidden for it) all through a sentence: plosives
    // open candidates (a sharp rise), and some holes land while one is open. Only a clap heard and
    // then cut makes a turn unknown; speech must still go. (Sparse readings would not do: 4096
    // samples after a hole are under RISE_LOOK_MS, so they never open a candidate at all.)
    const r = rig({ options: { keepWhenHidden: true } })
    await r.live.start()
    const x = scene(4000, [100, speech(2500, { seed: 34, plosiveDb: 8 })])
    for (let i = 0; i < x.length; i += 7 * CHUNK) {
      r.page.hidden = false
      await r.play(x.subarray(i, i + 6 * CHUNK))
      r.page.hidden = true
      await r.play(x.subarray(i + 6 * CHUNK, i + 7 * CHUNK))
    }
    r.page.hidden = false
    await r.play(quiet(1500))
    expect([r.said.length, r.said.every(b => b.size > 0), r.phases.includes('paused')]).toEqual([1, true, false])
  })

  test('while the page is hidden claps are not listened for at all', async () => {
    const r = rig({ options: { keepWhenHidden: true } })
    await r.live.start()
    r.page.hidden = true
    await r.play(scene(2500, [200, claps(2, 300)]))
    await r.play(scene(2500, [200, claps(2, 300, { seed: 41 })]))
    expect(r.phases).not.toContain('paused')
    r.page.hidden = false
    await r.play(scene(1500, [200, claps(2, 300, { seed: 42 })]))
    expect(at(r)).toBe('paused')
  })

  test('readings that come late (a hidden tab\'s timer, ~1 s): speech is never a clap', async () => {
    for (const n of [1, 2] as const) {
      const r = rig({ options: { clap: { claps: n }, keepWhenHidden: true } })
      await r.live.start()
      await r.playEvery(scene(20_500, [200, speech(20_000, { seed: 33 })]), 1000)
      await r.playEvery(scene(20_500, [200, speech(20_000, { seed: 34, plosiveDb: 8 })]), 200)
      expect([n, r.phases.includes('paused')]).toEqual([n, false])
    }
  })
})

describe('one clap (clap: { claps: 1 }) in live talk', () => {
  const ONE: LiveOptions = { clap: { claps: 1 } }
  const TALK_END = 1785

  test('one clap pauses; one clap while paused does NOT resume (resumeClaps: 2, the default); a double clap does', async () => {
    const r = rig({ options: ONE })
    await r.live.start()
    await r.play(quiet(800))
    await r.play(scene(1500, [200, clap()]))
    expect(at(r)).toBe('paused')
    expect(r.news).toEqual([{ action: 'paused', discarded: false, discardedTurn: null, by: 'clap', cue: 'pause' }])
    expect(r.recording).toBe(0)
    await r.play(scene(3000, [200, speech(2000)]))
    expect(at(r)).toBe('paused')
    expect(r.said.length).toBe(0)
    // One clap (a tongue click, a cup set down…): still paused, mic still closed.
    await r.play(scene(1500, [200, clap({ seed: 50 })]))
    expect(at(r)).toBe('paused')
    expect(r.recording).toBe(0)
    expect(r.cues).toEqual(['pause'])
    await r.play(scene(1800, [200, claps(2, 300, { seed: 51 })]))
    expect(at(r)).toBe('listening')
    expect(r.cues).toEqual(['pause', 'resume'])
    expect(r.news[1]).toEqual({ action: 'resumed', discarded: false, discardedTurn: null, by: 'clap', cue: 'resume' })
    await r.play(scene(3000, [300, speech(1200)]))
    expect(r.said.length).toBe(1)
    // Listening again, one clap pauses again (the count went back with the resume).
    await r.play(scene(1500, [200, clap({ seed: 52 })]))
    expect(at(r)).toBe('paused')
  })

  test('resumeClaps: 1: one clap pauses and one clap resumes', async () => {
    const r = rig({ options: { clap: { claps: 1, resumeClaps: 1 } } })
    await r.live.start()
    await r.play(quiet(800))
    await r.play(scene(1500, [200, clap()]))
    expect(at(r)).toBe('paused')
    await r.play(scene(1500, [200, clap({ seed: 50 })]))
    expect(at(r)).toBe('listening')
    expect(r.cues).toEqual(['pause', 'resume'])
    await r.play(scene(3000, [300, speech(1200)]))
    expect(r.said.length).toBe(1)
  })

  test('pause() then one clap does not resume either; resume() and claps reset the count', async () => {
    const r = rig({ options: ONE })
    await r.live.start()
    await r.play(quiet(800))
    expect(r.live.pause()).toBe(true)
    await r.play(scene(1800, [600, clap()])) // (after the cue)
    expect(at(r)).toBe('paused')
    expect(r.live.resume()).toBe(true)
    await r.play(scene(1800, [600, clap({ seed: 50 })]))
    expect(at(r)).toBe('paused') // one clap pauses again
  })

  test('one clap while talking: the turn is thrown away, never handed over', async () => {
    for (const [prepare, gap] of [[false, 300], [true, 300], [false, 150], [true, 150]] as const) {
      const r = rig({ prepare, options: ONE })
      await r.live.start()
      await r.play(quiet(500))
      await r.play(scene(TALK_END + gap + 2500, [100, speech(1800)], [TALK_END + gap, clap()]))
      expect([gap, at(r)]).toEqual([gap, 'paused'])
      expect(r.phases).toContain('hearing')
      expect(r.said.length).toBe(0)
      expect(r.prepared.length).toBe(0)
      expect(r.news).toEqual([{ action: 'paused', discarded: true, discardedTurn: 'unsent', by: 'clap', cue: 'discard' }])
      expect(r.cues).toEqual(['discard'])
      await r.play(quiet(3000))
      expect(r.said.length).toBe(0)
    }
  })

  test('a double clap never toggles twice: listening it toggles nothing, paused it resumes', async () => {
    const r = rig({ options: ONE })
    await r.live.start()
    for (const gap of [150, 300, 500]) await r.play(scene(2500, [200, claps(2, gap, { seed: gap })]))
    expect(r.phases).not.toContain('paused')
    expect(r.cues).toEqual([])
    // Paused (by one clap), a double clap resumes: that is the way back (resumeClaps: 2).
    await r.play(scene(1500, [200, clap()]))
    expect(at(r)).toBe('paused')
    await r.play(scene(2500, [200, claps(2, 300, { seed: 90 })]))
    expect(at(r)).toBe('listening')
    expect(r.cues).toEqual(['pause', 'resume'])
    // With resumeClaps: 1, a double clap while paused toggles nothing.
    const s = rig({ options: { clap: { claps: 1, resumeClaps: 1 } } })
    await s.live.start()
    await s.play(scene(1500, [200, clap()]))
    expect(at(s)).toBe('paused')
    await s.play(scene(2500, [200, claps(2, 300, { seed: 90 })]))
    expect(at(s)).toBe('paused')
    expect(s.cues).toEqual(['pause'])
  })

  test('one clap while the answer plays: it stops', async () => {
    const r = rig({ options: ONE })
    await r.live.start()
    await r.play(scene(3200, [100, speech(1500)]))
    r.turns[0]!.turn.speaking()
    await r.play(scene(1500, [200, clap()]))
    expect(at(r)).toBe('paused')
    expect(r.turns[0]!.turn.signal.aborted).toBe(true)
  })

  test('a row of claps, a knock, talking: never paused', async () => {
    const r = rig({ options: ONE })
    await r.live.start()
    await r.play(scene(4000, [300, claps(6, 200)]))
    await r.play(scene(4000, [300, claps(4, 250, { seed: 30 })]))
    await r.play(scene(4000, [300, claps(5, 450, { seed: 31 })]))
    await r.play(scene(2000, [300, knock()]))
    await r.play(scene(3000, [300, knock({ seed: 2 })], [1500, knock({ seed: 3 })]))
    await r.play(scene(6000, [300, speech(5000, { seed: 33 })]))
    await r.play(scene(6000, [300, speech(5000, { seed: 34, plosiveDb: 8 })]))
    expect(r.phases).not.toContain('paused')
    expect(r.cues).toEqual([])
  })
})

describe('clap clap in createConverse', () => {
  test('two claps while talking: nothing is heard or asked; phase, turn step and event say paused', async () => {
    const clock = fakeClock()
    const mic = fakeMic(clock, { asyncStop: true })
    let onDb: ((db: number, f?: MeterFrame) => void) | null = null
    const calls = { hear: 0, ask: 0 }
    const io: ConverseIO = {
      hear: async () => { calls.hear++; return 'secret' },
      ask: async () => { calls.ask++; return 'u1' },
      waitReply: async () => null,
      play: async () => {},
      stop: () => {},
    }
    const cues: ClapCue[] = []
    const c = createConverse(io, {
      recorder: { ...mic.deps, meter: (_s, fn) => { onDb = fn; return () => { onDb = null } }, cue: k => { cues.push(k); return 200 } },
      live: { clap: true },
      early: true,
    })
    const steps: string[] = []
    const claps2: ClapNews[] = []
    c.on('turn', n => steps.push(n.step))
    c.on('clap', n => claps2.push(n))
    const play = feeder(clock, () => onDb)
    await c.live.start()
    await play(scene(1785 + 300 + 2500, [100, speech(1800)], [1785 + 300, claps(2, 300)]))
    expect(steps).toContain('hearing')
    expect(c.getState()).toMatchObject({ phase: 'paused', live: true })
    expect(calls).toEqual({ hear: 0, ask: 0 })
    expect(steps.at(-1)).toBe('paused')
    expect(claps2).toEqual([{ action: 'paused', discarded: true, discardedTurn: 'unsent', by: 'clap', cue: 'discard' }])
    expect(cues).toEqual(['discard'])
    await play(scene(1800, [200, claps(2, 300, { seed: 90 })]))
    expect(c.getState().phase).toBe('listening')
    expect(steps.at(-1)).toBe('listening')
    c.dispose()
  })
  test('claps while an answer is said piece by piece: the piece stops, the one being fetched is aborted, nothing more is said', async () => {
    const clock = fakeClock()
    const mic = fakeMic(clock, { asyncStop: true })
    let onDb: ((db: number, f?: MeterFrame) => void) | null = null
    let answered = false
    const renders: { text: string; signal: AbortSignal }[] = []
    const plays: string[] = []
    let stops = 0
    let ending: (() => void) | null = null
    const io: ConverseIO = {
      hear: async () => 'tell me about the moon',
      ask: async () => 'u1',
      waitReply: async () => answered ? null : (answered = true, { id: 'b1', text: 'The moon is a big rock in the sky. It goes round the earth once a month. You can see it at night.' }),
      play: async () => {},
      stop: () => { stops++; ending?.() },
      // The first renders at once; the second never does (it is still being fetched when the claps come).
      renderPiece: (text, p) => { renders.push({ text, signal: p.signal }); return renders.length === 1 ? Promise.resolve({ clip: text }) : new Promise(() => {}) },
      playPiece: (piece, p) => new Promise<void>(res => { plays.push(String(piece.clip)); ending = res; p.signal.addEventListener('abort', () => res(), { once: true }) }),
    }
    const c = createConverse(io, {
      recorder: { ...mic.deps, meter: (_s, fn) => { onDb = fn; return () => { onDb = null } }, cue: () => 200 },
      live: { clap: true },
    })
    const claps2: ClapNews[] = []
    c.on('clap', n => claps2.push(n))
    const play = feeder(clock, () => onDb)
    await c.live.start()
    await play(scene(1785 + 1700, [100, speech(1800)]))
    expect(c.getState().phase).toBe('speaking')
    expect(plays).toHaveLength(1)
    expect(renders).toHaveLength(2)
    await play(scene(2500, [300, claps(2, 300)]))
    expect(c.getState().phase).toBe('paused')
    expect(claps2[0]).toMatchObject({ action: 'paused', by: 'clap' })
    expect(stops).toBeGreaterThan(0)
    expect(renders[1]!.signal.aborted).toBe(true)
    await play(quiet(1500))
    expect([plays.length, renders.length]).toEqual([1, 2])
    c.dispose()
  })
  test('claps while the first piece of an answer is still fetched: it is aborted, and nothing of that answer is ever said', async () => {
    const clock = fakeClock()
    const mic = fakeMic(clock, { asyncStop: true })
    let onDb: ((db: number, f?: MeterFrame) => void) | null = null
    let answered = false
    const renders: { text: string; signal: AbortSignal; go(): void }[] = []
    const plays: string[] = []
    const io: ConverseIO = {
      hear: async () => 'tell me about the moon',
      ask: async () => 'u1',
      waitReply: async () => answered ? null : (answered = true, { id: 'b1', text: 'The moon is a big rock in the sky. It goes round the earth once a month.' }),
      play: async () => {},
      stop: () => {},
      // Rendered only when the test says so (after the claps).
      renderPiece: (text, p) => new Promise(res => { renders.push({ text, signal: p.signal, go: () => res({ clip: text }) }) }),
      playPiece: async piece => { plays.push(String(piece.clip)) },
    }
    const c = createConverse(io, {
      recorder: { ...mic.deps, meter: (_s, fn) => { onDb = fn; return () => { onDb = null } }, cue: () => 200 },
      live: { clap: true },
    })
    const claps2: ClapNews[] = []
    const steps: string[] = []
    c.on('clap', n => claps2.push(n))
    c.on('turn', n => steps.push(n.step))
    const play = feeder(clock, () => onDb)
    await c.live.start()
    await play(scene(1785 + 1700, [100, speech(1800)]))
    expect(c.getState().phase).toBe('thinking') // the answer is here; its first piece is not
    expect(renders).toHaveLength(1)
    await play(scene(2500, [300, claps(2, 300)]))
    expect(c.getState().phase).toBe('paused')
    expect(claps2[0]).toMatchObject({ action: 'paused', by: 'clap', discardedTurn: 'handed-over' })
    expect(renders[0]!.signal.aborted).toBe(true)
    renders[0]!.go() // it lands after all: not said
    await play(quiet(1500))
    expect(plays).toEqual([])
    expect(renders).toHaveLength(1)
    expect(steps).not.toContain('speaking')
    c.dispose()
  })
  test('a turn whose clap went unheard: nothing is heard or asked, the note is not-heard, and no clap event', async () => {
    const clock = fakeClock()
    const mic = fakeMic(clock, { asyncStop: true })
    let onDb: ((db: number, f?: MeterFrame) => void) | null = null
    const page = { hidden: false }
    const calls = { hear: 0, ask: 0 }
    const io: ConverseIO = {
      hear: async () => { calls.hear++; return 'secret' },
      ask: async () => { calls.ask++; return 'u1' },
      waitReply: async () => null,
      play: async () => {},
      stop: () => {},
    }
    const c = createConverse(io, {
      recorder: { ...mic.deps, meter: (_s, fn) => { onDb = fn; return () => { onDb = null } }, hidden: () => page.hidden },
      live: { clap: true, keepWhenHidden: true },
    })
    const notes: unknown[] = []
    const claps2: ClapNews[] = []
    c.subscribe(() => notes.push(c.getState().note))
    c.on('clap', n => claps2.push(n))
    const play = feeder(clock, () => onDb)
    await c.live.start()
    await play(scene(1785 + 300, [100, speech(1800)], [1785 + 150, clap()]))
    page.hidden = true
    await play(quiet(1500))
    expect(calls).toEqual({ hear: 0, ask: 0 })
    expect(notes).toContain('not-heard')
    expect(claps2).toEqual([])
    c.dispose()
  })
})

describe('clap clap and the muted microphone', () => {
  test('muted, two claps do not pause and no cue plays; unmuted, they do; talk after is a turn again', async () => {
    const r = rig()
    await r.live.start()
    await r.play(quiet(800))
    r.live.mute(true)
    await r.play(scene(1800, [200, claps(2, 300)]))
    expect(at(r)).toBe('listening')
    expect(r.phases).not.toContain('paused')
    expect(r.cues).toEqual([])
    await r.play(scene(3000, [200, speech(2000)]))
    expect(r.said.length).toBe(0)
    expect(r.recording).toBe(0)
    r.live.mute(false)
    expect(r.recording).toBe(1)
    await r.play(quiet(800))
    await r.play(scene(1800, [200, claps(2, 300, { seed: 50 })]))
    expect(at(r)).toBe('paused')
    await r.play(scene(1800, [200, claps(2, 300, { seed: 51 })]))
    expect(at(r)).toBe('listening')
    await r.play(scene(3000, [300, speech(1200)]))
    expect(r.said.length).toBe(1)
  })
})
