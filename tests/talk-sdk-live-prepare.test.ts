// Live talk, preparing a turn at a pause that may be its end: the detector's
// 'pause' and 'resume' (turns.ts) and the prepare hook (live.ts).

import { describe, expect, test } from 'bun:test'
import { LEVEL_EVERY_MS } from '../packages/talk-sdk/src/browser/level.ts'
import { BLIND_MS, createLive, EARLY_MS, MAX_PREPARES, type LiveHooks, type LiveOptions, type LiveTurn } from '../packages/talk-sdk/src/browser/live.ts'
import { createTurnDetector, TURN_DEFAULTS, type TurnEvent, type TurnOptions } from '../packages/talk-sdk/src/browser/turns.ts'
import { fakeClock, fakeMic, flush } from './talk-sdk-fakes.ts'

const ROOM = -62, VOICE = -24
const SYLLABLES = [-3, 0, -1, -2, -6, -14, -13, -8]

type Part = ['talk' | 'quiet' | 'hum', number]
function play(parts: Part[], o: Partial<TurnOptions> = { earlyMs: 400 }) {
  const d = createTurnDetector(o)
  const out: [TurnEvent, number][] = []
  let t = 0
  for (const [what, ms] of parts) for (let i = 0; i * LEVEL_EVERY_MS < ms; i++, t += LEVEL_EVERY_MS) {
    const e = d.push(what === 'quiet' ? ROOM : what === 'hum' ? VOICE : VOICE + SYLLABLES[i % SYLLABLES.length]!, t)
    if (e) out.push([e, t])
  }
  return out
}
const names = (e: [TurnEvent, number][]) => e.map(x => x[0])

describe('turns: pause and resume', () => {
  test('off unless asked for', () => {
    expect(TURN_DEFAULTS.earlyMs).toBe(0)
    expect(names(play([['quiet', 500], ['talk', 900], ['quiet', 1500]], {}))).toEqual(['start', 'end'])
  })
  test('a pause once, earlyMs into the quiet, and the end where it always was', () => {
    const parts: Part[] = [['quiet', 500], ['talk', 900], ['quiet', 1500]]
    const e = play(parts)
    expect(names(e)).toEqual(['start', 'pause', 'end'])
    expect(e[2]![1]).toBe(play(parts, {})[1]![1])
    expect(e[2]![1] - e[1]![1]).toBeGreaterThanOrEqual(450)
    expect(e[2]![1] - e[1]![1]).toBeLessThanOrEqual(550)
  })
  test('they talk on: resume; the next pause is a new one', () => {
    expect(names(play([['quiet', 500], ['talk', 900], ['quiet', 600], ['talk', 900], ['quiet', 1500]]))).toEqual(['start', 'pause', 'resume', 'pause', 'end'])
  })
  test('a breath is neither', () => {
    expect(names(play([['quiet', 500], ['talk', 900], ['quiet', 250], ['talk', 900], ['quiet', 1500]]))).toEqual(['start', 'pause', 'end'])
  })
  test('what would not count as a turn is no pause either: a cough, a hum', () => {
    expect(names(play([['quiet', 500], ['talk', 150], ['quiet', 1500]]))).not.toContain('pause')
    expect(names(play([['quiet', 500], ['hum', 2300], ['quiet', 1500]]))).not.toContain('pause')
  })
  test('cut off by the cap, or cleared, in a pause: the next turn starts afresh', () => {
    expect(names(play([['quiet', 500], ['talk', 900], ['quiet', 750], ['talk', 900], ['quiet', 1500]], { earlyMs: 400, maxTurnMs: 1500 }))).toEqual(['start', 'pause', 'cap', 'start', 'pause', 'cap'])
  })
})

function rig(o: { options?: LiveOptions; hooks?: Partial<LiveHooks>; noRequest?: 'missing' | 'throws' } = {}) {
  const clock = fakeClock()
  const mic = fakeMic(clock, { asyncStop: true })
  if (o.noRequest) {
    const make = mic.deps.makeRecorder
    mic.deps.makeRecorder = (s, m) => {
      const r = make(s, m)
      r.requestData = o.noRequest === 'missing' ? undefined : () => { throw new Error('not now') }
      return r
    }
  }
  let onDb: (db: number) => void = () => {}
  const preps: { audio: Blob; signal: AbortSignal; ok(v: unknown): void; fail(): void }[] = []
  const turns: { audio: Blob; turn: LiveTurn; done(): void }[] = []
  const live = createLive({ ...mic.deps, meter: (_s, fn) => { onDb = fn; return () => { onDb = () => {} } } }, {
    onPhase() {}, stopSpeech() {},
    onUtterance: (audio, turn) => new Promise<void>(done => turns.push({ audio, turn, done })),
    prepare: (audio, signal) => new Promise((ok, no) => preps.push({ audio, signal, ok, fail: () => no(new Error('busy')) })),
    ...o.hooks,
  }, o.options)
  const sound = async (what: 'talk' | 'quiet', ms: number) => {
    for (let i = 0; i * LEVEL_EVERY_MS < ms; i++) { clock.advance(LEVEL_EVERY_MS); onDb(what === 'quiet' ? ROOM : VOICE + SYLLABLES[i % SYLLABLES.length]!); await flush(3) }
    await flush()
  }
  return { live, mic, clock, preps, turns, sound }
}

describe('live: prepare', () => {
  test('the clip so far at the pause, and its promise in the turn; the whole clip still comes', async () => {
    const r = rig()
    await r.live.start()
    await r.sound('quiet', 500); await r.sound('talk', 900); await r.sound('quiet', EARLY_MS + 100)
    expect(r.live.phase).toBe('hearing')
    expect(r.preps.length).toBe(1)
    expect(r.preps[0]!.audio.size).toBe(100)
    expect(r.preps[0]!.audio.type).toContain('audio/webm')
    r.preps[0]!.ok('what is a comet')
    await r.sound('quiet', 600)
    expect(r.turns.length).toBe(1)
    expect(await r.turns[0]!.turn.prepared).toBe('what is a comet')
    expect(r.turns[0]!.audio.size).toBe(4100) // both parts: the clip is whole
    expect(r.preps[0]!.signal.aborted).toBe(false)
    r.live.stop()
    expect(r.preps[0]!.signal.aborted).toBe(true)
  })
  test('they talk on: aborted, and never in the turn; the next pause prepares again', async () => {
    const r = rig()
    await r.live.start()
    await r.sound('quiet', 500); await r.sound('talk', 900); await r.sound('quiet', 600)
    await r.sound('talk', 300)
    expect(r.preps[0]!.signal.aborted).toBe(true)
    await r.sound('talk', 600); await r.sound('quiet', 1200)
    expect(r.preps.length).toBe(2)
    expect(r.preps[1]!.audio.size).toBe(200)
    r.preps[0]!.ok('old'); r.preps[1]!.ok('new')
    expect(await r.turns[0]!.turn.prepared).toBe('new')
    r.live.stop()
  })
  test('only so often in a turn; then the turn goes the long way; the next turn may again', async () => {
    const r = rig()
    await r.live.start()
    await r.sound('quiet', 500)
    for (let i = 0; i <= MAX_PREPARES; i++) { await r.sound('talk', 900); await r.sound('quiet', 600) }
    await r.sound('quiet', 600)
    expect(r.preps.length).toBe(MAX_PREPARES)
    expect(r.turns[0]!.turn.prepared).toBeNull()
    r.turns[0]!.done(); await flush()
    await r.sound('talk', 900); await r.sound('quiet', 1200)
    expect(r.preps.length).toBe(MAX_PREPARES + 1)
    expect(r.turns[1]!.turn.prepared).not.toBeNull()
    r.live.stop()
  })
  describe('data that comes late', () => {
    const late = async (ms: number) => {
      const r = rig()
      await r.live.start()
      await r.sound('quiet', 500)
      for (const x of r.mic.recorders) x.dataAfterMs = ms
      await r.sound('talk', 900); await r.sound('quiet', EARLY_MS + 100)
      expect(r.mic.recorders.reduce((n, x) => n + x.requests, 0)).toBe(1)
      return r
    }
    test('for a pause that is over: not used for the next one, whose own data may not be asked for yet', async () => {
      const r = await late(1200)
      await r.sound('talk', 400); await r.sound('quiet', 550) // a second pause; the first one's data comes now
      expect(r.preps.length).toBe(0)
      await r.sound('quiet', 600)
      expect(r.turns[0]!.turn.prepared).toBeNull()
      expect(r.preps.length).toBe(0)
      r.live.stop()
    })
    test('for a pause that is over, before the next one: that one is prepared as ever, once', async () => {
      const r = await late(600)
      for (const x of r.mic.recorders) x.dataAfterMs = 0
      await r.sound('talk', 900); await r.sound('quiet', 600)
      expect(r.preps.length).toBe(1)
      expect(r.preps[0]!.audio.size).toBe(200) // what both pauses asked for
      await r.sound('quiet', 600)
      r.preps[0]!.ok('all of it')
      expect(await r.turns[0]!.turn.prepared).toBe('all of it')
      r.live.stop()
    })
    test('after the end of the turn: no prepare, and none for the next turn', async () => {
      const r = await late(3000)
      await r.sound('quiet', 1200)
      expect(r.turns[0]!.turn.prepared).toBeNull()
      r.turns[0]!.done(); await flush()
      await r.sound('talk', 900); await r.sound('quiet', 1800)
      expect(r.preps.length).toBe(1)
      expect(r.preps[0]!.audio.size).toBe(100)
      r.live.stop()
    })
  })
  test('a recorder that cannot once may at the next pause', async () => {
    const r = rig()
    await r.live.start()
    await r.sound('quiet', 500)
    const real = r.mic.recorders.map(x => x.requestData)
    for (const x of r.mic.recorders) x.requestData = () => { throw new Error('not now') }
    await r.sound('talk', 900); await r.sound('quiet', 600)
    r.mic.recorders.forEach((x, i) => { x.requestData = real[i]! })
    await r.sound('talk', 900); await r.sound('quiet', 600)
    expect(r.preps.length).toBe(1)
    r.live.stop()
  })
  describe('no level readings after the pause: nobody knows what was said', () => {
    const paused = async () => {
      const r = rig()
      await r.live.start()
      await r.sound('quiet', 500); await r.sound('talk', 900); await r.sound('quiet', EARLY_MS + 100)
      r.preps[0]!.ok('half of it')
      return r
    }
    test('then one quiet reading ends the turn, the long way', async () => {
      for (const gap of [BLIND_MS + 1, 600, 1500]) {
        const r = await paused()
        r.clock.advance(gap)
        await r.sound('quiet', 900)
        expect(r.turns.length).toBe(1)
        expect(r.turns[0]!.turn.prepared).toBeNull()
        expect(r.preps[0]!.signal.aborted).toBe(true)
        r.live.stop()
      }
    })
    test('a reading or two late is nothing', async () => {
      const r = await paused()
      r.clock.advance(100)
      await r.sound('quiet', 600)
      expect(await r.turns[0]!.turn.prepared).toBe('half of it')
      r.live.stop()
    })
    test('a muted mic is the same', async () => {
      const r = await paused()
      for (const t of r.mic.tracks) t.muted = true
      await r.sound('quiet', 400)
      for (const t of r.mic.tracks) t.muted = false
      await r.sound('quiet', 600)
      expect(r.turns[0]!.turn.prepared).toBeNull()
      r.live.stop()
    })
    test('flush() right after it', async () => {
      const r = await paused()
      r.clock.advance(600)
      r.live.flush(); await flush()
      expect(r.turns[0]!.turn.prepared).toBeNull()
      r.live.stop()
    })
  })
  test('one that fails does not raise an unhandled rejection, and the turn can see it', async () => {
    const r = rig()
    await r.live.start()
    await r.sound('quiet', 500); await r.sound('talk', 900); await r.sound('quiet', 600)
    r.preps[0]!.fail()
    await Bun.sleep(5)
    await r.sound('quiet', 600)
    await expect(r.turns[0]!.turn.prepared!).rejects.toThrow('busy')
    r.live.stop()
  })
  test('stopped or hidden in the pause: aborted, no turn', async () => {
    const r = rig()
    await r.live.start()
    await r.sound('quiet', 500); await r.sound('talk', 900); await r.sound('quiet', 600)
    r.live.hide(); await flush()
    expect(r.preps[0]!.signal.aborted).toBe(true)
    expect(r.turns.length).toBe(0)
  })
  test('stopped and started again: it counts afresh', async () => {
    const r = rig()
    await r.live.start()
    await r.sound('quiet', 500); await r.sound('talk', 900); await r.sound('quiet', 600)
    r.live.stop(); await flush()
    await r.live.start()
    expect(r.preps[0]!.signal.aborted).toBe(true)
    await r.sound('quiet', 500); await r.sound('talk', 900); await r.sound('quiet', 1200)
    expect(r.preps.length).toBe(2) // and counting starts over
    r.live.stop()
  })
  test('flush() in the pause uses it; while talking there is none', async () => {
    const r = rig()
    await r.live.start()
    await r.sound('quiet', 500); await r.sound('talk', 900); await r.sound('quiet', 600)
    r.live.flush(); await flush()
    expect(r.turns[0]!.turn.prepared).not.toBeNull()
    r.turns[0]!.done(); await flush()
    await r.sound('talk', 900)
    r.live.flush(); await flush()
    expect(r.turns[1]!.turn.prepared).toBeNull()
    r.live.stop()
  })
  test('ended between the pause and the finished clip: aborted, no turn', async () => {
    const r = rig()
    await r.live.start()
    await r.sound('quiet', 500); await r.sound('talk', 900); await r.sound('quiet', 600)
    r.live.flush()
    r.live.stop()
    await flush()
    expect(r.turns.length).toBe(0)
    expect(r.preps[0]!.signal.aborted).toBe(true)
  })
  test('the turn is over: what is still running for it is aborted when live talk ends', async () => {
    const r = rig()
    await r.live.start()
    await r.sound('quiet', 500); await r.sound('talk', 900); await r.sound('quiet', 1200)
    r.live.stop()
    expect(r.turns[0]!.turn.signal.aborted).toBe(true)
    expect(r.preps[0]!.signal.aborted).toBe(true)
  })
  test('without the hook, or with earlyMs 0, the recorder is left alone', async () => {
    for (const o of [{ hooks: { prepare: undefined } }, { options: { earlyMs: 0 } }, { hooks: { prepare: undefined }, options: { earlyMs: 400 } }] as const) {
      const r = rig(o)
      await r.live.start()
      await r.sound('quiet', 500); await r.sound('talk', 900); await r.sound('quiet', 1200)
      expect(r.mic.recorders.reduce((n, x) => n + x.requests, 0)).toBe(0)
      expect(r.turns[0]!.turn.prepared).toBeNull()
      r.live.stop()
    }
  })
  test('a recorder that cannot, a hook that throws: the turn comes all the same', async () => {
    const rigs = [rig({ noRequest: 'missing' }), rig({ noRequest: 'throws' }), rig({ hooks: { prepare: () => { throw new Error('page bug') } } })]
    for (const r of rigs) {
      await r.live.start()
      await r.sound('quiet', 500); await r.sound('talk', 900); await r.sound('quiet', 1200)
      expect(r.turns.length).toBe(1)
      expect(r.preps.length).toBe(0)
      expect(r.turns[0]!.turn.prepared).toBeNull()
      expect(r.live.phase).toBe('busy')
      r.live.stop()
    }
  })
})
