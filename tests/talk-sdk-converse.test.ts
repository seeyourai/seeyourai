// The talk SDK's small loop (packages/talk-sdk/src/browser/converse.ts): hold to talk, typing, the answer
// wait with its retries and give-up, reading aloud and being hushed. Manual clock, fake mic,
// fake app server: nothing here knows what an app is for.

import { describe, expect, test } from 'bun:test'
import { createConverse, type ConverseIO, type ConversePiece, type ConverseReply } from '../packages/talk-sdk/src/browser/converse.ts'
import type { SpeechEnvelope } from '../packages/talk-sdk/src/browser/speaker.ts'
import { LEVEL_EVERY_MS } from '../packages/talk-sdk/src/browser/level.ts'
import { TAIL_MS } from '../packages/talk-sdk/src/browser/recorder.ts'
import type { TurnNews } from '../packages/talk-sdk/src/browser/turn-news.ts'
import { fakeClock, fakeMic, flush } from './talk-sdk-fakes.ts'

interface Reply extends ConverseReply { mood?: string }

function rig(o: { heard?: string; replies?: (Reply | null | Error)[]; askFails?: Error; holdPlay?: boolean; giveUpMs?: number } = {}) {
  const clock = fakeClock()
  const mic = fakeMic(clock)
  const calls = { hear: 0, ask: [] as string[], wait: [] as string[], play: [] as string[], stops: 0 }
  const replies = [...(o.replies ?? [{ id: 'b1', text: 'a comet is ice', audio: 'wav-1', envelope: { windowMs: 20, envelope: [0.1, 0.5] }, mood: 'glad' }])]
  let endPlay: (() => void) | null = null
  const io: ConverseIO<Reply> = {
    hear: async () => { calls.hear++; return o.heard ?? 'what is a comet' },
    ask: async text => { if (o.askFails) throw o.askFails; calls.ask.push(text); return `u${calls.ask.length}` },
    waitReply: async after => {
      calls.wait.push(after)
      const r = replies.length ? replies.shift()! : null
      if (r instanceof Error) throw r
      return r
    },
    play: (reply, p) => new Promise<void>(res => {
      calls.play.push(String(reply.audio))
      p.onStart()
      if (!o.holdPlay) return res()
      endPlay = res
      p.signal.addEventListener('abort', () => res(), { once: true })
    }),
    stop: () => { calls.stops++; endPlay?.() },
  }
  const c = createConverse<Reply>(io, { recorder: mic.deps, retryMs: 100, minPollMs: 50, giveUpMs: o.giveUpMs ?? 120_000 })
  const news: TurnNews[] = []
  const replied: Reply[] = []
  const errors: string[] = []
  const phases: string[] = []
  c.on('turn', n => news.push(n))
  c.on('reply', r => replied.push(r))
  c.on('error', e => errors.push(e.during))
  c.subscribe(() => { const p = c.getState().phase; if (phases.at(-1) !== p) phases.push(p) })
  /** Let promises run and move time on, a step at a time. */
  const run = async (ms = 0, step = 50) => { await flush(30); for (let t = 0; t < ms; t += step) { clock.advance(step); await flush(30) } }
  return { c, clock, mic, calls, news, replied, errors, phases, run, replies, steps: () => news.map(n => n.step) }
}

describe('typing', () => {
  test('asks, waits, shows and reads the answer, then rests', async () => {
    const r = rig()
    expect(r.c.send('what is a comet')).toBe(true)
    await r.run()
    expect(r.calls.ask).toEqual(['what is a comet'])
    expect(r.calls.wait).toEqual(['u1'])
    expect(r.replied.map(x => x.mood)).toEqual(['glad']) // the app's own fields ride along
    expect(r.calls.play).toEqual(['wav-1'])
    expect(r.phases).toEqual(['thinking', 'speaking', 'idle'])
    expect(r.steps()).toEqual(['thinking', 'speaking', 'speaking', 'ended'])
    expect(r.news[0]!.mode).toBe('typed')
    expect(r.news[2]!.envelope).toBeDefined()
    expect(r.news.at(-1)!.reason).toBe('done')
    expect(r.c.getState()).toMatchObject({ phase: 'idle', heard: 'what is a comet', note: null })
  })

  test('one question at a time; blank text is refused', async () => {
    const r = rig({ holdPlay: true })
    expect(r.c.send('  ')).toBe(false)
    expect(r.c.send('one')).toBe(true)
    expect(r.c.send('two')).toBe(false) // still thinking
    await r.run()
    expect(r.c.getState().phase).toBe('speaking')
    expect(r.c.send('three')).toBe(true) // speaking is not busy: a new question cuts it off
    await r.run()
    expect(r.calls.ask).toEqual(['one', 'three'])
  })

  test('an answer with no sound is shown, not played', async () => {
    const r = rig({ replies: [{ id: 'b1', text: 'written only' }] })
    r.c.send('hi')
    await r.run()
    expect(r.replied).toHaveLength(1)
    expect(r.calls.play).toEqual([])
    expect(r.steps()).not.toContain('speaking')
    expect(r.c.getState().phase).toBe('idle')
  })
})

describe('waiting for the answer', () => {
  test('nothing yet is asked again, failures are retried, then it lands', async () => {
    const r = rig({ replies: [null, new Error('502'), null, { id: 'b9', text: 'late', audio: 'w' }] })
    r.c.send('hi')
    await r.run(1000)
    expect(r.calls.wait.length).toBe(4)
    expect(r.errors).toEqual([])
    expect(r.replied.map(x => x.id)).toEqual(['b9'])
  })

  test('too many failures in a row: failed, with the error', async () => {
    const boom = new Error('down')
    const r = rig({ replies: [boom, boom, boom, boom, boom, boom] })
    r.c.send('hi')
    await r.run(2000)
    expect(r.errors).toEqual(['wait'])
    expect(r.c.getState()).toMatchObject({ phase: 'idle', note: 'failed' })
    expect(r.news.at(-1)).toMatchObject({ step: 'ended', reason: 'failed' })
  })

  test('no answer at all: timeout after giveUpMs', async () => {
    const r = rig({ replies: [], giveUpMs: 1000 })
    r.c.send('hi')
    await r.run(1500)
    expect(r.c.getState()).toMatchObject({ phase: 'idle', note: 'timeout' })
    expect(r.news.at(-1)).toMatchObject({ step: 'ended', reason: 'timeout' })
  })

  test('a failed send is failed, and nothing is waited for', async () => {
    const r = rig({ askFails: new Error('503') })
    r.c.send('hi')
    await r.run()
    expect(r.errors).toEqual(['ask'])
    expect(r.calls.wait).toEqual([])
    expect(r.c.getState().note).toBe('failed')
  })
})

describe('holding to talk', () => {
  test('press, speak, let go: heard, asked, answered', async () => {
    const r = rig()
    expect(r.c.press()).toBe(true)
    await r.run(1000)
    expect(r.c.getState().phase).toBe('recording')
    r.c.release()
    await r.run(TAIL_MS + 50)
    expect(r.calls.hear).toBe(1)
    expect(r.calls.ask).toEqual(['what is a comet'])
    expect(r.replied).toHaveLength(1)
    expect(r.steps()).toEqual(['ready', 'listening', 'understanding', 'thinking', 'speaking', 'speaking', 'ended'])
    expect(r.news[0]!.mode).toBe('hold')
    expect(r.c.getState().phase).toBe('idle')
  })

  test('nothing in it: not-heard, nothing sent', async () => {
    const r = rig({ heard: '   ' })
    r.c.press()
    await r.run(1000)
    r.c.release()
    await r.run(TAIL_MS + 50)
    expect(r.calls.ask).toEqual([])
    expect(r.c.getState().note).toBe('not-heard')
    expect(r.news.at(-1)).toMatchObject({ step: 'ended', reason: 'not-heard' })
  })

  test('pressed while an answer speaks: it is cut off, and what is said now is recorded', async () => {
    const r = rig({ holdPlay: true })
    r.c.send('hi')
    await r.run()
    expect(r.c.getState().phase).toBe('speaking')
    expect(r.c.press()).toBe(true)
    await r.run(1000)
    expect(r.calls.stops).toBeGreaterThan(0)
    expect(r.phases.join(' ')).toBe('thinking speaking starting recording')
  })

  test('R3#4 pressed again while held: a no-op (false); the hold goes on and is asked once', async () => {
    const r = rig()
    expect(r.c.press()).toBe(true)
    expect(r.c.press()).toBe(false) // while it starts
    await r.run(1000)
    expect(r.c.getState().phase).toBe('recording')
    expect(r.c.press()).toBe(false) // while it records
    await r.run(500)
    expect(r.c.getState().phase).toBe('recording')
    expect(r.news.map(n => n.step)).toEqual(['ready', 'listening'])
    r.c.release()
    await r.run(TAIL_MS + 50)
    expect(r.calls.ask).toEqual(['what is a comet'])
    expect(r.steps()).toEqual(['ready', 'listening', 'understanding', 'thinking', 'speaking', 'speaking', 'ended'])
    expect(r.news.filter(n => n.step === 'ended').map(n => n.reason)).toEqual(['done'])
  })

  test('a tap is thrown away', async () => {
    const r = rig()
    r.c.press()
    await r.run(100)
    r.c.release()
    await r.run(TAIL_MS + 50)
    expect(r.calls.hear).toBe(0)
    expect(r.c.getState().note).toBe('tap')
  })
})

describe('hush and dispose', () => {
  test('hush stops the sound and rests; the answer stays shown', async () => {
    const r = rig({ holdPlay: true })
    r.c.send('hi')
    await r.run()
    expect(r.c.getState().phase).toBe('speaking')
    r.c.hush()
    await r.run()
    expect(r.c.getState().phase).toBe('idle')
    expect(r.calls.stops).toBeGreaterThan(0)
    expect(r.replied).toHaveLength(1)
    expect(r.steps()).toContain('interrupted')
  })

  test('hushed while thinking: the answer lands silently', async () => {
    let release: (r: Reply) => void = () => {}
    const clock = fakeClock()
    const plays: string[] = []
    const c = createConverse<Reply>({
      hear: async () => '',
      ask: async () => 'u1',
      waitReply: () => new Promise(res => { release = res }),
      play: async (rep, p) => { plays.push(rep.id); p.onStart() },
      stop: () => {},
    }, { recorder: fakeMic(clock).deps })
    const got: string[] = []
    c.on('reply', x => got.push(x.id))
    c.send('hi')
    await flush(20)
    c.hush()
    expect(c.getState().phase).toBe('idle')
    release({ id: 'b1', text: 'late', audio: 'w' })
    await flush(20)
    expect(got).toEqual(['b1'])
    expect(plays).toEqual([])
  })

  test('live talk needs a level meter; without one it says so and does not start', async () => {
    const r = rig()
    expect(r.c.live.missing()).toBe('meter')
    expect(await r.c.live.start()).toBe(false)
    r.c.dispose()
    expect(r.c.send('hi')).toBe(false)
    expect(r.c.press()).toBe(false)
  })
})

// ---- live talk: the fake mic gets a level meter fed by hand

const ROOM = -62, VOICE = -24

function liveRig(o: { replies?: (Reply | null)[] } = {}) {
  const clock = fakeClock()
  const mic = fakeMic(clock, { asyncStop: true })
  let onDb: ((db: number) => void) | null = null
  let awake = 0, released = 0
  const calls = { hear: 0, ask: [] as string[], play: [] as string[], stops: 0 }
  const replies = [...(o.replies ?? [])]
  const c = createConverse<Reply>({
    hear: async () => { calls.hear++; return 'what is a comet' },
    ask: async text => { calls.ask.push(text); return `u${calls.ask.length}` },
    waitReply: async () => (replies.length ? replies.shift()! : null),
    play: async (reply, p) => { calls.play.push(reply.id); p.onStart() },
    stop: () => { calls.stops++ },
  }, {
    recorder: { ...mic.deps, meter: (_s, fn) => { onDb = fn; return () => { onDb = null } } },
    stayAwake: () => { awake++; return () => { released++ } },
    retryMs: 100, minPollMs: 50,
  })
  const news: TurnNews[] = []
  const replied: string[] = []
  c.on('turn', n => news.push(n))
  c.on('reply', r => replied.push(r.id))
  const sound = async (db: number, ms: number) => {
    for (let t = 0; t < ms; t += LEVEL_EVERY_MS) { clock.advance(LEVEL_EVERY_MS); onDb?.(db); await flush(5) }
  }
  const run = async (ms: number) => { for (let t = 0; t < ms; t += 50) { clock.advance(50); await flush(30) } }
  return {
    c, clock, mic, calls, news, replied, sound, run,
    get metering() { return onDb !== null }, get awake() { return awake }, get released() { return released },
    open: () => mic.tracks.filter(t => !t.stopped).length,
  }
}

describe('live talk', () => {
  test('start, an utterance, the answer read, listening again, stop: the mic closed and the screen let go', async () => {
    const r = liveRig({ replies: [{ id: 'b1', text: 'ice', audio: 'w1' }] })
    expect(r.c.live.missing()).toBeNull()
    expect(await r.c.live.start()).toBe(true)
    await r.sound(ROOM, 600)
    expect(r.c.getState()).toMatchObject({ live: true, phase: 'listening' })
    expect(r.awake).toBe(1)
    await r.sound(VOICE, 900)
    await r.sound(ROOM, 1200)
    await r.run(200)
    expect(r.calls.ask).toEqual(['what is a comet'])
    expect(r.replied).toEqual(['b1'])
    expect(r.calls.play).toEqual(['b1'])
    expect(r.news.map(n => n.step)).toEqual(expect.arrayContaining(['ready', 'hearing', 'understanding', 'thinking', 'speaking']))
    expect(r.news.every(n => n.mode === 'live')).toBe(true)
    await r.sound(ROOM, 300)
    expect(r.c.getState()).toMatchObject({ live: true, phase: 'listening' })
    expect(r.c.press()).toBe(false) // no holding while live
    expect(r.c.send('typed')).toBe(false)
    r.c.live.stop()
    await r.run(100)
    expect(r.c.getState()).toMatchObject({ live: false, phase: 'idle' })
    expect(r.open()).toBe(0)
    expect(r.metering).toBe(false)
    expect(r.released).toBe(1)
    expect(r.news.at(-1)).toMatchObject({ step: 'ended', reason: 'stopped' })
  })

  test('dispose() with live on: the mic is closed and the screen let go', async () => {
    const r = liveRig()
    await r.c.live.start()
    await r.sound(ROOM, 600)
    expect(r.open()).toBe(1)
    r.c.dispose()
    await r.run(100)
    expect(r.open()).toBe(0)
    expect(r.metering).toBe(false)
    expect(r.released).toBe(r.awake)
    expect(r.c.getState().live).toBe(false)
  })
})

describe('live talk: mute the microphone', () => {
  test('mute() shows in the state, nothing said while muted is asked, unmute and stop clear it', async () => {
    const r = liveRig({ replies: [{ id: 'b1', text: 'ice', audio: 'w1' }] })
    expect(r.c.live.mute(true)).toBe(false) // not on: nothing to mute
    expect(r.c.getState().micMuted).toBe(false)
    await r.c.live.start()
    await r.sound(ROOM, 600)
    expect(r.c.live.mute()).toBe(true)
    expect(r.c.getState()).toMatchObject({ live: true, micMuted: true, phase: 'listening' })
    await r.sound(VOICE, 2000); await r.sound(ROOM, 2000)
    expect(r.calls.ask).toEqual([])
    expect(r.c.live.mute(false)).toBe(false)
    expect(r.c.getState().micMuted).toBe(false)
    await r.sound(ROOM, 300); await r.sound(VOICE, 900); await r.sound(ROOM, 1200); await r.run(200)
    expect(r.calls.ask).toEqual(['what is a comet'])
    r.c.live.mute(true)
    r.c.live.stop()
    await r.run(100)
    expect(r.c.getState()).toMatchObject({ live: false, micMuted: false })
    expect(r.open()).toBe(0)
  })
})

describe('follow', () => {
  test('a new question cuts the wait off; its own answer is handled as usual', async () => {
    const r = rig({ replies: [{ id: 'b1', text: 'first', audio: 'w1' }] })
    r.c.send('one')
    await r.run()
    expect(r.replied.map(x => x.id)).toEqual(['b1'])
    let followed: Reply | null | 'pending' = 'pending'
    void r.c.follow().then(x => { followed = x })
    await r.run(300)
    expect(followed).toBe('pending')
    const waitsBefore = r.calls.wait.length
    expect(r.c.send('two')).toBe(true)
    await r.run(100)
    expect(followed).toBeNull()
    expect(r.calls.ask).toEqual(['one', 'two'])
    expect(r.calls.wait.slice(waitsBefore)).toContain('u2')
    expect(r.calls.play).toEqual(['w1'])
  })

  test('a later line is read out when it lands', async () => {
    const r = rig({ replies: [{ id: 'b1', text: 'first' }] })
    r.c.send('one')
    await r.run()
    let got: Reply | null = null
    void r.c.follow().then(x => { got = x })
    await r.run(200)
    r.replies.push({ id: 'b2', text: 'later', audio: 'w2' })
    await r.run(200)
    expect(got).toMatchObject({ id: 'b2' })
    expect(r.calls.play).toEqual(['w2'])
    expect(r.news.at(-1)).toMatchObject({ step: 'ended', mode: 'say', reason: 'done' })
  })

  test('a line that lands after hush() is shown, not read', async () => {
    const r = rig({ replies: [{ id: 'b1', text: 'first' }] })
    r.c.send('one')
    await r.run()
    let got: Reply | null = null
    void r.c.follow().then(x => { got = x })
    await r.run(200)
    r.c.hush()
    r.replies.push({ id: 'b2', text: 'later', audio: 'w2' })
    await r.run(200)
    expect(got).toMatchObject({ id: 'b2' })
    expect(r.replied.map(x => x.id)).toEqual(['b1', 'b2'])
    expect(r.calls.play).toEqual([])
  })
})

const MOON = 'The moon is a big rock in the sky. It goes round the earth once a month. You can see it at night.'
const MOON_PIECES: [string, string, string] = ['The moon is a big rock in the sky.', 'It goes round the earth once a month.', 'You can see it at night.']

/**
 * An app that renders its answers piece by piece. Manual: `render(text)` lets that piece's render
 * finish (rejecting with `fail(text)`'s error, if any), `end()` ends the piece sounding. `auto`:
 * both happen at once.
 */
function piecesRig(o: {
  replies?: Reply[]; auto?: boolean; fail?: (text: string) => Error | null; sayRest?: boolean; envelope?: (text: string) => ConversePiece['envelope']
  /** A render rejects with an AbortError when its signal aborts (as fetch does). */
  abortRejects?: boolean
  /** A piece's play rejects with this when it would have ended (it failed in the middle). */
  playFail?: (text: string) => Error | null
  speechText?: (r: Reply) => string
  /** sayRest (implies `sayRest`) fails with this. */
  sayRestFail?: Error
} = {}) {
  const clock = fakeClock()
  const mic = fakeMic(clock)
  const replies = [...(o.replies ?? [{ id: 'b1', text: MOON }])]
  const renders: { text: string; signal: AbortSignal; reply: string; index: number; of: number; done: boolean; go(): void }[] = []
  const plays: string[] = []
  const played: string[] = []
  const rest: string[] = []
  const asks: string[] = []
  let stops = 0
  let ending: (() => void) | null = null
  const io: ConverseIO<Reply> = {
    hear: async () => 'what is the moon',
    ask: async text => { asks.push(text); return `u${asks.length}` },
    waitReply: async () => replies.shift() ?? null,
    play: async (rep, p) => { played.push(rep.id); p.onStart() },
    stop: () => { stops++; ending?.() },
    renderPiece: (text, p) => new Promise<ConversePiece>((res, rej) => {
      const r = {
        text, signal: p.signal, reply: p.reply.id, index: p.index, of: p.of, done: false,
        go: () => {
          if (r.done) return
          r.done = true
          const e = o.fail?.(text)
          if (e) rej(e)
          else res({ clip: `clip:${text}`, envelope: o.envelope ? o.envelope(text) : { windowMs: 20, envelope: [text.length / 100, 0.5] } })
        },
      }
      renders.push(r)
      if (o.abortRejects) p.signal.addEventListener('abort', () => { if (!r.done) { r.done = true; rej(new DOMException('aborted', 'AbortError')) } }, { once: true })
      if (o.auto) r.go()
    }),
    playPiece: (piece, p) => new Promise<void>((res, rej) => {
      const text = String(piece.clip).slice(5)
      plays.push(text)
      const e = o.playFail?.(text)
      if (o.auto && !e) return res()
      ending = () => { ending = null; if (e) rej(e); else res() }
      if (o.auto) return ending()
      p.signal.addEventListener('abort', () => res(), { once: true })
    }),
    ...(o.sayRest || o.sayRestFail ? { sayRest: async (t: string) => { rest.push(t); if (o.sayRestFail) throw o.sayRestFail } } : {}),
    ...(o.speechText ? { speechText: o.speechText } : {}),
  }
  const c = createConverse<Reply>(io, { recorder: mic.deps, retryMs: 100, minPollMs: 50 })
  const news: TurnNews[] = []
  const errors: { error: unknown; during: string }[] = []
  c.on('turn', n => news.push(n))
  c.on('error', e => errors.push(e))
  const fallbacks: { error: unknown; from: number; of: number }[] = []
  c.on('fallback', f => fallbacks.push(f))
  const run = async (ms = 0, step = 50) => { await flush(30); for (let t = 0; t < ms; t += step) { clock.advance(step); await flush(30) } }
  return {
    c, clock, mic, renders, plays, played, rest, errors, fallbacks, news, run, replies, asks,
    get stops() { return stops },
    /** Let the oldest unfinished render of `text` finish (a retry is a render of its own). */
    render: async (text: string) => { renders.find(r => r.text === text && !r.done)!.go(); await run() },
    end: async () => { ending?.(); await run() },
  }
}

describe('sentence by sentence (renderPiece, playPiece)', () => {
  test('the first sentence sounds before the last is rendered: one fetched ahead, never more', async () => {
    const r = piecesRig()
    r.c.send('hi')
    await r.run()
    expect(r.renders.map(x => x.text)).toEqual([MOON_PIECES[0]])
    expect(r.c.getState().phase).toBe('thinking') // nothing sounds before its piece is rendered
    await r.render(MOON_PIECES[0]!)
    expect(r.c.getState().phase).toBe('speaking')
    expect(r.plays).toEqual([MOON_PIECES[0]])
    expect(r.renders.map(x => x.text)).toEqual(MOON_PIECES.slice(0, 2)) // the next, while it plays
    await r.render(MOON_PIECES[1]!)
    expect(r.renders).toHaveLength(2) // not the last while the first still plays
    await r.end()
    expect(r.plays).toEqual(MOON_PIECES.slice(0, 2))
    expect(r.renders.map(x => x.text)).toEqual(MOON_PIECES)
    await r.render(MOON_PIECES[2]!)
    await r.end()
    await r.end()
    expect(r.plays).toEqual(MOON_PIECES)
    expect(r.c.getState().phase).toBe('idle')
    expect(r.news.filter(n => n.step === 'speaking' && !n.envelope)).toHaveLength(1) // one 'speaking' step for the answer
    expect(r.news.at(-1)).toMatchObject({ step: 'ended', reason: 'done' })
    expect(r.errors).toEqual([])
  })

  test('an envelope per piece, each when that piece starts to sound; one that comes late skips what was heard', async () => {
    let late: (e: SpeechEnvelope) => void = () => {}
    const r = piecesRig({
      envelope: t => t === MOON_PIECES[1] ? new Promise<SpeechEnvelope>(res => { late = res }) : { windowMs: 20, envelope: [t.length / 100, 0.5] },
    })
    r.c.send('hi')
    await r.run()
    await r.render(MOON_PIECES[0]!)
    await r.render(MOON_PIECES[1]!)
    const envs = () => r.news.filter(n => n.envelope).map(n => n.envelope!.envelope)
    expect(envs()).toEqual([[0.34, 0.5]])
    await r.end()
    await r.run(40) // two windows of the second piece heard before its envelope is known
    late({ windowMs: 20, envelope: [0.9, 0.8, 0.7, 0.6] })
    await r.run()
    expect(envs()).toEqual([[0.34, 0.5], [0.7, 0.6]])
    await r.render(MOON_PIECES[2]!)
    await r.end()
    expect(envs()).toEqual([[0.34, 0.5], [0.7, 0.6], [0.24, 0.5]])
    expect(r.news.filter(n => n.envelope).every(n => n.step === 'speaking')).toBe(true)
  })

  test('hushed mid-answer: the piece sounding stops, the one being fetched is aborted, nothing after it is said', async () => {
    const r = piecesRig()
    r.c.send('hi')
    await r.run()
    await r.render(MOON_PIECES[0]!)
    await r.render(MOON_PIECES[1]!)
    await r.end()
    expect(r.plays).toEqual(MOON_PIECES.slice(0, 2))
    const fetching = r.renders[2]!
    expect(fetching.signal.aborted).toBe(false)
    r.c.hush()
    await r.run()
    expect(fetching.signal.aborted).toBe(true)
    expect(r.stops).toBeGreaterThan(0)
    expect(r.c.getState().phase).toBe('idle')
    expect(r.news.map(n => n.step)).toContain('interrupted')
    await r.render(MOON_PIECES[2]!) // it lands anyway: not played
    await r.run(500)
    expect(r.plays).toEqual(MOON_PIECES.slice(0, 2))
    expect(r.renders).toHaveLength(3)
    expect(r.errors).toEqual([])
  })

  test('a piece that fails is given back, never dropped quietly: said another way (sayRest), or an error', async () => {
    const fail = (t: string) => t === MOON_PIECES[2] ? Object.assign(new Error('500'), { status: 500 }) : null
    for (const sayRest of [true, false]) {
      const r = piecesRig({ auto: true, fail, sayRest })
      r.c.send('hi')
      await r.run(1000) // the retry, RETRY_AFTER_MS on
      expect(r.plays).toEqual(MOON_PIECES.slice(0, 2))
      expect(r.renders.map(x => x.text)).toEqual([...MOON_PIECES, MOON_PIECES[2]]) // tried once more
      if (sayRest) { expect(r.rest).toEqual([MOON_PIECES[2]]); expect(r.errors).toEqual([]) }
      else { expect(r.rest).toEqual([]); expect(r.errors).toMatchObject([{ during: 'play', error: { status: 500 } }]) }
      expect(r.c.getState().phase).toBe('idle')
    }
  })

  test('nothing renders at all: an error, and it never says it is speaking', async () => {
    const r = piecesRig({ auto: true, fail: () => Object.assign(new Error('refused'), { status: 403 }) })
    r.c.send('hi')
    await r.run(1000)
    expect(r.plays).toEqual([])
    expect(r.renders).toHaveLength(1) // a 4xx is not asked again
    expect(r.errors).toMatchObject([{ during: 'play', error: { status: 403 } }])
    expect(r.news.map(n => n.step)).not.toContain('speaking')
  })

  test('an answer that brings its own sound is played as it is: nothing is rendered for it', async () => {
    const r = piecesRig({ auto: true, replies: [{ id: 'b1', text: MOON, audio: 'whole.wav' }] })
    r.c.send('hi')
    await r.run(200)
    expect(r.played).toEqual(['b1'])
    expect(r.renders).toEqual([])
  })

  test('`speech` is what is said, not `text`; a page without renderPiece shows an answer with no sound', async () => {
    const r = piecesRig({ auto: true, replies: [{ id: 'b1', text: 'Look: **here**', speech: 'Have a look at this one here. It is a good one, I think.' }] })
    r.c.send('hi')
    await r.run(200)
    expect(r.plays).toEqual(['Have a look at this one here.', 'It is a good one, I think.'])
    const plain = rig({ replies: [{ id: 'b1', text: MOON }] })
    plain.c.send('hi')
    await plain.run(200)
    expect(plain.calls.play).toEqual([])
    expect(plain.steps()).not.toContain('speaking')
  })

  test('follow(): a later answer with no sound is said piece by piece', async () => {
    const r = piecesRig({ auto: true, replies: [{ id: 'b1', text: 'Hi there, my good friend.' }] })
    r.c.send('hi')
    await r.run(200)
    expect(r.plays).toEqual(['Hi there, my good friend.'])
    let got: Reply | null = null
    void r.c.follow().then(x => { got = x })
    await r.run(200)
    r.replies.push({ id: 'b2', text: MOON })
    await r.run(200)
    expect(got).toMatchObject({ id: 'b2' })
    expect(r.plays).toEqual(['Hi there, my good friend.', ...MOON_PIECES])
    expect(r.renders.map(x => x.reply)).toEqual(['b1', 'b2', 'b2', 'b2']) // each render names its line
  })
})

describe('sentence by sentence: what goes wrong (review round 2)', () => {
  const NotAllowed = () => new DOMException('play() was not allowed', 'NotAllowedError')

  test('#1 a piece that will not play is the error reported, not the AbortError of the piece fetched ahead', async () => {
    const r = piecesRig({ abortRejects: true, playFail: t => t === MOON_PIECES[1] ? NotAllowed() : null })
    r.c.send('hi')
    await r.run()
    await r.render(MOON_PIECES[0]!)
    await r.render(MOON_PIECES[1]!)
    await r.end() // the second starts; the third is fetched meanwhile
    expect(r.renders.map(x => x.text)).toEqual(MOON_PIECES)
    await r.end() // the second fails in the middle: giving up aborts the third
    await r.run(200)
    expect(r.renders[2]!.signal.aborted).toBe(true)
    expect(r.errors).toHaveLength(1)
    expect((r.errors[0]!.error as Error).name).toBe('NotAllowedError')
    expect(r.errors[0]!.during).toBe('play')
  })

  test('#1 a host too slow to answer is given up on as a timeout, not as the AbortError of that giving up', async () => {
    const r = piecesRig({ abortRejects: true })
    r.c.send('hi')
    await r.run()
    await r.render(MOON_PIECES[0]!)
    await r.end() // the second never comes
    await r.run(76_000, 1000)
    expect(r.renders[1]!.signal.aborted).toBe(true)
    expect(r.errors).toHaveLength(1)
    const e = r.errors[0]!.error as Error
    expect(e.name).toBe('TimeoutError')
    expect(e.message).toContain('2 of 3 pieces not said')
    expect(r.c.getState().phase).toBe('idle')
  })

  test('#2 a middle piece that cannot be had is never stepped over: what is left from it on is said another way, or an error', async () => {
    const fail = (t: string) => t === MOON_PIECES[1] ? Object.assign(new Error('500'), { status: 500 }) : null
    for (const sayRest of [true, false]) {
      const r = piecesRig({ auto: true, fail, sayRest })
      r.c.send('hi')
      await r.run(1000)
      expect(r.plays).toEqual([MOON_PIECES[0]]) // not the third, quietly, without the second
      expect(r.renders.map(x => x.text)).toEqual([MOON_PIECES[0], MOON_PIECES[1], MOON_PIECES[1]]) // tried once more
      if (sayRest) { expect(r.rest).toEqual([`${MOON_PIECES[1]} ${MOON_PIECES[2]}`]); expect(r.errors).toEqual([]) }
      else { expect(r.rest).toEqual([]); expect(r.errors).toMatchObject([{ during: 'play', error: { status: 500 } }]) }
    }
  })

  test('#3 a long answer (2510 characters) is said to its last word: no cap, no cut in the middle of a word', async () => {
    const last = 'And the very last word of all is zebra.'
    let text = ''
    for (let n = 1; text.length < 2400; n++) text += `Here is sentence number ${n} of a long answer. `
    const filler = 'Then a long word: '
    text += `${filler}${'m'.repeat(2510 - text.length - filler.length - 2 - last.length)}. ${last}`
    expect(text.length).toBe(2510)
    const r = piecesRig({ auto: true, replies: [{ id: 'b1', text }] })
    r.c.send('hi')
    await r.run(5000)
    expect(r.c.getState().phase).toBe('idle')
    expect(r.plays.at(-1)!.endsWith('zebra.')).toBe(true)
    expect(r.plays.join(' ')).toBe(text.trim())
    expect(r.errors).toEqual([])
  })

  test('#4 send() while the first piece is rendered cuts the answer off and asks, as it does while it speaks', async () => {
    const r = piecesRig({ replies: [{ id: 'b1', text: MOON }, { id: 'b2', text: 'Something else to say now.' }] })
    r.c.send('hi')
    await r.run()
    expect(r.c.getState().phase).toBe('thinking') // the answer is here, its first piece is not
    const first = r.renders[0]!
    expect(r.c.send('no, tell me about stars')).toBe(true)
    await r.run()
    expect(first.signal.aborted).toBe(true)
    expect(r.asks).toEqual(['hi', 'no, tell me about stars'])
    await r.render(MOON_PIECES[0]!) // too late: not played
    await r.render('Something else to say now.')
    expect(r.plays).toEqual(['Something else to say now.'])
    expect(r.news.filter(n => n.step === 'ended').map(n => n.reason)).toEqual(['replaced'])
  })

  test('#4 press() while the first piece is rendered cuts the answer off and records', async () => {
    const r = piecesRig()
    r.c.send('hi')
    await r.run()
    const first = r.renders[0]!
    expect(r.c.press()).toBe(true)
    await r.run(200)
    expect(first.signal.aborted).toBe(true)
    expect(r.stops).toBeGreaterThan(0)
    expect(r.c.getState().phase).toBe('recording')
    await r.render(MOON_PIECES[0]!)
    expect(r.plays).toEqual([])
  })

  test('#5 `speech` is said as it is; speakable() is only for `text`; speechText(reply) can say otherwise', async () => {
    const said = piecesRig({ auto: true, replies: [{ id: 'b1', text: 'x', speech: 'Say *this* word, as it is written here.' }] })
    said.c.send('hi')
    await said.run(200)
    expect(said.plays).toEqual(['Say *this* word, as it is written here.'])
    const shown = piecesRig({ auto: true, replies: [{ id: 'b1', text: 'Say **this** word, as it is shown here.' }] })
    shown.c.send('hi')
    await shown.run(200)
    expect(shown.plays).toEqual(['Say this word, as it is shown here.'])
    const own = piecesRig({ auto: true, replies: [{ id: 'b1', text: 'x', speech: 'quiet words, said loudly here.' }], speechText: x => x.speech!.toUpperCase() })
    own.c.send('hi')
    await own.run(200)
    expect(own.plays).toEqual(['QUIET WORDS, SAID LOUDLY HERE.'])
  })

  test('#6 renderPiece without playPiece (or the reverse) is refused at once', () => {
    const mic = fakeMic(fakeClock())
    const base = { hear: async () => '', ask: async () => 'u1', waitReply: async () => null, play: async () => {}, stop: () => {} }
    expect(() => createConverse({ ...base, renderPiece: async () => ({ clip: 1 }) }, { recorder: mic.deps })).toThrow(/renderPiece and playPiece go together \(only renderPiece/)
    expect(() => createConverse({ ...base, playPiece: async () => {} }, { recorder: mic.deps })).toThrow(/only playPiece/)
  })

  test('#7 a piece that fails while it sounds cuts the mouth off (interrupted) before the rest is said another way', async () => {
    const r = piecesRig({ sayRest: true, playFail: t => t === MOON_PIECES[1] ? NotAllowed() : null })
    r.c.send('hi')
    await r.run()
    await r.render(MOON_PIECES[0]!)
    await r.render(MOON_PIECES[1]!)
    await r.end()
    await r.end() // the second fails in the middle
    await r.run(200)
    const after = r.news.slice(r.news.findIndex(n => n.envelope && n.envelope.envelope[0] === MOON_PIECES[1]!.length / 100))
    expect(after.map(n => n.step)).toEqual(['speaking', 'interrupted', 'speaking', 'ended'])
    expect(after[2]!.envelope).toBeUndefined() // said on in another voice, with no envelope of the piece that failed
    expect(r.rest).toEqual([`${MOON_PIECES[1]} ${MOON_PIECES[2]}`])
  })

  test('renderPiece is told which piece it is ({index, of}); `retry: false` is not asked again, nor is a 4xx', async () => {
    const r = piecesRig({ auto: true })
    r.c.send('hi')
    await r.run(200)
    expect(r.renders.map(x => [x.index, x.of])).toEqual([[0, 3], [1, 3], [2, 3]])
    for (const e of [Object.assign(new Error('no'), { retry: false }), Object.assign(new Error('no'), { status: 404 })]) {
      const n = piecesRig({ auto: true, fail: () => e })
      n.c.send('hi')
      await n.run(1000)
      expect(n.renders).toHaveLength(1)
      expect(n.errors).toMatchObject([{ during: 'play', error: e }])
    }
    const again = piecesRig({ auto: true, fail: () => new Error('blip') })
    again.c.send('hi')
    await again.run(1000)
    expect(again.renders).toHaveLength(2) // the control: a plain failure is asked once more
  })

  test('hushed before the first sound: the piece being rendered is aborted, and the turn ends `stopped`', async () => {
    const r = piecesRig()
    r.c.send('hi')
    await r.run()
    const first = r.renders[0]!
    r.c.hush()
    await r.run()
    expect(first.signal.aborted).toBe(true)
    expect(r.c.getState().phase).toBe('idle')
    expect(r.news.at(-1)).toMatchObject({ step: 'ended', reason: 'stopped' })
    await r.render(MOON_PIECES[0]!)
    await r.run(500)
    expect(r.plays).toEqual([])
    expect(r.news.map(n => n.step)).not.toContain('speaking')
    expect(r.errors).toEqual([])
  })

  test('a new question in the middle of an answer: the rest of it is not said, the new answer is', async () => {
    const r = piecesRig({ replies: [{ id: 'b1', text: MOON }, { id: 'b2', text: 'Stars are very far away suns.' }] })
    r.c.send('hi')
    await r.run()
    await r.render(MOON_PIECES[0]!)
    const ahead = r.renders[1]!
    expect(r.c.getState().phase).toBe('speaking')
    expect(r.c.send('and the stars?')).toBe(true)
    await r.run()
    expect(ahead.signal.aborted).toBe(true)
    await r.render(MOON_PIECES[1]!)
    await r.render('Stars are very far away suns.')
    await r.end()
    expect(r.plays).toEqual([MOON_PIECES[0], 'Stars are very far away suns.'])
    expect(r.errors).toEqual([])
  })
})

describe('sentence by sentence: review round 3', () => {
  const NotAllowed = () => new DOMException('play() was not allowed', 'NotAllowedError')
  const status = (n: number) => Object.assign(new Error(`HTTP ${n}`), { status: n })

  test('R3#1 a piece that failed once and then played is not the error: what ended the pieces is (a timeout, or a piece that would not play)', async () => {
    for (const ending of ['timeout', 'not-allowed'] as const) {
      let blips = 0
      const r = piecesRig({
        abortRejects: true,
        fail: t => t === MOON_PIECES[1] && !blips++ ? new Error('blip') : null,
        playFail: t => ending === 'not-allowed' && t === MOON_PIECES[2] ? NotAllowed() : null,
      })
      r.c.send('hi')
      await r.run()
      await r.render(MOON_PIECES[0]!)
      await r.render(MOON_PIECES[1]!) // blip
      await r.run(400) // asked again, RETRY_AFTER_MS on
      await r.render(MOON_PIECES[1]!) // and had
      expect(r.renders.map(x => x.text)).toEqual([MOON_PIECES[0], MOON_PIECES[1], MOON_PIECES[1]])
      await r.end() // the second sounds: it was recovered
      expect(r.plays).toEqual(MOON_PIECES.slice(0, 2))
      await r.end() // the second ends; the third is fetched meanwhile
      if (ending === 'timeout') await r.run(76_000, 1000) // and never comes
      else { await r.render(MOON_PIECES[2]!); await r.end() } // or will not play
      await r.run(200)
      expect(r.errors).toHaveLength(1)
      const e = r.errors[0]!.error as Error
      if (ending === 'timeout') { expect(e.name).toBe('TimeoutError'); expect(e.message).toContain('1 of 3 pieces not said') }
      else expect(e.name).toBe('NotAllowedError')
      expect(e.message).not.toBe('blip')
    }
  })

  test('R3#2 a sayRest that fails is the error itself; why it was needed rides along as `cause`', async () => {
    const own = new Error('the browser voice broke')
    const r = piecesRig({ auto: true, fail: t => t === MOON_PIECES[1] ? status(500) : null, sayRestFail: own })
    r.c.send('hi')
    await r.run(1000)
    expect(r.rest).toEqual([`${MOON_PIECES[1]} ${MOON_PIECES[2]}`])
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]!.error).toBe(own)
    expect(r.errors[0]).toMatchObject({ during: 'play', cause: { status: 500 } })
    expect(r.c.getState().phase).toBe('idle')
  })

  test('R3#3 every hand-over to sayRest is a `fallback` event (why, and from which piece), not an error', async () => {
    // A host that refuses every piece: each answer, all of it, in the other voice. Seen, every time.
    const all = piecesRig({ auto: true, sayRest: true, fail: () => status(422), replies: [{ id: 'b1', text: MOON }, { id: 'b2', text: MOON }] })
    all.c.send('hi')
    await all.run(1000)
    all.c.send('again')
    await all.run(1000)
    expect(all.rest).toEqual([MOON, MOON])
    expect(all.fallbacks).toMatchObject([{ from: 0, of: 3, error: { status: 422 } }, { from: 0, of: 3, error: { status: 422 } }])
    expect(all.errors).toEqual([])
    // From the middle: the piece the rest starts at.
    const mid = piecesRig({ auto: true, sayRest: true, fail: t => t === MOON_PIECES[1] ? status(500) : null })
    mid.c.send('hi')
    await mid.run(1000)
    expect(mid.fallbacks).toMatchObject([{ from: 1, of: 3, error: { status: 500 } }])
    // Control: all said by the pieces is no fallback; without sayRest it is an error, not a fallback.
    const fine = piecesRig({ auto: true, sayRest: true })
    fine.c.send('hi')
    await fine.run(1000)
    expect(fine.fallbacks).toEqual([])
    const none = piecesRig({ auto: true, fail: () => status(422) })
    none.c.send('hi')
    await none.run(1000)
    expect(none.fallbacks).toEqual([])
    expect(none.errors).toHaveLength(1)
  })
})

describe('no leaks', () => {
  test('waiting through many empty looks leaves no abort listeners behind', async () => {
    const proto = AbortSignal.prototype as unknown as { addEventListener: (...a: unknown[]) => void; removeEventListener: (...a: unknown[]) => void }
    const add = proto.addEventListener, remove = proto.removeEventListener
    let live = 0
    proto.addEventListener = function (this: unknown, ...a: unknown[]) { if (a[0] === 'abort') live++; return add.apply(this, a) }
    proto.removeEventListener = function (this: unknown, ...a: unknown[]) { if (a[0] === 'abort') live--; return remove.apply(this, a) }
    try {
      const r = rig({ replies: [...Array(40).fill(null), { id: 'b1', text: 'at last' }] })
      r.c.send('hi')
      await r.run(3000)
      expect(r.replied.map(x => x.id)).toEqual(['b1'])
      expect(r.calls.wait.length).toBe(41)
      expect(live).toBeLessThan(5) // one per look would be 40+
    } finally { proto.addEventListener = add; proto.removeEventListener = remove }
  })

  test('an answer of 30 pieces leaves no abort listener behind', async () => {
    const proto = AbortSignal.prototype as unknown as { addEventListener: (...a: unknown[]) => void; removeEventListener: (...a: unknown[]) => void }
    const add = proto.addEventListener, remove = proto.removeEventListener
    let live = 0
    let most = 0
    proto.addEventListener = function (this: unknown, ...a: unknown[]) { if (a[0] === 'abort') most = Math.max(most, ++live); return add.apply(this, a) }
    proto.removeEventListener = function (this: unknown, ...a: unknown[]) { if (a[0] === 'abort') live--; return remove.apply(this, a) }
    try {
      const text = Array.from({ length: 30 }, (_, i) => `This is piece number ${i + 1} of them all.`).join(' ')
      const r = piecesRig({ auto: true, replies: [{ id: 'b1', text }] })
      r.c.send('hi')
      await r.run(1000)
      expect(r.plays).toHaveLength(30)
      expect(r.c.getState().phase).toBe('idle')
      expect(live).toBe(0)
      expect(most).toBeLessThan(8) // a few at a time, not one per piece
    } finally { proto.addEventListener = add; proto.removeEventListener = remove }
  })
})
