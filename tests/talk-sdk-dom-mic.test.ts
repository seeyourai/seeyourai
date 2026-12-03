// The browser half of the microphone (packages/talk-sdk/src/browser/dom-mic.ts): the level meter's
// AudioContext and the page-hidden signal, against a fake Web Audio. What a real phone
// does during a call is not in here.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { FLOOR_MIN_DB, LEVEL_EVERY_MS } from '../packages/talk-sdk/src/browser/level.ts'
import { fakeClock, flush } from './talk-sdk-fakes.ts'

// A variable, so the server typecheck does not follow it into browser code (see tsconfig.json).
const path: string = '../packages/talk-sdk/src/browser/dom-mic.ts'

class FakeTarget {
  private on = new Map<string, Set<() => void>>()
  addEventListener(e: string, fn: () => void) { (this.on.get(e) ?? this.on.set(e, new Set()).get(e)!).add(fn) }
  removeEventListener(e: string, fn: () => void) { this.on.get(e)?.delete(fn) }
  fire(e: string) { for (const fn of [...this.on.get(e) ?? []]) fn() }
  get listening() { return [...this.on.values()].reduce((n, s) => n + s.size, 0) }
}
let contexts: FakeCtx[] = []
let born = 'running'
let noData = false
/** What the analyser holds; by default all 0.5. */
let fill: (b: Float32Array) => void = b => { b.fill(0.5) }
let refuseSource: ((n: number) => boolean) | null = null
class FakeCtx extends FakeTarget {
  state = born
  resumes = 0
  suspends = 0
  sources = 0
  /** resume() works. */
  willing = true
  constructor() { super(); contexts.push(this) }
  go(s: string) { if (this.state !== s) { this.state = s; this.fire('statechange') } }
  async resume() { this.resumes++; if (this.state === 'closed') throw new Error('closed'); await null; if (!this.willing) throw new Error('not now'); this.go('running') }
  async suspend() { this.suspends++; if (this.state === 'closed') throw new Error('closed'); await null; this.go('suspended') }
  async close() { if (this.state === 'closed') throw new Error('closed'); this.go('closed') }
  createMediaStreamSource() {
    if (refuseSource?.(contexts.indexOf(this))) throw Object.assign(new Error('different sample-rate'), { name: 'NotSupportedError' })
    this.sources++
    return { connect() {}, disconnect: () => { this.sources-- } }
  }
  createAnalyser() { return { fftSize: 0, connect() {}, disconnect() {}, ...(noData ? {} : { getFloatTimeDomainData: (b: Float32Array) => fill(b) }) } }
  // The audio clock (the meter's samples since the last reading) and what a cue plays on.
  sampleRate = 48_000
  get currentTime() { return clock.now() / 1000 }
  destination = { kind: 'speakers' }
  oscs: { type: string; freq: number; start: number; stop: number }[] = []
  toSpeakers = 0
  createOscillator() {
    const o = {
      type: 'sine', frequency: { value: 0 }, onended: null as unknown,
      connect: (g: unknown) => g, disconnect() {},
      start: (t: number) => { this.oscs.push({ type: o.type, freq: o.frequency.value, start: t, stop: -1 }) },
      stop: (t: number) => { this.oscs.at(-1)!.stop = t },
    }
    return o
  }
  createGain() {
    const ramp = () => {}
    return {
      gain: { setValueAtTime: ramp, linearRampToValueAtTime: ramp, exponentialRampToValueAtTime: ramp },
      connect: (d: unknown) => { if (d === this.destination) this.toSpeakers++; return d },
      disconnect() {},
    }
  }
}

const g = globalThis as Record<string, unknown>
const saved: Record<string, unknown> = {}
let clock = fakeClock()
let doc = Object.assign(new FakeTarget(), { hidden: false })
let win = Object.assign(new FakeTarget(), { AudioContext: FakeCtx })
let every = 0
/** Whatever a test left running. */
let open: (() => void)[] = []
beforeEach(() => {
  contexts = []; born = 'running'; refuseSource = null; noData = false; fill = b => { b.fill(0.5) }; clock = fakeClock(); every = 0
  doc = Object.assign(new FakeTarget(), { hidden: false })
  win = Object.assign(new FakeTarget(), { AudioContext: FakeCtx })
  for (const k of ['window', 'document', 'setInterval', 'clearInterval']) saved[k] = g[k]
  g.window = win
  g.document = doc
  g.setInterval = (fn: () => void, ms: number) => {
    const h = { on: true }
    every++
    const next = () => clock.setTimeout(() => { if (h.on) { fn(); next() } }, ms)
    next()
    return h
  }
  g.clearInterval = (h: { on: boolean }) => { if (h.on) every--; h.on = false }
})
afterEach(async () => {
  const { domMeterOff } = await import(path)
  for (const stop of open) stop()
  open = []
  domMeterOff()
  for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete g[k]; else g[k] = saved[k] }
})
const s = {}
const meter = async () => {
  const { domMeter } = await import(path)
  const got: number[] = []
  const stop = domMeter(s, (db: number) => got.push(db)) as () => void
  open.push(stop)
  return { got, stop }
}

describe('dom meter: samples for clap clap, and the cues', () => {
  test('each reading after the first carries the samples new since the last one, by the audio clock', async () => {
    const { domMeter } = await import(path)
    const frames: (number | null)[] = []
    const levels: number[] = []
    open.push(domMeter(s, (db: number, f?: { samples: Float32Array; sampleRate: number }) => { levels.push(db); frames.push(f ? f.samples.length : null) }))
    clock.advance(LEVEL_EVERY_MS * 3)
    expect(frames[0]).toBeNull()
    expect(frames[1]).toBe(Math.round(LEVEL_EVERY_MS * 48))
    expect(levels[1]).toBeCloseTo(-6.02, 1) // the level is what it always was
    // A timer that runs very late (the audio clock moved 500 ms): as much as the analyser holds, no more.
    const ctx = contexts[0]!
    const before = frames.length
    const now = clock.now()
    Object.defineProperty(ctx, 'currentTime', { get: () => (now + 500) / 1000, configurable: true })
    clock.advance(LEVEL_EVERY_MS)
    expect(frames[before]).toBe(16384)
  })
  test('loudness is of the newest 2048 samples only, as before clap clap (an app with clap off sees no change)', async () => {
    const { domMeter } = await import(path)
    // Older half loud, newest half quiet: the level must be the quiet half's (-20 dB), not the whole buffer's (~-3.9).
    fill = b => { b.fill(0.9, 0, b.length - 2048); b.fill(0.1, b.length - 2048) }
    const levels: number[] = []
    open.push(domMeter(s, (db: number) => { levels.push(db) }))
    clock.advance(LEVEL_EVERY_MS * 2)
    expect(levels.length).toBe(2)
    for (const db of levels) expect(db).toBeCloseTo(-20, 3)
  })
  test('a reading that comes too late to hold everything says how many samples it missed', async () => {
    const { domMeter } = await import(path)
    const got: { n: number; missed: number | undefined }[] = []
    open.push(domMeter(s, (_db: number, f?: { samples: Float32Array; missed?: number }) => { if (f) got.push({ n: f.samples.length, missed: f.missed }) }))
    clock.advance(LEVEL_EVERY_MS * 2)
    expect(got[0]).toEqual({ n: Math.round(LEVEL_EVERY_MS * 48), missed: 0 })
    const ctx = contexts[0]!
    let audio = clock.now()
    Object.defineProperty(ctx, 'currentTime', { get: () => audio / 1000, configurable: true })
    // Late as Chrome was measured to be while an answer played (~145 ms): nothing is missed.
    audio += 145
    clock.advance(LEVEL_EVERY_MS)
    expect(got.at(-1)).toEqual({ n: 145 * 48, missed: 0 })
    // Between two render quanta nothing is new: an empty frame (not none, which would be a gap).
    clock.advance(LEVEL_EVERY_MS)
    expect(got.at(-1)).toEqual({ n: 0, missed: 0 })
    // A hidden tab's timer (~500 ms): as much as the analyser holds, and the rest is said to be missed.
    audio += 500
    clock.advance(LEVEL_EVERY_MS)
    expect(got.at(-1)).toEqual({ n: 16384, missed: 24_000 - 16384 })
  })
  test('cues: two notes down to pause, up to resume, a tick first to discard; returns how long', async () => {
    const { domCue } = await import(path)
    expect(domCue('pause')).toBe(0) // no meter, no context: nothing to play it on
    await meter()
    const ctx = contexts[0]!
    const pause = domCue('pause')
    const p = ctx.oscs.splice(0)
    expect(p.map(o => o.freq)).toEqual([880, 587.33])
    expect(pause).toBeGreaterThanOrEqual(150)
    expect(pause).toBeLessThanOrEqual(250)
    domCue('resume')
    expect(ctx.oscs.splice(0).map(o => o.freq)).toEqual([587.33, 880])
    const discard = domCue('discard')
    const d = ctx.oscs.splice(0)
    expect(d.map(o => o.type)).toEqual(['square', 'sine', 'sine'])
    expect(d[0]!.start).toBeLessThan(d[1]!.start)
    expect(discard).toBeGreaterThan(pause)
    expect(ctx.toSpeakers).toBe(7)
  })
})

describe('dom meter', () => {
  test('reads ~30 a second, and stops when told', async () => {
    const m = await meter()
    clock.advance(1000)
    expect(m.got.length).toBe(Math.floor(1000 / LEVEL_EVERY_MS))
    expect(m.got[0]).toBeCloseTo(-6.02, 1)
    expect(m.got[0]).toBeGreaterThan(FLOOR_MIN_DB)
    m.stop()
    const n = m.got.length
    clock.advance(1000)
    expect(m.got.length).toBe(n)
    expect(every).toBe(0)
    expect(contexts[0]!.sources).toBe(0)
  })
  for (const state of ['suspended', 'interrupted']) {
    test(`starts an AudioContext that is born ${state}`, async () => {
      born = state
      const m = await meter()
      await flush()
      expect(contexts[0]!.state).toBe('running')
      clock.advance(300)
      expect(m.got.length).toBeGreaterThan(5)
      m.stop()
    })
    test(`${state} in the middle: no readings, and it asks to go on by itself`, async () => {
      const m = await meter()
      clock.advance(300)
      const ctx = contexts[0]!
      const n = m.got.length
      ctx.willing = false // the phone call is still on
      ctx.go(state)
      await flush()
      clock.advance(300)
      expect(m.got.length).toBe(n) // the last samples again are not a reading
      expect(ctx.resumes).toBeGreaterThan(0)
      ctx.willing = true
      clock.advance(1100) // it keeps asking, not only when the state changes
      await flush()
      clock.advance(300)
      expect(m.got.length).toBeGreaterThan(n)
      m.stop()
    })
  }
  test('a browser without level data is refused, and nothing is left running', async () => {
    noData = true
    await expect(meter()).rejects.toThrow('no level data')
    expect([every, contexts.map(c => c.state)]).toEqual([0, ['closed']])
  })
  test('a state change alone is enough to ask', async () => {
    const m = await meter()
    contexts[0]!.go('interrupted')
    await flush()
    expect(contexts[0]!.state).toBe('running')
    m.stop()
  })
  test('one AudioContext for two meters, put to sleep after the last, woken by the next', async () => {
    const a = await meter()
    const b = await meter()
    expect(contexts.length).toBe(1)
    a.stop()
    await flush()
    expect(contexts[0]!.state).toBe('running')
    expect(contexts[0]!.suspends).toBe(0)
    b.stop()
    b.stop() // twice is once
    await flush()
    expect(contexts[0]!.state).toBe('suspended')
    expect(contexts[0]!.listening).toBe(0)
    const c = await meter()
    await flush()
    clock.advance(200)
    expect(contexts.length).toBe(1)
    expect(c.got.length).toBeGreaterThan(3)
    c.stop()
    // Asked again before the sleep took hold.
    const d = await meter()
    await flush()
    clock.advance(200)
    expect(d.got.length).toBeGreaterThan(3)
    d.stop()
  })
  test('closed with the mic, unless another meter still needs it', async () => {
    const { domMeterOff } = await import(path)
    const a = await meter()
    domMeterOff()
    expect(contexts[0]!.state).toBe('running')
    a.stop()
    domMeterOff()
    expect(contexts[0]!.state).toBe('closed')
    const b = await meter()
    expect(contexts.length).toBe(2)
    b.stop()
  })
  test('a context the stream does not fit is replaced once; if that fails too it says so and leaves nothing', async () => {
    const warm = await meter()
    warm.stop()
    refuseSource = n => n === 0
    const m = await meter()
    expect(contexts.length).toBe(2)
    expect(contexts[0]!.state).toBe('closed')
    clock.advance(200)
    expect(m.got.length).toBeGreaterThan(3)
    m.stop()
    refuseSource = () => true
    await expect(meter()).rejects.toThrow('different sample-rate')
    expect(every).toBe(0)
    expect(contexts.every(c => c.state === 'closed')).toBe(true)
  })
})

describe('dom page-hidden', () => {
  test('hidden and pagehide are told, showing is not, and unsubscribing is complete', async () => {
    const { domRecorder } = await import(path)
    let n = 0
    const off = domRecorder().onHidden(() => { n++ })
    doc.fire('visibilitychange')
    expect(n).toBe(0)
    doc.hidden = true
    doc.fire('visibilitychange')
    expect(n).toBe(1)
    win.fire('pagehide')
    expect(n).toBe(2)
    off()
    doc.fire('visibilitychange'); win.fire('pagehide')
    expect(n).toBe(2)
  })
})
