// Mic level, whose turn it is, and the live loop (packages/talk-sdk/src/browser/level.ts,
// turns.ts, live.ts). Manual clock, scripted loudness, fake recorder.

import { describe, expect, test } from 'bun:test'
import { callClock, callClockWords, startCallTicker } from '../packages/talk-sdk/src/browser/call-clock.ts'
import { createLevelTracker, FLOOR_MIN_DB, LEVEL_EVERY_MS, rmsDb, type Level } from '../packages/talk-sdk/src/browser/level.ts'
import { END_PAUSE_DONE_MS, END_PAUSE_MS, END_PAUSE_OPEN_MS, endpointOf } from '../packages/talk-sdk/src/browser/endpoint.ts'
import { createTurnDetector, type TurnEvent, type TurnOptions } from '../packages/talk-sdk/src/browser/turns.ts'
import { TURN_DEFAULTS } from '../packages/talk-sdk/src/browser/turns.ts'
import { BUSY_MAX_MS, createLive, HOLD_MAX_MS, MAX_BARGE_INS, MAX_CAPS, MUTED_MAX_MS, OVERLAP_MS, ROLL_MS, ROLL_OVER_MS, type HoldEnd, type LiveEnd, type LivePhase, type LiveTurn } from '../packages/talk-sdk/src/browser/live.ts'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { MIN_HOLD_MS, RELEASE_MIC_AFTER_MS, TAIL_MS } from '../packages/talk-sdk/src/browser/ptt-timing.ts'
import { createRecorder } from '../packages/talk-sdk/src/browser/recorder.ts'
import { createPageSDK } from '../packages/talk-sdk/src/browser/sdk.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport, flush } from './talk-sdk-fakes.ts'

const ROOM = -62, VOICE = -24

type Step = [db: number, ms: number]
const repeat = (pattern: number[], peak: number, ms: number): Step[] =>
  Array.from({ length: Math.round(ms / LEVEL_EVERY_MS) }, (_, i) => [peak + pattern[i % pattern.length]!, LEVEL_EVERY_MS] as Step)
/** Somebody talking: syllables about a quarter of a second apart, loudest at `peak`. */
const speech = (peak: number, ms: number) => repeat([-3, 0, -1, -2, -6, -14, -13, -8], peak, ms)
/** The flattest talking there is: no gaps, 4 dB between syllable and dip. */
const monotone = (peak: number, ms: number) => repeat([-1, 0, -1, -3, -4, -4, -3], peak, ms)
/** A fan, a vacuum: steady, with the jitter a real meter shows (repeatable). */
function noise(db: number, ms: number, jitter = 0.8): Step[] {
  let x = 7
  const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648 }
  return Array.from({ length: Math.round(ms / LEVEL_EVERY_MS) }, () => [db + (rnd() + rnd() - 1) * jitter * 2, LEVEL_EVERY_MS] as Step)
}

describe('level', () => {
  test('rms of a full-scale square is 0 dB, of silence the floor', () => {
    expect(rmsDb([1, -1, 1, -1])).toBeCloseTo(0)
    expect(rmsDb([0, 0])).toBe(FLOOR_MIN_DB)
    expect(rmsDb([])).toBe(FLOOR_MIN_DB)
  })
  test('a quiet room draws nothing and is not heard; a voice is', () => {
    const t = createLevelTracker()
    for (let i = 0; i < 60; i++) expect(t.push(ROOM)).toMatchObject({ level: 0, heard: false })
    const v = t.push(VOICE)
    expect(v.heard).toBe(true)
    expect(v.level).toBeGreaterThan(0.5)
  })
  test('a voice trailing off is still heard where a new sound would not be', () => {
    const t = createLevelTracker()
    for (let i = 0; i < 100; i++) t.push(-50)
    expect(t.push(-42).heard).toBe(false)
    t.push(VOICE)
    expect(t.push(-42).heard).toBe(true)
  })
  test('louder draws higher, and it never leaves 0..1', () => {
    const at = (db: number) => createLevelTracker().push(db).level
    expect(at(-40)).toBeLessThan(at(-25))
    expect(at(5)).toBeLessThanOrEqual(1)
    expect(at(NaN)).toBe(0)
  })
  test('a steady fan becomes the room within a few seconds', () => {
    const t = createLevelTracker()
    let l!: Level
    for (let i = 0; i < 4000 / LEVEL_EVERY_MS; i++) l = t.push(-42)
    expect(l.heard).toBe(false)
    expect(l.level).toBe(0)
    expect(t.push(VOICE).heard).toBe(true)
  })
  test('loud talking without a pause is never taken for the room', () => {
    const t = createLevelTracker()
    for (let i = 0; i < 300; i++) expect(t.push(-18 - (i % 3) * 5).heard).toBe(true)
  })
  test('a loud room is only believed when told, and only until it is quiet again', () => {
    const t = createLevelTracker()
    for (let i = 0; i < 300; i++) t.push(-28)
    expect(t.push(-28).heard).toBe(true)
    t.adopt()
    expect(t.push(-28).heard).toBe(false)
    expect(t.push(-14).heard).toBe(true)
    for (let i = 0; i < 100; i++) t.push(ROOM)
    for (let i = 0; i < 300; i++) t.push(-28)
    expect(t.push(-28).heard).toBe(true)
  })
})

/** Play [db, ms] steps through a detector; returns the events with their times. */
function play(steps: [number, number][], o: Partial<TurnOptions> = {}, over?: number) {
  const d = createTurnDetector(o)
  const out: [TurnEvent, number][] = []
  let t = 0
  if (over !== undefined) d.setOver(true, over)
  for (const [db, ms] of steps) for (const stop = t + ms; t < stop; t += LEVEL_EVERY_MS) { const e = d.push(db, t); if (e) out.push([e, t]) }
  return out
}

describe('turns', () => {
  test('a sentence: start soon after it begins, end one pause after it stops', () => {
    const e = play([[ROOM, 1000], [VOICE, 1500], [ROOM, 2000]])
    expect(e.map(x => x[0])).toEqual(['start', 'end'])
    expect(e[0]![1]).toBeLessThan(1250)
    expect(e[1]![1]).toBeGreaterThan(3350)
    expect(e[1]![1]).toBeLessThan(3650)
  })
  test('a breath inside a sentence does not end it', () => {
    expect(play([[ROOM, 500], [VOICE, 800], [ROOM, 600], [VOICE, 800], [ROOM, 1500]]).map(x => x[0])).toEqual(['start', 'end'])
  })
  test('a longer pause setting waits longer', () => {
    expect(play([[VOICE, 800], [ROOM, 1200], [VOICE, 800], [ROOM, 2500]], { pauseMs: 1600 }).map(x => x[0])).toEqual(['start', 'end'])
    expect(play([[VOICE, 800], [ROOM, 1200], [VOICE, 800], [ROOM, 2500]]).map(x => x[0])).toEqual(['start', 'end', 'start', 'end'])
  })
  test('a click starts nothing; a cough is a false start', () => {
    expect(play([[ROOM, 500], [VOICE, 60], [ROOM, 1500]])).toEqual([])
    expect(play([[ROOM, 500], [VOICE, 190], [ROOM, 1500]]).map(x => x[0])).toEqual(['start', 'false'])
  })
  test('a row of clicks does not add up to a turn', () => {
    const clicks = Array.from({ length: 8 }, () => [[VOICE, 60], [ROOM, 200]] as Step[]).flat()
    expect(play([[ROOM, 500], ...clicks, [VOICE, 140], [ROOM, 1500]]).map(x => x[0])).toEqual(['start', 'false'])
  })
  test('talking for ever is cut off', () => {
    const syllables: [number, number][] = []
    for (let i = 0; i < 20; i++) syllables.push([VOICE, 400], [ROOM, 200])
    expect(play(syllables, { maxTurnMs: 5000 })[1]![0]).toBe('cap')
  })
  test('over an answer: its own leak does not interrupt it, a person does', () => {
    const leak: [number, number][] = [[-40, 4000]]
    expect(play(leak, {}, 0)).toEqual([])
    const e = play([[-40, 1500], ...speech(-20, 900), [ROOM, 1500]], {}, 0)
    expect(e.map(x => x[0])).toEqual(['start', 'end'])
    expect(e[0]![1]).toBeGreaterThan(1800) // sustained, not the first loud frame
    expect(e[0]![1]).toBeLessThan(2200) // and soon enough to feel like being heard
  })
  for (const delay of [0, 300, 600, 700, 1000, 1800]) {
    test(`over an answer that becomes audible ${delay} ms late: it never interrupts itself`, () => {
      for (const leak of [-49, -45, -40, -35, -28, -20]) {
        const quiet: Step[] = delay ? [[ROOM, delay]] : []
        expect(play([...quiet, [leak, 6000]], {}, 0)).toEqual([])
        expect(play([...quiet, ...speech(leak, 8000)], {}, 0)).toEqual([])
        // A pause between two sentences of it, and one while the next is fetched.
        expect(play([...quiet, ...speech(leak, 3000), [ROOM, 500], ...speech(leak, 3000), [ROOM, 2000], ...speech(leak, 3000)], {}, 0)).toEqual([])
      }
    })
  }
  test('over an answer: one that opens softly and then speaks up does not interrupt itself', () => {
    for (const ms of [400, 700, 1000, 1500, 2000]) {
      expect(play([...speech(-45, ms), ...speech(-34, 4000)], {}, 0)).toEqual([])
      expect(play([[-45, ms], [-34, 4000]], {}, 0)).toEqual([])
      if (ms <= 1000) expect(play([...speech(-45, ms), ...speech(-32, 4000)], {}, 0)).toEqual([])
    }
  })
  test('over an answer that gets louder little by little', () => {
    const up = Array.from({ length: 10 }, (_, i) => speech(-46 + i * 2.5, 800)).flat()
    expect(play(up, {}, 0)).toEqual([])
  })
  test('over an answer nobody else can hear (headphones): a person still gets in', () => {
    expect(play([[ROOM, 3000], ...speech(-24, 1500), [ROOM, 1500]], {}, 0).map(x => x[0])).toEqual(['start', 'end'])
    // …even one who spoke too early to be told from the answer, on the second try.
    expect(play([[ROOM, 500], ...speech(-24, 900), [ROOM, 5000], ...speech(-24, 1500), [ROOM, 1500]], {}, 0).map(x => x[0])).toEqual(['start', 'end'])
  })
  test('over an answer: a person is let in after two syllables, at any ordinary loudness', () => {
    for (const leak of [-60, -50, -45, -40]) for (const peak of [-26, -22, -18]) {
      const e = play([...speech(leak, 3000), ...speech(peak, 1200), [ROOM, 1500]], {}, 0)
      expect(e.map(x => x[0])).toEqual(['start', 'end'])
      expect(e[0]![1]).toBeLessThan(3000 + (peak - Math.max(leak, -40) >= 18 ? 750 : 1200))
    }
    // Talking on one note takes longer to believe, but not for ever.
    const m = play([...speech(-45, 2000), ...monotone(-20, 1500), [ROOM, 1500]], {}, 0)
    expect(m.map(x => x[0])).toEqual(['start', 'end'])
    expect(m[0]![1]).toBeLessThan(3000)
  })
  test('over an answer: a sound that is not like speech does not stop it', () => {
    expect(play([...speech(-45, 1500), [-18, 400], ...speech(-45, 1500)], {}, 0)).toEqual([]) // a beep
    expect(play([...speech(-45, 1500), ...noise(-18, 5000), ...speech(-45, 1500)], {}, 0)).toEqual([]) // a blender
    const slam: Step[] = Array.from({ length: 14 }, (_, i) => [-8 - i * 2, LEVEL_EVERY_MS])
    expect(play([...speech(-45, 1500), ...slam, ...speech(-45, 1500)], {}, 0)).toEqual([])
    const pulses = Array.from({ length: 8 }, () => [...noise(-18, 300), [-45, 100] as Step]).flat()
    expect(play([...speech(-45, 1500), ...noise(-18, 1500), ...pulses], {}, 0)).toEqual([]) // …in bursts, once it is known
    // Over the blender, a person who is louder than it still gets in.
    expect(play([...speech(-45, 1500), ...noise(-28, 3000), ...speech(-10, 1200), [ROOM, 1500]], {}, 0).map(x => x[0])).toEqual(['start', 'end'])
  })
  test('over an answer: an interruption that stops at once was a false start', () => {
    expect(play([...speech(-45, 1500), [-18, 130], [-28, 66], [-18, 230], [ROOM, 1500]], {}, 0).map(x => x[0])).toEqual(['start', 'false'])
  })
  test('a steady noise is not a turn, at whatever loudness and whenever it starts', () => {
    for (let db = -50; db <= -14; db += 2) {
      for (const before of [0, 2000]) {
        const e = play([...(before ? [[ROOM, before] as Step] : []), ...noise(db, 120_000)]).map(x => x[0])
        expect(e.filter(x => x === 'end' || x === 'cap')).toEqual([])
        expect(e.length).toBeLessThanOrEqual(2) // noticed once, then it is the room
      }
    }
  }, 30_000) // hundreds of cases: a slow shared runner, four files at once, took 5.3s
  test('a noise that stops again is not a turn either', () => {
    expect(play([[ROOM, 1000], ...noise(-35, 2400), [ROOM, 2000]]).map(x => x[0])).toEqual(['start', 'false'])
  })
  test('a person is still heard over a loud noise, and after it', () => {
    for (const db of [-45, -38, -30, -26]) {
      const e = play([...noise(db, 10_000), ...speech(db + 18, 2000), ...noise(db, 3000)])
      expect(e.slice(-2).map(x => x[0])).toEqual(['start', 'end'])
      expect(e[e.length - 2]![1]).toBeGreaterThan(9900)
    }
    const after = play([...noise(-26, 10_000), [ROOM, 2000], ...speech(-34, 1500), [ROOM, 1500]])
    expect(after.slice(-2).map(x => x[0])).toEqual(['start', 'end'])
  })
  test('something said just as a noise starts is still sent', () => {
    expect(play([[ROOM, 1000], ...noise(-40, 1200), ...speech(-24, 400), ...noise(-40, 4000)]).map(x => x[0])).toEqual(['start', 'end'])
    expect(play([[ROOM, 1000], ...noise(-40, 1200), [-24, 165], ...noise(-40, 4000)]).map(x => x[0])).toEqual(['start', 'end'])
    // …and a sentence followed by a noise that drowns the pause.
    expect(play([[ROOM, 1000], ...speech(-24, 2000), ...noise(-26, 8000)]).map(x => x[0])).toEqual(['start', 'end'])
  })
  test('quiet talking, talking on one note, a fast talker and a quick "no" are all turns', () => {
    for (const s of [speech(-44, 900), speech(-44, 6000), monotone(-24, 6000), monotone(-44, 6000), speech(-18, 12_000),
      [[-30, 66], [-24, 132], [-33, 66]] as Step[], [[-24, 270]] as Step[]]) {
      expect(play([[ROOM, 1000], ...s, [ROOM, 1500]]).map(x => x[0])).toEqual(['start', 'end'])
    }
    // Straight away, with nothing learned about the room.
    expect(play([...monotone(-30, 5000), [ROOM, 1500]]).map(x => x[0])).toEqual(['start', 'end'])
  })
  test('after a gap in the readings one loud one is not a turn', () => {
    const d = createTurnDetector()
    d.push(ROOM, 0)
    d.setOver(false, 5000)
    expect(d.push(VOICE, 5000)).toBeNull()
    expect(d.push(ROOM, 5033)).toBeNull()
    // A gap nobody announced counts as 200 ms of it at the most.
    const g = createTurnDetector({ startMs: 250 })
    g.push(ROOM, 0)
    expect(g.push(VOICE, 5000)).toBeNull()
    expect(g.push(VOICE, 5033)).toBeNull()
    expect(g.push(VOICE, 5066)).toBe('start')
  })
  test('over an answer: one loud bang is not an interruption', () => {
    expect(play([[-45, 1500], [-10, 200], [-45, 1500]], {}, 0)).toEqual([])
  })
})

type LiveHooks = Parameters<typeof createLive>[1]
type LiveOptions = NonNullable<Parameters<typeof createLive>[2]>
type LiveDeps = Parameters<typeof createLive>[0]
function rig(o: {
  options?: LiveOptions; deny?: string; turn?: (b: Blob, t: LiveTurn) => Promise<void>
  hooks?: Partial<LiveHooks>; deps?: Partial<LiveDeps>
} = {}) {
  const clock = fakeClock()
  const mic = fakeMic(clock, { deny: o.deny, asyncStop: true })
  let onDb: ((db: number) => void) | null = null
  const phases: LivePhase[] = []
  let why: LiveEnd | undefined
  let detail: string | undefined
  const said: Blob[] = []
  let stops = 0
  const levels: (Level | null)[] = []
  const turns: { turn: LiveTurn; done: () => void }[] = []
  const live = createLive({ ...mic.deps, meter: (_s, fn) => { onDb = fn; return () => { onDb = null } }, ...o.deps }, {
    onPhase: (p, w, d) => { phases.push(p); why = w; detail = d; o.hooks?.onPhase?.(p, w, d) },
    onLevel: l => { levels.push(l); o.hooks?.onLevel?.(l) },
    stopSpeech: () => { stops++; o.hooks?.stopSpeech?.() },
    onMute: (m, d) => o.hooks?.onMute?.(m, d),
    onHold: (h, how) => o.hooks?.onHold?.(h, how),
    onLatch: () => o.hooks?.onLatch?.(),
    onIgnored: () => o.hooks?.onIgnored?.(),
    ...(o.hooks?.prepare ? { prepare: o.hooks.prepare } : {}),
    ...(o.hooks?.endpoint ? { endpoint: o.hooks.endpoint } : {}),
    onUtterance: o.turn ?? ((b, turn) => { said.push(b); return new Promise<void>(done => turns.push({ turn, done })) }),
  }, o.options)
  /** `ms` of sound at `db`. */
  const sound = async (db: number, ms: number) => {
    for (let t = 0; t < ms; t += LEVEL_EVERY_MS) { clock.advance(LEVEL_EVERY_MS); onDb?.(db); await flush(3) }
  }
  const steps = async (list: Step[]) => { for (const [db, ms] of list) await sound(db, ms) }
  /** Say something, wait for the pause: a turn is being worked on. */
  const ask = async () => { await steps(speech(VOICE, 900)); await sound(ROOM, 1200) }
  return {
    clock, mic, live, phases, steps, said, turns, sound, ask, levels,
    /** Time passes and the meter says nothing. */
    deaf: async (ms: number) => { clock.advance(ms); await flush() },
    get lastTurn() { return turns[turns.length - 1]! },
    get why() { return why }, get detail() { return detail }, get stops() { return stops }, get metering() { return onDb !== null },
  }
}
const alive = (r: ReturnType<typeof rig>) => r.mic.recorders.filter(x => x.state === 'recording').length
const at = (r: ReturnType<typeof rig>): LivePhase => r.live.phase
/** Off, and nothing of it left behind. */
const closed = (r: ReturnType<typeof rig>) => {
  expect(r.live.phase).toBe('off')
  expect(r.mic.tracks.every(t => t.stopped)).toBe(true)
  expect(alive(r)).toBe(0)
  expect(r.metering).toBe(false)
  expect(r.clock.pending()).toBe(0)
  expect(r.phases[r.phases.length - 1]).toBe('off')
  expect(r.phases.filter(p => p === 'off').length).toBe(1)
}
/** The phases, one rig in each: how to get there. */
const GET_TO: [LivePhase, (r: ReturnType<typeof rig>) => Promise<void>][] = [
  ['listening', async r => { await r.live.start(); await r.sound(ROOM, 300) }],
  ['hearing', async r => { await r.live.start(); await r.steps(speech(VOICE, 900)) }],
  ['busy', async r => { await r.live.start(); await r.ask() }],
  ['speaking', async r => { await r.live.start(); await r.ask(); r.turns[0]!.turn.speaking() }],
]

describe('live', () => {
  test('hears a sentence, hands it over, and listens again after the answer', async () => {
    const r = rig()
    await r.live.start()
    await r.sound(ROOM, 600); await r.sound(VOICE, 900); await r.sound(ROOM, 1200)
    expect(r.said.length).toBe(1)
    expect(r.phases).toEqual(['opening', 'listening', 'hearing', 'busy'])
    r.turns[0]!.turn.speaking()
    expect(r.live.phase).toBe('speaking')
    r.turns[0]!.done(); await flush()
    expect(r.live.phase).toBe('listening')
    expect(alive(r)).toBe(1)
    expect(r.levels.length).toBeGreaterThan(20)
  })
  test('the recorder was already running when the first word began', async () => {
    const r = rig()
    await r.live.start()
    for (const quiet of [200, ROLL_MS - 100, ROLL_MS + 200, ROLL_MS + OVERLAP_MS - 60, ROLL_MS + OVERLAP_MS + 60, 11_000]) {
      await r.sound(ROOM, quiet)
      const word = r.clock.now()
      await r.sound(VOICE, 900); await r.sound(ROOM, 1200)
      const used = r.mic.recorders.filter(x => x.stoppedAt > word + 900).sort((a, b) => a.startedAt - b.startedAt)[0]!
      expect(word - used.startedAt).toBeGreaterThanOrEqual(Math.min(quiet, OVERLAP_MS) - 100)
      expect(word - used.startedAt).toBeLessThan(ROLL_MS + OVERLAP_MS + 200) // and no long silence in front
      // One that was about to take over is gone too: busy listens with a single, new one.
      expect(alive(r)).toBe(1)
      r.turns[r.turns.length - 1]!.done(); await flush()
    }
    expect(r.said.length).toBe(6)
  })
  test('listenWhileBusy false: busy is deaf, talking while the bot thinks starts nothing', async () => {
    const r = rig({ options: { listenWhileBusy: false } })
    await r.live.start()
    await r.sound(VOICE, 900); await r.sound(ROOM, 1200)
    await r.sound(VOICE, 2000); await r.sound(ROOM, 1500)
    expect(r.said.length).toBe(1)
    expect(alive(r)).toBe(0)
    expect(r.live.phase).toBe('busy')
  })
  test('busy still listens: talking while the bot thinks is a new turn, and the earlier one goes on (passed, not aborted)', async () => {
    const r = rig()
    await r.live.start()
    await r.ask()
    const first = r.lastTurn.turn
    expect([at(r), alive(r)]).toEqual(['busy', 1])
    await r.sound(VOICE, 900)
    expect(at(r)).toBe('hearing')
    expect([first.signal.aborted, first.passed.aborted]).toEqual([false, false]) // not yet: it may be a cough
    await r.sound(ROOM, 1200)
    expect(r.said.length).toBe(2)
    expect(at(r)).toBe('busy')
    expect([first.signal.aborted, first.passed.aborted]).toEqual([false, true])
    expect(await first.floor()).toBe(false) // it reads nothing: the newer turn does
    first.speaking()
    expect(at(r)).toBe('busy') // and cannot take the floor
    r.turns[0]!.done(); await flush()
    expect(at(r)).toBe('busy') // the newer turn is still under way
    r.lastTurn.turn.speaking()
    expect(at(r)).toBe('speaking')
    r.lastTurn.done(); await flush()
    expect(at(r)).toBe('listening')
  })
  test('busy still listens: a noise while it thinks goes back to busy, and the turn under way keeps the floor', async () => {
    const r = rig()
    await r.live.start()
    await r.ask()
    const first = r.lastTurn.turn
    await r.sound(VOICE, 150); await r.sound(ROOM, 1200) // a click: too short to be speech
    expect([at(r), r.said.length, first.passed.aborted]).toEqual(['busy', 1, false])
    first.speaking()
    expect(at(r)).toBe('speaking')
  })
  test('floor() waits while somebody is talking, and says yes once they stop and it was a noise', async () => {
    const r = rig()
    await r.live.start()
    await r.ask()
    const first = r.lastTurn.turn
    await r.sound(VOICE, 100)
    const got: { v: boolean | null } = { v: null }
    void first.floor().then(v => { got.v = v })
    await flush()
    expect(at(r)).toBe('hearing')
    expect(got.v).toBeNull()
    await r.sound(ROOM, 1200)
    expect([r.said.length, got.v]).toEqual([1, true])
  })
  test('talking over the answer stops it, aborts that turn, and is heard', async () => {
    const r = rig()
    await r.live.start()
    await r.sound(VOICE, 900); await r.sound(ROOM, 1200)
    r.turns[0]!.turn.speaking()
    await r.sound(-45, 1500)
    expect(r.stops).toBe(0)
    await r.steps(speech(-18, 900))
    expect(r.stops).toBe(1)
    expect(r.turns[0]!.turn.signal.aborted).toBe(true)
    expect(r.live.phase).toBe('hearing')
    r.turns[0]!.done(); await flush() // the old turn settling must not disturb the new one
    expect(r.live.phase).toBe('hearing')
    await r.sound(ROOM, 1200)
    expect(r.said.length).toBe(2)
    // The new turn is being worked on: nothing the old one says may move it.
    r.turns[0]!.turn.speaking()
    r.turns[0]!.done(); await flush()
    expect(r.live.phase).toBe('busy')
  })
  test('a late answer to a turn that was stopped does not reopen anything', async () => {
    const r = rig()
    await r.live.start()
    await r.sound(VOICE, 900); await r.sound(ROOM, 1200)
    r.live.stop()
    await r.live.start()
    r.turns[0]!.turn.speaking(); r.turns[0]!.done(); await flush()
    expect(r.live.phase).toBe('listening')
    expect(alive(r)).toBe(1)
  })
  test('the answer itself is never sent as something said', async () => {
    const r = rig()
    await r.live.start()
    await r.sound(VOICE, 900); await r.sound(ROOM, 1200)
    r.turns[0]!.turn.speaking()
    await r.sound(-45, 6000)
    const during = [...r.mic.recorders]
    r.turns[0]!.done(); await flush()
    expect(during.every(x => x.state === 'inactive')).toBe(true)
    expect(r.said.length).toBe(1)
  })
  test('a cough goes back to listening without sending', async () => {
    const r = rig()
    await r.live.start()
    await r.sound(ROOM, 500); await r.sound(VOICE, 190); await r.sound(ROOM, 1500)
    expect(r.said.length).toBe(0)
    expect(r.live.phase).toBe('listening')
  })
  for (const [name, act, why] of [['stop', 'stop', 'stopped'], ['hidden', 'hide', 'hidden']] as const) {
    test(`${name} in every phase closes the mic, the meter and the recorders, and sends nothing`, async () => {
      for (const steps of [0, 1, 2, 3]) {
        const r = rig()
        await r.live.start()
        if (steps >= 1) await r.sound(VOICE, 900)
        if (steps >= 2) await r.sound(ROOM, 1200)
        if (steps >= 3) r.turns[0]!.turn.speaking()
        const sent = r.said.length
        r.live[act](); await flush()
        expect(r.live.phase).toBe('off')
        expect(r.why).toBe(why)
        expect(r.mic.tracks.every(t => t.stopped)).toBe(true)
        expect(alive(r)).toBe(0)
        expect(r.metering).toBe(false)
        expect(r.said.length).toBe(sent)
        if (steps >= 2) { expect(r.turns[0]!.turn.signal.aborted).toBe(true); r.turns[0]!.done(); await flush(); expect(r.live.phase).toBe('off') }
      }
    })
  }
  test('stopped while the permission prompt is up: the late stream is closed', async () => {
    const r = rig()
    r.mic.holdPrompt()
    const p = r.live.start()
    r.live.stop()
    r.mic.grant(); await p
    expect(r.live.phase).toBe('off')
    expect(r.mic.tracks.every(t => t.stopped)).toBe(true)
  })
  test('nobody talks: it hands the mic back', async () => {
    const r = rig({ options: { idleOffMs: 5000 } })
    await r.live.start()
    await r.sound(ROOM, 5200)
    expect(r.live.phase).toBe('off')
    expect(r.why).toBe('idle')
  })
  test('blocked mic, and a mic that goes away, both end it', async () => {
    const no = rig({ deny: 'NotAllowedError' })
    await no.live.start()
    expect(no.why).toBe('mic-blocked')
    const r = rig()
    await r.live.start()
    await r.sound(ROOM, 300)
    r.mic.tracks[0]!.stop()
    await r.sound(ROOM, 100)
    expect(r.why).toBe('mic-lost')
  })
  test('a turn that fails goes back to listening', async () => {
    const r = rig({ turn: () => Promise.reject(new Error('no network')) })
    await r.live.start()
    await r.sound(VOICE, 900); await r.sound(ROOM, 1200); await flush()
    expect(r.live.phase).toBe('listening')
  })
  test('flush sends without the pause', async () => {
    const r = rig()
    await r.live.start()
    await r.sound(VOICE, 900)
    r.live.flush(); await flush()
    expect(r.said.length).toBe(1)
  })
  test('flush after the recorder died sends nothing and says the mic is gone', async () => {
    const r = rig()
    await r.live.start()
    await r.steps(speech(VOICE, 900))
    r.mic.recorders[r.mic.recorders.length - 1]!.stop(); await flush()
    r.live.flush(); await flush()
    expect(r.said.length).toBe(0)
    expect(r.why).toBe('mic-lost')
    expect(r.phases).not.toContain('busy')
    closed(r)
  })

  // ---- a meter that goes quiet must not look like a quiet room

  for (const [phase, go] of GET_TO) {
    if (phase === 'busy') continue
    test(`no readings while ${phase}: it ends, says so, and closes the mic`, async () => {
      const r = rig()
      await go(r)
      expect(r.live.phase).toBe(phase)
      await r.deaf(1800)
      expect(r.live.phase).toBe(phase)
      await r.deaf(1500)
      expect(r.why).toBe('mic-lost')
      closed(r)
    })
  }
  test('no reading ever: live talk did not start', async () => {
    const r = rig()
    await r.live.start()
    await r.deaf(60_000)
    expect(r.why).toBe('error')
    expect(r.detail).toBeTruthy()
    closed(r)
  })
  test('a muted microphone is not a quiet room', async () => {
    const r = rig()
    await r.live.start()
    await r.sound(ROOM, 500)
    r.mic.tracks[0]!.muted = true
    await r.sound(-90, 1000)
    expect(r.live.phase).toBe('listening')
    r.mic.tracks[0]!.muted = false // a headset being switched
    await r.sound(ROOM, 1000)
    r.mic.tracks[0]!.muted = true
    await r.sound(-90, 4000)
    expect(r.why).toBe('mic-lost')
    closed(r)
  })
  test('a headset that takes a few seconds to wake up', async () => {
    const r = rig()
    await r.live.start()
    r.mic.tracks[0]!.muted = true
    await r.sound(-90, 4000)
    r.mic.tracks[0]!.muted = false
    await r.ask()
    expect(r.said.length).toBe(1)
    const n = rig()
    await n.live.start()
    n.mic.tracks[0]!.muted = true
    await n.sound(-90, 6000)
    expect(n.why).toBe('error')
  })
  test('readings that come and go keep it alive', async () => {
    const r = rig()
    await r.live.start()
    for (let i = 0; i < 10; i++) { await r.deaf(1500); await r.sound(ROOM, 66) }
    expect(r.live.phase).toBe('listening')
  })
  test('a page that froze for a while is not a lost microphone', async () => {
    let skew = 0
    const clock = fakeClock()
    const mic = fakeMic(clock)
    let feed: (db: number) => void = () => {}
    const phases: LivePhase[] = []
    const live = createLive({ ...mic.deps, now: () => clock.now() + skew, meter: (_s, fn) => { feed = fn; return () => {} } }, {
      onPhase: p => phases.push(p), onUtterance: async () => {}, stopSpeech: () => {},
    })
    await live.start()
    feed(ROOM)
    skew = 8000
    clock.advance(1000)
    feed(ROOM)
    clock.advance(1000)
    feed(ROOM)
    expect(live.phase).toBe('listening')
  })
  test('while busy a quiet meter does not matter, a lost microphone does', async () => {
    const r = rig()
    await r.live.start(); await r.ask()
    await r.deaf(20_000)
    expect(r.live.phase).toBe('busy')
    r.mic.tracks[0]!.stop()
    await r.deaf(1500)
    expect(r.why).toBe('mic-lost')
    expect(r.turns[0]!.turn.signal.aborted).toBe(true)
    closed(r)
  })
  test('an answer that never comes, and one that never ends', async () => {
    const b = rig()
    await b.live.start(); await b.ask()
    await b.sound(ROOM, BUSY_MAX_MS - 2000)
    expect(b.live.phase).toBe('busy')
    await b.sound(ROOM, 4000)
    expect(b.why).toBe('timeout')
    expect(b.turns[0]!.turn.signal.aborted).toBe(true)
    closed(b)
    const r = rig({ options: { speakMaxMs: 20_000 } })
    await r.live.start(); await r.ask()
    r.turns[0]!.turn.speaking()
    await r.sound(ROOM, 18_000)
    expect(r.live.phase).toBe('speaking')
    await r.sound(ROOM, 4000)
    expect(r.why).toBe('timeout')
    expect(r.stops).toBe(1)
    closed(r)
  })
  test('the limits follow the phase, not the conversation', async () => {
    const r = rig({ options: { busyMaxMs: 5000 } })
    await r.live.start()
    for (let i = 0; i < 4; i++) { await r.ask(); await r.sound(ROOM, 3000); r.lastTurn.done(); await flush() }
    expect(r.live.phase).toBe('listening')
  })

  // ---- a page may call back from inside any hook

  for (const at of ['opening', 'listening', 'hearing', 'busy', 'speaking'] as LivePhase[]) {
    test(`stop() from inside onPhase(${at})`, async () => {
      const r: ReturnType<typeof rig> = rig({ hooks: { onPhase: p => { if (p === at) r.live.stop() } } })
      await r.live.start()
      await r.ask(); await flush()
      r.turns[0]?.turn.speaking(); await flush()
      await r.sound(ROOM, 100)
      expect(r.why).toBe('stopped')
      closed(r)
      expect(r.said.length).toBe(at === 'speaking' ? 1 : 0)
      expect(r.mic.tracks.length).toBe(at === 'opening' ? 0 : 1) // not even asked for
    })
  }
  test('stop() from inside stopSpeech and from an abort listener', async () => {
    for (const how of ['stopSpeech', 'abort'] as const) {
      const r: ReturnType<typeof rig> = rig({ hooks: { stopSpeech: () => { if (how === 'stopSpeech') r.live.stop() } } })
      await r.live.start(); await r.ask()
      if (how === 'abort') r.turns[0]!.turn.signal.addEventListener('abort', () => r.live.stop())
      r.turns[0]!.turn.speaking()
      await r.sound(-45, 1500)
      await r.steps(speech(-18, 900))
      closed(r)
      expect(r.phases.filter(p => p === 'hearing').length).toBe(1) // the first turn only
    }
  })
  test('stop() from inside onLevel, and from inside onUtterance', async () => {
    for (const heard of [false, true]) {
      const r: ReturnType<typeof rig> = rig({ hooks: { onLevel: l => { if (l?.heard === heard) r.live.stop() } } })
      await r.live.start(); await r.ask()
      closed(r)
      expect(r.said.length).toBe(0)
    }
    const u: ReturnType<typeof rig> = rig({ turn: async (_b, t) => { u.live.stop(); t.speaking() } })
    await u.live.start(); await u.ask()
    closed(u)
  })
  test('stop() or flush() from inside onLevel, at every single reading of a turn', async () => {
    for (let n = 1; n < 75; n++) {
      let count = 0
      const s: ReturnType<typeof rig> = rig({ hooks: { onLevel: () => { if (++count === n) s.live.stop() } } })
      await s.live.start(); await s.ask()
      if (count >= n) closed(s)
      let seen = 0
      const f: ReturnType<typeof rig> = rig({ hooks: { onLevel: () => { if (++seen === n) f.live.flush() } } })
      await f.live.start(); await f.ask()
      expect(f.why).toBeUndefined()
      // The flushed turn is sent once; what follows it is a turn of its own (busy still listens),
      // sent at most once, or not at all when it is cut short.
      expect(f.said.length).toBeGreaterThanOrEqual(1)
      expect(f.said.length).toBeLessThanOrEqual(f.phases.filter(p => p === 'hearing').length)
    }
  })
  test('stop() from inside the null that ends the level', async () => {
    const r: ReturnType<typeof rig> = rig({ hooks: { onLevel: l => { if (l === null) r.live.stop() } } })
    await r.live.start(); await r.ask()
    expect(r.said.length).toBe(0)
    closed(r)
  })
  test('start() from inside stopSpeech while it ends: the new one is not called off', async () => {
    let again = true
    const r: ReturnType<typeof rig> = rig({ hooks: { stopSpeech: () => { if (again) { again = false; void r.live.start() } } } })
    await r.live.start(); await r.sound(ROOM, 100)
    r.live.stop(); await flush()
    expect(r.phases).toEqual(['opening', 'listening', 'opening', 'listening'])
    expect(r.levels).not.toContain(null)
    expect(r.metering).toBe(true)
  })
  test('flush() from inside onLevel sends one turn, once', async () => {
    const r: ReturnType<typeof rig> = rig({ hooks: { onLevel: () => r.live.flush() }, options: { listenWhileBusy: false } })
    await r.live.start()
    await r.ask()
    expect(r.said.length).toBe(1)
    expect(r.live.phase).toBe('busy')
    // Listening while busy, every turn after it is flushed too, each once.
    const b: ReturnType<typeof rig> = rig({ hooks: { onLevel: () => b.live.flush() } })
    await b.live.start()
    await b.ask()
    expect(b.said.length).toBeGreaterThanOrEqual(1)
    expect(b.said.length).toBeLessThanOrEqual(b.phases.filter(p => p === 'hearing').length)
  })
  test('start() from inside onPhase(off) gives a whole new session', async () => {
    let again = true
    const r: ReturnType<typeof rig> = rig({ hooks: { onPhase: p => { if (p === 'off' && again) { again = false; void r.live.start() } } } })
    await r.live.start(); await r.ask()
    r.turns[0]!.turn.speaking()
    r.live.stop(); await flush()
    expect(r.live.phase).toBe('listening')
    expect(r.mic.tracks.map(t => t.stopped)).toEqual([true, false])
    expect(alive(r)).toBe(1)
    expect(r.metering).toBe(true)
    await r.ask()
    expect(r.said.length).toBe(2)
  })
  test('a hook that throws does not leave the mic open or the loop stuck', async () => {
    const bang = () => { throw new Error('a bug in the page') }
    const r = rig({ hooks: { onPhase: bang, onLevel: bang, stopSpeech: bang } })
    await r.live.start(); await r.ask()
    expect(r.live.phase).toBe('busy')
    r.turns[0]!.done(); await flush()
    expect(r.live.phase).toBe('listening')
    r.live.stop()
    closed(r)
  })

  // ---- starting

  test('a second start() while it is on opens nothing', async () => {
    const r = rig()
    await Promise.all([r.live.start(), r.live.start()])
    await r.live.start()
    expect(r.mic.tracks.length).toBe(1)
    expect(alive(r)).toBe(1)
    await r.sound(ROOM, 100)
    await r.live.start()
    expect(r.phases).toEqual(['opening', 'listening'])
  })
  test('a meter that cannot start ends it with a reason and what went wrong', async () => {
    const r = rig({ deps: { meter: () => { throw Object.assign(new Error('different sample-rate'), { name: 'NotSupportedError' }) } } })
    await r.live.start()
    expect(r.why).toBe('error')
    expect(r.detail).toBe('NotSupportedError: different sample-rate')
    closed(r)
    const no = rig({ deny: 'NotFoundError' })
    await no.live.start()
    expect(no.why).toBe('mic-blocked')
    expect(no.detail).toContain('NotFoundError')
  })
  test('a hidden page gives the mic back by itself, unless told not to', async () => {
    for (const keepWhenHidden of [false, true]) {
      let hidden: (() => void) | null = null
      const deps = { onHidden: (fn: () => void) => { hidden = fn; return () => { hidden = null } } }
      const r = rig({ deps, options: { keepWhenHidden } })
      await r.live.start()
      await r.sound(ROOM, 300)
      if (keepWhenHidden) { expect(hidden).toBeNull(); expect(r.live.phase).toBe('listening'); continue }
      hidden!()
      expect(r.why).toBe('hidden')
      closed(r)
      expect(hidden).toBeNull()
      // Hidden while the permission prompt is up.
      const p = rig({ deps })
      p.mic.holdPrompt()
      const done = p.live.start()
      hidden!()
      p.mic.grant(); await done
      closed(p)
    }
  })
  test('the meter is told when the mic is handed back', async () => {
    let off = 0
    const r = rig({ deps: { meterOff: () => { off++ } } })
    await r.live.start()
    await r.ask()
    expect(off).toBe(0)
    r.live.stop()
    expect(off).toBe(1)
  })

  // ---- one recorder, one clip, one turn

  test('a clip that arrives after it ended is not sent', async () => {
    const r = rig()
    await r.live.start()
    await r.steps(speech(VOICE, 900))
    r.live.flush()
    r.live.stop()
    await flush()
    expect(r.said.length).toBe(0)
    closed(r)
  })
  test('the recorder that was about to take over goes when the turn is handed over', async () => {
    const r = rig()
    await r.live.start()
    await r.sound(ROOM, ROLL_MS + OVERLAP_MS / 2)
    expect(alive(r)).toBe(2)
    await r.steps(speech(VOICE, 600))
    r.live.flush(); await flush()
    expect(alive(r)).toBe(0)
  })
  test('speaking() twice opens one recorder; after the answer it does nothing', async () => {
    const r = rig()
    await r.live.start(); await r.ask()
    r.turns[0]!.turn.speaking()
    r.turns[0]!.turn.speaking()
    expect(alive(r)).toBe(1)
    r.turns[0]!.done(); await flush()
    r.turns[0]!.turn.speaking()
    expect(r.live.phase).toBe('listening')
    expect(alive(r)).toBe(1)
  })
  test('ending it stops the sound of an answer', async () => {
    const r = rig()
    await r.live.start(); await r.ask()
    r.turns[0]!.turn.speaking()
    r.live.stop()
    expect(r.stops).toBe(1)
  })
  test('talking over an answer carries little of it along', async () => {
    for (const into of [3000, 3700, 4500]) {
      const r = rig()
      await r.live.start(); await r.ask()
      r.turns[0]!.turn.speaking()
      await r.steps(speech(-45, into))
      const from = r.clock.now()
      await r.steps(speech(-18, 900)); await r.sound(ROOM, 1200)
      expect(r.said.length).toBe(2)
      const used = r.mic.recorders.filter(x => x.stoppedAt > from + 900).sort((a, b) => a.startedAt - b.startedAt)[0]!
      expect(from - used.startedAt).toBeLessThanOrEqual(ROLL_OVER_MS + OVERLAP_MS + 100)
    }
  })
  test('busy still listens: levels flow while it thinks', async () => {
    const r = rig()
    await r.live.start(); await r.ask()
    expect(r.live.phase).toBe('busy')
    expect(r.levels[r.levels.length - 1]).not.toBeNull()
    r.live.stop()
    expect(r.levels[r.levels.length - 1]).toBeNull()
  })
  test('listenWhileBusy false: no level while busy or off', async () => {
    const r = rig({ options: { listenWhileBusy: false } })
    await r.live.start(); await r.ask()
    expect(r.levels[r.levels.length - 1]).toBeNull()
    const n = r.levels.length
    await r.sound(VOICE, 500)
    expect(r.levels.length).toBe(n)
    r.turns[0]!.done(); await flush()
    await r.sound(ROOM, 100)
    expect(r.levels[r.levels.length - 1]).not.toBeNull()
    r.live.stop()
    expect(r.levels[r.levels.length - 1]).toBeNull()
    expect(r.levels.filter(l => l === null).length).toBe(2)
  })

  // ---- barge-in rules: what is not taken is said, and real words reset the count

  test('over MAX_BARGE_INS, talking over the answer is not taken, and onIgnored says so (once per answer)', async () => {
    let ignored = 0
    const r = rig({ hooks: { onIgnored: () => { ignored++ } } })
    await r.live.start(); await r.ask()
    for (let i = 0; i < 10; i++) {
      r.lastTurn.turn.speaking()
      await r.sound(ROOM, 3000)
      await r.steps(speech(-20, 3000))
      if (at(r) === 'speaking') break
      await r.sound(ROOM, 1200)
    }
    expect([at(r), r.said.length, ignored]).toEqual(['speaking', 1 + MAX_BARGE_INS, 1])
    await r.sound(ROOM, 1200); await r.steps(speech(-20, 3000))
    expect([at(r), ignored]).toEqual(['speaking', 1]) // the same answer: said once
  })
  test('sent() resets the count: a barge-in whose words went out was somebody, not the speaker', async () => {
    let ignored = 0
    const r = rig({ hooks: { onIgnored: () => { ignored++ } } })
    await r.live.start(); await r.ask()
    for (let i = 0; i < 2 * MAX_BARGE_INS; i++) {
      r.lastTurn.turn.speaking()
      await r.sound(ROOM, 3000)
      await r.steps(speech(-20, 3000))
      expect(at(r)).toBe('hearing') // taken every time
      await r.sound(ROOM, 1200)
      r.lastTurn.turn.sent()
    }
    expect([r.said.length, ignored]).toEqual([1 + 2 * MAX_BARGE_INS, 0])
  })
  test('hold while busy: a new turn; the earlier one is passed, not aborted', async () => {
    const r = rig()
    await r.live.start(); await r.ask()
    const first = r.lastTurn.turn
    expect(r.live.hold()).toBe(true)
    await r.steps(speech(VOICE, 1500))
    expect(at(r)).toBe('hearing')
    r.live.release(); await r.sound(ROOM, TAIL_MS + 50)
    expect([r.said.length, at(r), first.signal.aborted, first.passed.aborted]).toEqual([2, 'busy', false, true])
  })
  test('hold while busy, let go at once (a tap): back to busy, the turn under way keeps the floor', async () => {
    const r = rig()
    await r.live.start(); await r.ask()
    const first = r.lastTurn.turn
    expect(r.live.hold()).toBe(true)
    r.live.release(); await r.sound(ROOM, TAIL_MS + 50)
    expect([r.said.length, at(r), first.passed.aborted]).toEqual([1, 'busy', false])
    first.speaking()
    expect(at(r)).toBe('speaking')
  })

  // ---- when a turn ends: the endpoint hook (endpoint.ts)

  test('endpoint: words that end like a sentence end the turn sooner; mid-sentence ones wait; talking on forgets it', async () => {
    const run = async (words: string, quietMs: number, later = words) => {
      let n = 0
      const r = rig({
        options: { pauseMs: END_PAUSE_MS },
        hooks: { prepare: async () => (n++ ? later : words), endpoint: w => endpointOf(w as string) },
      })
      await r.live.start()
      await r.steps(speech(VOICE, 1500))
      await r.sound(ROOM, quietMs)
      return r
    }
    // "Thank you." ends at END_PAUSE_DONE_MS, before the base pause.
    expect((await run('Thank you.', END_PAUSE_DONE_MS + 100)).said.length).toBe(1)
    // Unknown words wait for the base pause.
    expect((await run('hmm hello there', END_PAUSE_DONE_MS + 100)).said.length).toBe(0)
    expect((await run('hmm hello there', END_PAUSE_MS + 100)).said.length).toBe(1)
    // "I'm just going to" waits for END_PAUSE_OPEN_MS: a thinking pause does not end it.
    const open = await run("I'm just going to", END_PAUSE_MS + 300)
    expect([open.said.length, at(open)]).toEqual([0, 'hearing'])
    await open.sound(ROOM, END_PAUSE_OPEN_MS - END_PAUSE_MS)
    expect(open.said.length).toBe(1)
    // Talking on after an open end: what the words so far say is chosen again ("…the weather.": done).
    const on = await run('You have a question about', END_PAUSE_MS + 300, 'You have a question about the weather.')
    await on.steps(speech(VOICE, 800))
    expect(at(on)).toBe('hearing')
    await on.sound(ROOM, END_PAUSE_DONE_MS + 100)
    expect(on.said.length).toBe(1)
  })

  // ---- it cannot run for ever on nothing

  test('it cannot hold a conversation with itself', async () => {
    const r = rig()
    await r.live.start(); await r.ask()
    // An answer so loud and so late that it passes for somebody talking over it.
    for (let i = 0; i < 10; i++) {
      r.lastTurn.turn.speaking()
      await r.sound(ROOM, 3000)
      await r.steps(speech(-20, 3000))
      if (at(r) === 'speaking') break
      await r.sound(ROOM, 1200)
    }
    expect(r.live.phase).toBe('speaking')
    expect(r.said.length).toBe(1 + MAX_BARGE_INS)
    // Played to its end; the next question somebody asks may be talked over again.
    r.lastTurn.done(); await flush()
    await r.ask()
    r.lastTurn.turn.speaking()
    await r.sound(-45, 1500)
    await r.steps(speech(-18, 900))
    expect(r.live.phase).toBe('hearing')
  })
  test('interrupted by next to nothing after a long answer: it listens, it does not go idle', async () => {
    const r = rig({ options: { idleOffMs: 10_000 } })
    await r.live.start(); await r.ask()
    r.turns[0]!.turn.speaking()
    await r.steps(speech(-45, 15_000))
    await r.steps([[-18, 132], [-28, 66], [-18, 231], [ROOM, 3000]])
    expect(r.stops).toBe(1)
    expect(r.said.length).toBe(1)
    expect(r.live.phase).toBe('listening')
  })
  test('talking over can be switched off', async () => {
    const r = rig({ options: { maxBargeIns: 0 } })
    await r.live.start(); await r.ask()
    r.turns[0]!.turn.speaking()
    await r.sound(-45, 1500)
    await r.steps(speech(-18, 3000))
    expect(r.live.phase).toBe('speaking')
    expect(r.stops).toBe(0)
  })
  test('Open mic: the turn cap is five minutes, not thirty seconds; a ramble with breaths is one turn', async () => {
    expect(TURN_DEFAULTS.maxTurnMs).toBe(300_000)
    const r = rig()
    await r.live.start()
    // Two minutes of talk with a breath (400 ms, under the 900 ms pause) every few seconds.
    for (let i = 0; i < 40; i++) { await r.steps(speech(-20, 3000)); await r.sound(ROOM, 400) }
    expect(r.said.length).toBe(0)
    expect(r.live.phase).toBe('hearing')
    await r.sound(ROOM, 1500) // the pause ends it
    expect(r.said.length).toBe(1)
  })
  test('Open mic: a turn that reaches the cap is sent with what was said (nothing is dropped), and the next turn still works', async () => {
    const r = rig({ options: { maxTurnMs: 20_000 } })
    await r.live.start()
    for (let i = 0; i < 7; i++) { await r.steps(speech(-20, 3000)); await r.sound(ROOM, 400) }
    expect(r.said.length).toBe(1) // cut at 20 s and handed over, not lost
    await r.sound(ROOM, 1500)
    expect(r.said.length).toBe(2) // what was said after the cut, while it thought, is not lost either
    for (const t of r.turns) t.done()
    await flush()
    await r.sound(ROOM, 1500)
    await r.steps(speech(-20, 2000)); await r.sound(ROOM, 1500)
    expect(r.said.length).toBe(3) // and it listens on: a pause after the cap starts the count again
  })
  test('a room that never pauses is not sent for ever', async () => {
    const r = rig({ options: { maxTurnMs: 5000 } })
    await r.live.start()
    for (let i = 0; i < 20 && r.live.phase !== 'off'; i++) {
      await r.steps(speech(-20, 5500))
      r.lastTurn?.done(); await flush()
    }
    expect(r.why).toBe('noisy')
    expect(r.said.length).toBe(MAX_CAPS - 1)
    closed(r)
  })
  test('a pause starts that count again', async () => {
    const r = rig({ options: { maxTurnMs: 5000 } })
    await r.live.start()
    for (let i = 0; i < 4; i++) {
      await r.steps(speech(-20, 5500)); r.lastTurn.done(); await flush()
      await r.sound(ROOM, 1500)
      await r.ask(); r.lastTurn.done(); await flush()
    }
    expect(r.live.phase).toBe('listening')
  })
  test('five minutes beside a loud steady noise send nothing', async () => {
    for (const db of [-44, -31, -22]) {
      const r = rig()
      await r.live.start()
      await r.steps(noise(db, 300_000))
      expect(r.said.length).toBe(0)
      expect(r.why).toBe('idle')
      closed(r)
    }
  })
  test('coughs and bumps do not keep the mic open', async () => {
    const r = rig({ options: { idleOffMs: 10_000 } })
    await r.live.start()
    for (let i = 0; i < 4; i++) { await r.sound(ROOM, 2500); await r.sound(VOICE, 190) }
    await r.sound(ROOM, 2000)
    expect(r.why).toBe('idle')
  })
})

describe('live: mute the microphone', () => {
  const muteRig = (o: Parameters<typeof rig>[0] = {}) => {
    const mutes: [boolean, boolean][] = []
    const r = rig({ ...o, hooks: { ...o.hooks, onMute: (m: boolean, d: boolean) => { mutes.push([m, d]) } } })
    return Object.assign(r, { mutes })
  }
  test('muted, nothing counts: no turn starts, nothing is sent, nothing records', async () => {
    const r = muteRig()
    await r.live.start()
    await r.sound(ROOM, 300)
    expect(r.live.mute(true)).toBe(true)
    expect(r.live.muted).toBe(true)
    expect(alive(r)).toBe(0)
    await r.steps(speech(VOICE, 2000)); await r.sound(ROOM, 2000)
    expect(r.said.length).toBe(0)
    expect(r.live.phase).toBe('listening')
    expect(r.phases).toEqual(['opening', 'listening'])
    expect(alive(r)).toBe(0)
    expect(r.mutes).toEqual([[true, false]])
  })
  test('the mic stream stays open and is only disabled, so unmuting is instant', async () => {
    const r = muteRig()
    await r.live.start()
    r.live.mute(true)
    expect(r.mic.tracks.map(t => [t.stopped, t.enabled])).toEqual([[false, false]])
    expect(r.metering).toBe(true)
    r.live.mute(false)
    expect(r.mic.tracks.map(t => [t.stopped, t.enabled])).toEqual([[false, true]])
    expect(r.mic.tracks.length).toBe(1) // no second getUserMedia
  })
  test('unmuting resumes cleanly: a new sentence is heard and the muted audio left nothing behind', async () => {
    const r = muteRig()
    await r.live.start()
    r.live.mute(true)
    await r.steps(speech(VOICE, 1500))
    r.live.mute(false)
    expect(alive(r)).toBe(1) // listening again, at once
    expect(r.live.phase).toBe('listening')
    await r.sound(ROOM, 300)
    await r.steps(speech(VOICE, 900)); await r.sound(ROOM, 1200)
    expect(r.said.length).toBe(1)
    expect(r.mutes).toEqual([[true, false], [false, false]])
  })
  test('a sentence under way is dropped, never sent', async () => {
    const r = muteRig()
    await r.live.start()
    await r.sound(ROOM, 300)
    await r.steps(speech(VOICE, 900))
    expect(r.live.phase).toBe('hearing')
    r.live.mute(true)
    expect(r.live.phase).toBe('listening')
    expect(r.mutes).toEqual([[true, true]])
    await r.steps(speech(VOICE, 900)); await r.sound(ROOM, 2500)
    expect(r.said.length).toBe(0)
    r.live.mute(false)
    await r.sound(ROOM, 2500)
    expect(r.said.length).toBe(0) // the dropped words do not come back
  })
  test('a sentence that has just ended, waiting for the pause to be sure, is dropped too', async () => {
    const r = muteRig()
    await r.live.start()
    await r.steps(speech(VOICE, 900)); await r.sound(ROOM, 300)
    r.live.mute(true)
    await r.sound(ROOM, 3000)
    expect(r.said.length).toBe(0)
  })
  test('what was already handed over is answered as before, and the bot speaks while muted', async () => {
    const r = muteRig()
    await r.live.start()
    await r.ask()
    expect(r.said.length).toBe(1)
    r.live.mute(true)
    expect(r.live.phase).toBe('busy')
    expect(r.turns[0]!.turn.signal.aborted).toBe(false)
    r.turns[0]!.turn.speaking()
    expect(r.live.phase).toBe('speaking')
    expect(alive(r)).toBe(0) // not even a barge-in recorder
    await r.steps(speech(-18, 2000)) // somebody talking over it, muted: not heard
    expect(r.stops).toBe(0)
    expect(r.live.phase).toBe('speaking')
    r.turns[0]!.done(); await flush()
    expect(r.live.phase).toBe('listening')
    expect(alive(r)).toBe(0) // still muted: nothing records
    r.live.mute(false)
    expect(alive(r)).toBe(1)
  })
  test('a bot line the page says on its own is spoken while muted', async () => {
    const r = muteRig()
    await r.live.start()
    await r.sound(ROOM, 300)
    r.live.mute(true)
    let spoke = false
    expect(r.live.say(async turn => { turn.speaking(); spoke = true })).toBe(true)
    await flush()
    expect(spoke).toBe(true)
    expect(r.live.phase).toBe('listening')
    expect(alive(r)).toBe(0)
  })
  test('unmuting while the bot is speaking lets them talk over it again', async () => {
    const r = muteRig()
    await r.live.start()
    await r.ask()
    r.live.mute(true)
    r.turns[0]!.turn.speaking()
    r.live.mute(false)
    expect(alive(r)).toBe(1)
    await r.sound(-45, 1500)
    await r.steps(speech(-18, 900))
    expect(r.stops).toBe(1)
    expect(r.live.phase).toBe('hearing')
  })
  test('toggle: no argument flips it; the same value twice changes nothing and says nothing', async () => {
    const r = muteRig()
    await r.live.start()
    expect(r.live.mute()).toBe(true)
    expect(r.live.mute()).toBe(false)
    expect(r.live.mute(false)).toBe(false)
    expect(r.live.mute(true)).toBe(true)
    expect(r.live.mute(true)).toBe(true)
    expect(r.mutes).toEqual([[true, false], [false, false], [true, false]])
  })
  test('off: mute does nothing and says false', async () => {
    const r = muteRig()
    expect(r.live.mute(true)).toBe(false)
    expect(r.live.muted).toBe(false)
    expect(r.mutes).toEqual([])
  })
  test('muted time is not silence: Live does not end as idle while muted, and the idle clock starts again on unmute', async () => {
    const r = muteRig({ options: { idleOffMs: 10_000 } })
    await r.live.start()
    await r.sound(ROOM, 5000)
    r.live.mute(true)
    await r.sound(ROOM, 30_000)
    expect(r.live.phase).toBe('listening')
    r.live.mute(false)
    await r.sound(ROOM, 9000)
    expect(r.live.phase).toBe('listening') // not 10 s since the unmute
    await r.sound(ROOM, 1500)
    expect(r.why).toBe('idle')
    closed(r)
  })
  test('a forgotten mute does not hold the mic for ever: it ends as idle after mutedMaxMs', async () => {
    const r = muteRig({ options: { idleOffMs: 10_000, mutedMaxMs: 60_000 } })
    await r.live.start()
    r.live.mute(true)
    await r.sound(ROOM, 55_000)
    expect(r.live.phase).toBe('listening')
    await r.sound(ROOM, 8000)
    expect(r.why).toBe('idle')
    closed(r)
    expect(MUTED_MAX_MS).toBeGreaterThan(300_000)
  })
  test('mutedMaxMs Infinity (a phone call): never ends by itself', async () => {
    const r = muteRig({ options: { idleOffMs: 10_000, mutedMaxMs: Infinity } })
    await r.live.start()
    r.live.mute(true)
    await r.sound(ROOM, 3_600_000)
    expect(r.live.phase).toBe('listening')
  })
  test('stopping Live clears the mute, gives the stream back enabled, and the next Live starts unmuted', async () => {
    const r = muteRig()
    await r.live.start()
    r.live.mute(true)
    r.live.stop()
    expect(r.live.muted).toBe(false)
    expect(r.mic.tracks[0]!.enabled).toBe(true)
    expect(r.mic.tracks[0]!.stopped).toBe(true)
    await r.live.start()
    expect(r.live.muted).toBe(false)
    expect(r.mic.tracks[1]!.enabled).toBe(true)
    await r.sound(ROOM, 300)
    await r.ask()
    expect(r.said.length).toBe(1)
  })
  test('a mute pressed while the mic is still opening applies as soon as it is open', async () => {
    const r = muteRig()
    const starting = r.live.start()
    expect(r.live.mute(true)).toBe(true)
    await starting
    expect(r.mic.tracks[0]!.enabled).toBe(false)
    expect(alive(r)).toBe(0)
    await r.steps(speech(VOICE, 1500)); await r.sound(ROOM, 2000)
    expect(r.said.length).toBe(0)
  })
  test('pause and mute are independent: muting does not pause, and Live stays on while muted', async () => {
    const r = muteRig()
    await r.live.start()
    r.live.mute(true)
    expect(r.live.phase).toBe('listening')
    expect(r.stops).toBe(0)
    expect(r.phases).not.toContain('paused')
  })
})

describe('live: hold to talk inside Live (hold / release)', () => {
  const holdRig = (o: Parameters<typeof rig>[0] = {}) => {
    const log: string[] = []
    const r = rig({
      ...o,
      hooks: {
        ...o.hooks,
        onMute: (m: boolean, d: boolean) => { log.push(`mute ${m}${d ? ' discarded' : ''}`) },
        onHold: (h: boolean, how?: HoldEnd) => { log.push(h ? 'hold' : `let go ${how}`) },
      },
    })
    /** Live on, muted, the room quiet: the call screen in On the go. */
    const ready = async () => { await r.live.start(); await r.sound(ROOM, 300); r.live.mute(true); log.length = 0 }
    return Object.assign(r, { log, ready })
  }
  test('a held turn lasts exactly as long as the hold: long pauses and past maxTurnMs, one clip, sent at the release', async () => {
    const r = holdRig()
    await r.ready()
    expect(r.live.hold()).toBe(true)
    expect(r.live.muted).toBe(false)
    expect(r.live.held).toBe(true)
    expect(r.log).toEqual(['hold', 'mute false']) // the hold first: never the mic open with no hold
    expect(alive(r)).toBe(1)
    const made = r.mic.recorders.length
    // A ramble: speech, 3 s thinking (far past the 900 ms pause), speech again, past the 30 s turn cap.
    for (let i = 0; i < 9; i++) { await r.steps(speech(VOICE, 1500)); await r.sound(ROOM, 3000) }
    expect(r.said.length).toBe(0)
    expect(r.live.phase).toBe('hearing')
    expect(r.mic.recorders.length).toBe(made) // one clip from the press, never cut or rolled
    expect(r.mic.recorders[made - 1]!.stops).toBe(0)
    expect(r.live.release()).toBe(true)
    expect(r.said.length).toBe(0) // the tail first (the last word)
    await r.sound(ROOM, TAIL_MS + 50)
    expect(r.said.length).toBe(1)
    expect(r.live.phase).toBe('busy')
    expect(r.live.muted).toBe(true)
    expect(r.live.held).toBe(false)
    expect(r.mic.tracks[0]!.enabled).toBe(false)
    expect(r.log).toEqual(['hold', 'mute false', 'let go sent', 'mute true'])
    // The answer is spoken while muted, and nothing records.
    r.lastTurn.turn.speaking()
    expect(r.live.phase).toBe('speaking')
    expect(alive(r)).toBe(0)
    r.lastTurn.done(); await flush()
    expect(r.live.phase).toBe('listening')
    expect(alive(r)).toBe(0)
  })
  test('let go with nothing said: nothing is sent, muted again', async () => {
    const r = holdRig()
    await r.ready()
    r.live.hold()
    await r.sound(ROOM, 2000)
    r.live.release()
    await r.sound(ROOM, TAIL_MS + 50)
    expect(r.said.length).toBe(0)
    expect(r.live.phase).toBe('listening')
    expect(r.live.muted).toBe(true)
    expect(alive(r)).toBe(0)
    expect(r.log).toEqual(['hold', 'mute false', 'let go empty', 'mute true'])
  })
  test('a tap (let go within MIN_HOLD_MS) sends nothing, at once', async () => {
    const r = holdRig()
    await r.ready()
    r.live.hold()
    await r.steps(speech(VOICE, MIN_HOLD_MS - 100))
    r.live.release()
    expect(r.live.held).toBe(false)
    expect(r.live.muted).toBe(true)
    await r.sound(ROOM, 1500)
    expect(r.said.length).toBe(0)
    expect(r.log).toEqual(['hold', 'mute false', 'let go tap', 'mute true'])
  })
  test('release(false) throws it away; mute(true) while held drops it too', async () => {
    const r = holdRig()
    await r.ready()
    r.live.hold()
    await r.steps(speech(VOICE, 1500))
    r.live.release(false)
    await r.sound(ROOM, 1500)
    expect(r.said.length).toBe(0)
    expect(r.live.muted).toBe(true)
    expect(r.log.slice(-2)).toEqual(['let go dropped', 'mute true'])
    r.log.length = 0
    r.live.hold()
    await r.steps(speech(VOICE, 1500))
    r.live.mute(true)
    await r.sound(ROOM, 1500)
    expect(r.said.length).toBe(0)
    expect(r.live.held).toBe(false)
    expect(r.log).toEqual(['hold', 'mute false', 'let go dropped', 'mute true discarded'])
  })
  test('pressed again during the tail: the same turn goes on, one clip', async () => {
    const r = holdRig()
    await r.ready()
    r.live.hold()
    await r.steps(speech(VOICE, 1500))
    r.live.release()
    await r.sound(ROOM, TAIL_MS - 150)
    expect(r.live.hold()).toBe(true)
    await r.steps(speech(VOICE, 1500))
    r.live.release()
    await r.sound(ROOM, TAIL_MS + 50)
    expect(r.said.length).toBe(1)
    expect(r.log).toEqual(['hold', 'mute false', 'let go sent', 'mute true'])
  })
  test('holding while the bot speaks talks over it (not counted against maxBargeIns); refused while busy if it does not listen then', async () => {
    const r = holdRig({ options: { maxBargeIns: 0, listenWhileBusy: false } })
    await r.ready()
    r.live.hold(); await r.steps(speech(VOICE, 1500)); r.live.release(); await r.sound(ROOM, TAIL_MS + 50)
    expect(r.live.phase).toBe('busy')
    expect(r.live.hold()).toBe(false) // listenWhileBusy false: busy is deaf
    expect(r.live.muted).toBe(true)
    const first = r.lastTurn
    first.turn.speaking()
    const stops = r.stops
    expect(r.live.hold()).toBe(true)
    expect(first.turn.signal.aborted).toBe(true)
    expect(r.stops).toBe(stops + 1)
    expect(r.live.phase).toBe('listening')
    await r.steps(speech(VOICE, 1500)); r.live.release(); await r.sound(ROOM, TAIL_MS + 50)
    expect(r.said.length).toBe(2)
  })
  test('held for holdMaxMs: what was said is sent ("cap"), and it is muted again', async () => {
    const r = holdRig({ options: { holdMaxMs: 10_000 } })
    await r.ready()
    r.live.hold()
    await r.steps(speech(VOICE, 3000)); await r.sound(ROOM, 7200)
    expect(r.said.length).toBe(1)
    expect(r.live.muted).toBe(true)
    expect(r.log).toEqual(['hold', 'mute false', 'let go cap', 'mute true'])
    expect(r.live.release()).toBe(false) // the finger lifting later: nothing held
    expect(HOLD_MAX_MS).toBeGreaterThanOrEqual(120_000)
  })
  test('On the go: a 14 minute ramble with long pauses is not cut; at 15 minutes it is sent by itself, with what was said', async () => {
    expect(HOLD_MAX_MS).toBe(15 * 60_000)
    const r = holdRig()
    await r.ready()
    r.live.hold()
    for (let i = 0; i < 14 * 12; i++) { await r.steps(speech(VOICE, 1500)); await r.sound(ROOM, 3500) } // 14 minutes
    expect(r.said.length).toBe(0)
    expect(r.live.held).toBe(true)
    for (let i = 0; i < 12 && r.said.length === 0; i++) { await r.steps(speech(VOICE, 1500)); await r.sound(ROOM, 3500) }
    expect(r.said.length).toBe(1)
    expect(r.log).toContain('let go cap')
  })
  test('in Open mic (not muted) a hold works the same and leaves the mic open after', async () => {
    const r = holdRig()
    await r.live.start(); await r.sound(ROOM, 300)
    r.live.hold()
    await r.steps(speech(VOICE, 1000)); await r.sound(ROOM, 2500) // a pause that would end an open-mic turn
    expect(r.said.length).toBe(0)
    r.live.release(); await r.sound(ROOM, TAIL_MS + 50)
    expect(r.said.length).toBe(1)
    expect(r.live.muted).toBe(false)
    expect(r.log).toEqual(['hold', 'let go sent'])
  })
  test('refused while off or paused; stop() while held ends it cleanly', async () => {
    const r = holdRig()
    expect(r.live.hold()).toBe(false)
    await r.ready()
    r.live.pause()
    expect(r.live.hold()).toBe(false)
    r.live.resume()
    r.live.hold()
    await r.steps(speech(VOICE, 1000))
    r.live.stop()
    await flush()
    closed(r)
    expect(r.live.held).toBe(false)
    expect(r.said.length).toBe(0)
  })
})

describe('live: latched (release({ latch }) / latch()): one button, both a mute/unmute and push-to-talk', () => {
  const latchRig = (o: Parameters<typeof rig>[0] = {}) => {
    const log: string[] = []
    const r = rig({
      ...o,
      hooks: {
        ...o.hooks,
        onMute: (m: boolean, d: boolean) => { log.push(`mute ${m}${d ? ' discarded' : ''}`) },
        onHold: (h: boolean, how?: HoldEnd) => { log.push(h ? 'hold' : `let go ${how}`) },
        onLatch: () => { log.push('latched') },
      },
    })
    /** Live on, muted, the room quiet: the call screen in On the go. */
    const ready = async () => { await r.live.start(); await r.sound(ROOM, 300); r.live.mute(true); log.length = 0 }
    return Object.assign(r, { log, ready })
  }
  test('a tap with latch: the mic opened at the press stays open, no pause ends the turn, the next tap sends it at once (after the tail)', async () => {
    const r = latchRig()
    await r.ready()
    expect(r.live.hold()).toBe(true) // the press: open at once, no waiting to see if it is a tap
    expect(r.live.muted).toBe(false)
    await r.sound(ROOM, MIN_HOLD_MS - 100)
    expect(r.live.release(true, true)).toBe(true)
    expect(r.live.held).toBe(true)
    expect(r.live.latched).toBe(true)
    expect(r.live.muted).toBe(false)
    expect(r.log).toEqual(['hold', 'mute false', 'latched'])
    // A ramble with long pauses, past maxTurnMs: nothing ends it.
    for (let i = 0; i < 9; i++) { await r.steps(speech(VOICE, 1500)); await r.sound(ROOM, 3000) }
    expect(r.said.length).toBe(0)
    expect(r.live.phase).toBe('hearing')
    // The next tap: pressed and let go at once. Never a tap that sends nothing: it sends.
    expect(r.live.hold()).toBe(true)
    expect(r.live.release(true, true)).toBe(true)
    await r.sound(ROOM, TAIL_MS + 50)
    expect(r.said.length).toBe(1)
    expect(r.live.held).toBe(false)
    expect(r.live.latched).toBe(false)
    expect(r.live.muted).toBe(true)
    expect(r.log).toEqual(['hold', 'mute false', 'latched', 'let go sent', 'mute true'])
  })
  test('a press longer than MIN_HOLD_MS is a hold, latch or not: let go sends', async () => {
    const r = latchRig()
    await r.ready()
    r.live.hold()
    await r.steps(speech(VOICE, 1500))
    r.live.release(true, true)
    expect(r.live.latched).toBe(false)
    await r.sound(ROOM, TAIL_MS + 50)
    expect(r.said.length).toBe(1)
    expect(r.log).toEqual(['hold', 'mute false', 'let go sent', 'mute true'])
  })
  test('latched with nothing said, then tapped off: nothing sent ("empty"), muted again', async () => {
    const r = latchRig()
    await r.ready()
    r.live.hold(); r.live.release(true, true)
    await r.sound(ROOM, 4000)
    r.live.hold(); r.live.release(true, true)
    await r.sound(ROOM, TAIL_MS + 50)
    expect(r.said.length).toBe(0)
    expect(r.live.muted).toBe(true)
    expect(r.log).toEqual(['hold', 'mute false', 'latched', 'let go empty', 'mute true'])
  })
  test('latch() opens a latched turn with no press; on a hold already on it latches that one; release(false) drops it', async () => {
    const r = latchRig()
    await r.ready()
    expect(r.live.latch()).toBe(true)
    expect(r.live.latched).toBe(true)
    expect(r.live.muted).toBe(false)
    expect(r.log).toEqual(['hold', 'mute false', 'latched'])
    expect(r.live.latch()).toBe(true) // already latched: nothing new
    expect(r.log.length).toBe(3)
    await r.steps(speech(VOICE, 1500))
    r.live.release(false)
    await r.sound(ROOM, 1500)
    expect(r.said.length).toBe(0)
    expect(r.live.latched).toBe(false)
    expect(r.log.slice(-2)).toEqual(['let go dropped', 'mute true'])
    r.log.length = 0
    r.live.hold(); await r.steps(speech(VOICE, 1500))
    expect(r.live.latch()).toBe(true) // a finger on it: the same turn, latched
    expect(r.log).toEqual(['hold', 'mute false', 'latched'])
    r.live.release(); await r.sound(ROOM, TAIL_MS + 50)
    expect(r.said.length).toBe(1)
  })
  test('latched: the hard cap still sends it ("cap"); mute(true) drops it (the page sends instead, see the call screen)', async () => {
    const r = latchRig({ options: { holdMaxMs: 10_000 } })
    await r.ready()
    r.live.latch()
    await r.steps(speech(VOICE, 3000)); await r.sound(ROOM, 7200)
    expect(r.said.length).toBe(1)
    expect(r.live.latched).toBe(false)
    expect(r.log).toEqual(['hold', 'mute false', 'latched', 'let go cap', 'mute true'])
    r.lastTurn.done(); await flush()
    r.log.length = 0
    r.live.latch()
    await r.steps(speech(VOICE, 1500))
    r.live.mute(true)
    expect(r.live.latched).toBe(false)
    expect(r.log).toEqual(['hold', 'mute false', 'latched', 'let go dropped', 'mute true discarded'])
  })
  test('a tap while the bot speaks talks over it and latches; refused while busy if it does not listen then, latch() too', async () => {
    const r = latchRig({ options: { listenWhileBusy: false } })
    await r.ready()
    r.live.latch(); await r.steps(speech(VOICE, 1500)); r.live.release(); await r.sound(ROOM, TAIL_MS + 50)
    expect(r.live.phase).toBe('busy')
    expect(r.live.hold()).toBe(false)
    expect(r.live.latch()).toBe(false)
    expect(r.live.latched).toBe(false)
    const first = r.lastTurn
    first.turn.speaking()
    expect(r.live.hold()).toBe(true)
    expect(first.turn.signal.aborted).toBe(true)
    r.live.release(true, true)
    expect(r.live.latched).toBe(true)
    expect(r.live.phase).toBe('listening')
    await r.steps(speech(VOICE, 1500)); await r.sound(ROOM, 2500)
    r.live.hold(); r.live.release(true, true); await r.sound(ROOM, TAIL_MS + 50)
    expect(r.said.length).toBe(2)
  })
  test('stop() while latched ends it cleanly', async () => {
    const r = latchRig()
    await r.ready()
    r.live.latch()
    r.live.stop(); await flush()
    closed(r)
    expect(r.live.latched).toBe(false)
    expect(r.live.held).toBe(false)
  })
})

describe('live: mute through the talk SDK', () => {
  const sdkRig = (profile: 'owner' | 'app' = 'owner') => {
    const clock = fakeClock()
    const mic = fakeMic(clock, { asyncStop: true })
    let feed: ((db: number) => void) | null = null
    const { sdk, host } = createPageSDK({
      profile, bot: 'demo', kv: memoryKV(), transport: fakeTransport().t, speech: fakeSpeech().out,
      recorder: { ...mic.deps, meter: (_s, fn) => { feed = fn; return () => { feed = null } } },
      mic: true, secure: true, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    })
    const sound = async (db: number, ms: number) => { for (let t = 0; t < ms; t += LEVEL_EVERY_MS) { clock.advance(LEVEL_EVERY_MS); feed?.(db); await flush(3) } }
    return { sdk, host, mic, sound }
  }
  test('live.mute(): the state and the live event say it; omitted toggles; off answers false; stop clears it', async () => {
    const r = sdkRig()
    const events: boolean[] = []
    r.sdk.on('live', l => events.push(l.micMuted))
    expect(await r.sdk.live.mute(true)).toBe(false)
    expect(r.sdk.getState().live.micMuted).toBe(false)
    await r.sdk.live.start(); await flush()
    await r.sound(ROOM, 300)
    expect(await r.sdk.live.mute(true)).toBe(true)
    expect(r.sdk.getState().live).toMatchObject({ on: true, micMuted: true, phase: 'listening' })
    await r.sound(VOICE, 1500); await r.sound(ROOM, 1500)
    expect(r.sdk.getState().live).toMatchObject({ micMuted: true, phase: 'listening', note: null })
    expect(await r.sdk.live.mute()).toBe(false)
    expect(r.sdk.getState().live.micMuted).toBe(false)
    expect(await r.sdk.live.mute()).toBe(true)
    await r.sdk.live.stop()
    expect(r.sdk.getState().live).toMatchObject({ on: false, micMuted: false })
    expect(events).toContain(true)
    expect(events.at(-1)).toBe(false)
    await r.sdk.live.start(); await flush()
    expect(r.sdk.getState().live.micMuted).toBe(false)
    r.host.dispose()
  })
  test('live.hold() / release(): held, heldUntil and holdEnd in the state, and the mic never reads open without a hold', async () => {
    const r = sdkRig()
    expect(await r.sdk.live.hold()).toBe(false) // off
    await r.sdk.live.start(); await flush()
    await r.sound(ROOM, 300)
    await r.sdk.live.mute(true)
    const seen: string[] = []
    r.sdk.on('live', l => seen.push(`${l.held ? 'held' : '-'} ${l.micMuted ? 'muted' : 'open'}`))
    const t0 = r.mic.deps.now()
    expect(await r.sdk.live.hold()).toBe(true)
    expect(r.sdk.getState().live).toMatchObject({ held: true, micMuted: false, holdEnd: null, heldUntil: t0 + HOLD_MAX_MS })
    await r.sound(VOICE, 1500); await r.sound(ROOM, 2000)
    expect(await r.sdk.live.release()).toBe(true)
    await r.sound(ROOM, TAIL_MS + 50)
    expect(r.sdk.getState().live).toMatchObject({ held: false, heldUntil: null, holdEnd: 'sent', micMuted: true })
    expect(seen).not.toContain('- open')
    expect(await r.sdk.live.release()).toBe(false)
    await expect(r.sdk.live.release({ send: 'no' } as unknown as { send: boolean })).rejects.toThrow('release takes')
    await r.sdk.live.stop()
    expect(r.sdk.getState().live).toMatchObject({ held: false, heldUntil: null, holdEnd: null })
    r.host.dispose()
  })
  test('live.release({ latch }) and live.latch(): `latched` in the state, the mic open exactly while held', async () => {
    const r = sdkRig()
    expect(await r.sdk.live.latch()).toBe(false) // off
    await r.sdk.live.start(); await flush()
    await r.sound(ROOM, 300)
    await r.sdk.live.mute(true)
    expect(await r.sdk.live.hold()).toBe(true)
    expect(r.sdk.getState().live).toMatchObject({ held: true, latched: false })
    expect(await r.sdk.live.release({ latch: true })).toBe(true)
    expect(r.sdk.getState().live).toMatchObject({ held: true, latched: true, micMuted: false })
    await r.sound(VOICE, 1500); await r.sound(ROOM, 2500)
    expect(await r.sdk.live.release({ latch: true })).toBe(true) // never a tap once latched
    await r.sound(ROOM, TAIL_MS + 50)
    expect(r.sdk.getState().live).toMatchObject({ held: false, latched: false, holdEnd: 'sent', micMuted: true })
    await expect(r.sdk.live.release({ latch: 'yes' } as unknown as { latch: boolean })).rejects.toThrow('release takes')
    await r.sdk.live.stop()
    expect(r.sdk.getState().live).toMatchObject({ held: false, latched: false })
    r.host.dispose()
  })
  test('live.mute() takes a boolean or nothing', async () => {
    const r = sdkRig()
    await expect(r.sdk.live.mute('yes' as unknown as boolean)).rejects.toThrow('mute takes true, false or nothing')
    r.host.dispose()
  })
})

describe('push-to-talk level', () => {
  test('levels while recording, null when it ends, none when the meter fails', async () => {
    const clock = fakeClock()
    const mic = fakeMic(clock)
    let feed: ((db: number) => void) | null = null
    const got: (Level | null)[] = []
    const hooks = { maxRecordMs: null, onPhase: () => {}, onAudio: () => {}, onLevel: (l: Level | null) => got.push(l) }
    const rec = createRecorder({ ...mic.deps, meter: (_s, fn) => { feed = fn; return () => { feed = null } } }, hooks)
    rec.press(); await flush()
    feed!(VOICE)
    expect(got[0]!.heard).toBe(true)
    clock.advance(800); rec.release(); clock.advance(400)
    expect(got[got.length - 1]).toBeNull()
    expect(feed).toBeNull()
    const sent: Blob[] = []
    const bad = createRecorder({ ...mic.deps, meter: () => { throw new Error('no audio context') } }, { ...hooks, onAudio: b => sent.push(b) })
    bad.press(); await flush(); clock.advance(800); bad.release(); clock.advance(400)
    expect(sent.length).toBe(1)
  })
  /** A metered recorder whose meter keeps talking after it was stopped. */
  function ptt(hooks: Partial<Parameters<typeof createRecorder>[1]> = {}, o: Parameters<typeof fakeMic>[1] = {}) {
    const clock = fakeClock()
    const mic = fakeMic(clock, o)
    const feeds: ((db: number) => void)[] = []
    const got: (Level | null)[] = []
    const phases: string[] = []
    const audio: Blob[] = []
    let off = 0
    const rec = createRecorder({ ...mic.deps, meter: (_s, fn) => { feeds.push(fn); return () => {} }, meterOff: () => { off++ } }, {
      maxRecordMs: null, onPhase: p => phases.push(p), onAudio: b => audio.push(b), onLevel: l => got.push(l), ...hooks,
    })
    return { clock, mic, feeds, got, phases, audio, rec, get off() { return off } }
  }
  test('a meter that reports after its take is over is not heard', async () => {
    const r = ptt()
    r.rec.press(); await flush()
    r.clock.advance(800); r.rec.release(); r.clock.advance(400)
    const n = r.got.length
    r.feeds[0]!(VOICE)
    expect(r.got.length).toBe(n)
    r.rec.press()
    r.feeds[0]!(VOICE) // the old one, during the next take
    expect(r.got.length).toBe(n)
  })
  test('nobody wants the level: no meter, until somebody does', async () => {
    let wanted = false
    const r = ptt({ wantsLevel: () => wanted })
    r.rec.press(); await flush()
    r.rec.startMeter()
    expect(r.feeds.length).toBe(0)
    wanted = true
    r.rec.startMeter()
    r.rec.startMeter()
    expect(r.feeds.length).toBe(1)
    r.feeds[0]!(VOICE)
    expect(r.got.length).toBe(1)
    r.clock.advance(800); r.rec.release(); r.clock.advance(400)
    expect(r.got[1]).toBeNull()
    r.rec.startMeter()
    expect(r.feeds.length).toBe(1)
  })
  test('the meter is let go with the warm mic, not before', async () => {
    const r = ptt()
    r.rec.press(); await flush()
    r.clock.advance(800); r.rec.release(); r.clock.advance(400)
    expect(r.off).toBe(0)
    r.clock.advance(RELEASE_MIC_AFTER_MS)
    expect(r.off).toBe(1)
  })
  test('press() from inside onLevel(null) is a new take', async () => {
    for (const how of ['send', 'cancel', 'tap'] as const) {
      let again = true
      const r: ReturnType<typeof ptt> = ptt({ onLevel: l => { if (l === null && again) { again = false; r.rec.press() } } })
      r.rec.press(); await flush()
      r.clock.advance(how === 'tap' ? 100 : 800)
      if (how === 'cancel') r.rec.cancel(); else r.rec.release()
      r.clock.advance(400); await flush()
      expect(r.audio.length).toBe(how === 'send' ? 1 : 0)
      expect(r.rec.holding).toBe(true)
      expect(r.mic.recorders.map(x => x.state)).toEqual(['inactive', 'recording'])
      expect(r.phases.slice(r.phases.lastIndexOf('starting'))).toEqual(['starting', 'recording'])
      r.clock.advance(800); r.rec.release(); r.clock.advance(400)
      expect(r.audio.length).toBe(how === 'send' ? 2 : 1)
      r.clock.advance(RELEASE_MIC_AFTER_MS)
      expect(r.mic.tracks.every(t => t.stopped)).toBe(true)
    }
  })
  test('press() from inside onLevel(null) while the page is being hidden or closed opens nothing', async () => {
    for (const how of ['hide', 'dispose'] as const) {
      const r: ReturnType<typeof ptt> = ptt({ onLevel: l => { if (l === null) r.rec.press() } })
      r.rec.press(); await flush(); r.clock.advance(800)
      r.rec[how](); await flush()
      expect(r.rec.recording).toBe(false)
      expect(r.rec.holding).toBe(false)
      expect(r.mic.tracks.every(t => t.stopped)).toBe(true)
      expect(r.phases[r.phases.length - 1]).not.toBe('starting')
    }
  })
  test("the talk SDK meters only for a 'level' listener, and passes it on", async () => {
    const clock = fakeClock()
    const mic = fakeMic(clock)
    let meters = 0
    let feed: ((db: number) => void) | null = null
    const { sdk, host } = createPageSDK({
      profile: 'owner', bot: 'demo', kv: memoryKV(), transport: fakeTransport().t, speech: fakeSpeech().out,
      recorder: { ...mic.deps, meter: (_s, fn) => { meters++; feed = fn; return () => { feed = null } } },
      mic: true, secure: true, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    })
    await sdk.talk.start(); await flush()
    expect(meters).toBe(0)
    const got: (Level | null)[] = []
    const stop = sdk.on('level', l => got.push(l)) // a page that draws its meter once it sees "Listening"
    expect(meters).toBe(1)
    feed!(VOICE)
    expect(got[0]!.heard).toBe(true)
    await sdk.talk.cancel()
    expect(got[1]).toBeNull()
    expect(feed).toBeNull()
    stop()
    await sdk.talk.start(); await flush()
    expect(meters).toBe(1)
    host.dispose()
  })
})

describe('call clock', () => {
  test('callClock: m:ss, h:mm:ss from an hour, whole seconds rounded down, bad input is 0:00', () => {
    expect([0, 999, 1000, 59_999, 60_000, 252_000, 599_000, 3_599_999, 3_600_000, 3_729_000, 36_000_000].map(callClock))
      .toEqual(['0:00', '0:00', '0:01', '0:59', '1:00', '4:12', '9:59', '59:59', '1:00:00', '1:02:09', '10:00:00'])
    expect([-5, NaN, Infinity, -Infinity].map(callClock)).toEqual(['0:00', '0:00', '0:00', '0:00'])
  })
  test('callClockWords: units agree with their count and a zero unit is left out', () => {
    expect([0, 1000, 2000, 60_000, 61_000, 252_000, 3_600_000, 3_729_000, 7_200_000].map(callClockWords)).toEqual([
      '0 seconds', '1 second', '2 seconds', '1 minute', '1 minute 1 second', '4 minutes 12 seconds',
      '1 hour', '1 hour 2 minutes 9 seconds', '2 hours',
    ])
  })
  test('the ticker says the time at once, then on each whole second of the call, and stops', () => {
    const clock = fakeClock(10_000)
    const got: number[] = []
    const stop = startCallTicker(10_000 - 400, ms => got.push(ms), clock) // (already 0.4 s in)
    expect(got).toEqual([400])
    clock.advance(599); expect(got).toEqual([400])
    clock.advance(1); expect(got).toEqual([400, 1000])
    clock.advance(3000); expect(got).toEqual([400, 1000, 2000, 3000, 4000])
    stop()
    clock.advance(5000)
    expect(got.length).toBe(5)
    expect(clock.pending()).toBe(0)
  })
  test('a start time in the future never reads below zero', () => {
    const clock = fakeClock(1000)
    const got: number[] = []
    startCallTicker(5000, ms => got.push(ms), clock)
    expect(got).toEqual([0])
  })

  const rig = () => {
    const clock = fakeClock()
    const mic = fakeMic(clock)
    let feed: ((db: number) => void) | null = null
    const { sdk, host } = createPageSDK({
      profile: 'owner', bot: 'demo', kv: memoryKV(), transport: fakeTransport().t, speech: fakeSpeech().out,
      recorder: { ...mic.deps, meter: (_s, fn) => { feed = fn; return () => { feed = null } } },
      mic: true, secure: true, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    })
    const sound = async (db: number, ms: number) => { for (let t = 0; t < ms; t += LEVEL_EVERY_MS) { clock.advance(LEVEL_EVERY_MS); feed?.(db); await flush(3) } }
    return { sdk, host, clock, sound }
  }
  test('live.startedAt: null while off, set when Live goes on, kept through a mute and phase changes, cleared when it ends', async () => {
    const r = rig()
    expect(r.sdk.getState().live.startedAt).toBeNull()
    const began = r.clock.now()
    await r.sdk.live.start(); await flush()
    expect(r.sdk.getState().live.startedAt).toBe(began)
    await r.sound(ROOM, 2000)
    await r.sdk.live.mute(true)
    await r.sound(VOICE, 1500); await r.sound(ROOM, 1500)
    await r.sdk.live.mute(false)
    expect(r.sdk.getState().live).toMatchObject({ on: true, startedAt: began })
    await r.sdk.live.stop(); await flush()
    expect(r.sdk.getState().live).toMatchObject({ on: false, startedAt: null })
    // a new Live is a new call
    r.clock.advance(7000)
    const second = r.clock.now()
    await r.sdk.live.start(); await flush()
    expect(r.sdk.getState().live.startedAt).toBe(second)
    r.host.dispose()
  })
})
