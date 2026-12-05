// lib/call/session: one phone call, driven by synthetic audio and a fake clock. The thread is an
// in-memory list; "the bot" is the test appending an "out" line and saying the thread changed.

import { describe, expect, test } from 'bun:test'
import { CALL_STARTED, CALLER_HUNG_UP, createCallSession, NO_ANSWER_NOTE, type CallLine } from '../src/lib/call/session.ts'
import { wavFromPcm } from '../src/lib/call/pcm.ts'
import type { TranscribeOpts } from '../src/lib/voice/voice.ts'
import { chunks, cough, room, speech } from './call-audio.ts'

function fakeClock() {
  let now = 0
  let seq = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => { timers.set(++seq, { at: now + ms, fn }); return seq },
    clearTimeout: (t: unknown) => { timers.delete(t as number) },
    advance(ms: number) {
      const until = now + ms
      for (;;) {
        const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0]
        if (!next || next[1].at > until) break
        timers.delete(next[0])
        now = next[1].at
        next[1].fn()
      }
      now = until
    },
    get pending() { return timers.size },
  }
}

/** Half a second of silence: what the fake voice "says". */
const PIECE = wavFromPcm(new Uint8Array(16_000))

function setup(o: { heard?: string; earlyFails?: boolean } = {}) {
  const clock = fakeClock()
  const lines: CallLine[] = []
  const frames: (string | Uint8Array)[] = []
  const transcribes: TranscribeOpts[] = []
  const renders: string[] = []
  let closed = 0
  let n = 0
  const session = createCallSession({
    bot: 'helperbot',
    thread: 'call-test',
    voice: {
      async transcribe(audio, type, opts = {}) {
        transcribes.push(opts)
        expect(type).toBe('audio/wav')
        expect(audio.length).toBeGreaterThan(44)
        if (opts.early && o.earlyFails) throw new Error('busy')
        return { text: o.heard ?? 'what time is it', empty: false, ms: 5 }
      },
      async render(text) { renders.push(text); return { wav: PIECE, engine: 'kokoro' as const } },
    },
    post: async text => { const l = { id: `in${++n}`, direction: 'in' as const, text }; lines.push(l); return l },
    read: async () => [...lines],
    send: f => { frames.push(f) },
    close: () => { closed++ },
    ...clock,
    ringMs: 30_000,
  })
  const json = () => frames.filter((f): f is string => typeof f === 'string').map(f => JSON.parse(f) as { type: string; [k: string]: unknown })
  const states = () => json().filter(f => f.type === 'state').map(f => f.state)
  const wavs = () => frames.filter(f => typeof f !== 'string').length
  const bot = async (text: string, extra: Partial<CallLine> = {}) => {
    lines.push({ id: `out${++n}`, direction: 'out', text, ...extra })
    await session.changed()
    await settle()
  }
  const say = async (...parts: Uint8Array[]) => {
    for (const p of parts) for (const c of chunks(p)) session.audio(c)
    await settle()
  }
  return { session, clock, lines, frames, json, states, wavs, transcribes, renders, bot, say, closed: () => closed }
}

/** Let the session's promises (fake voice, thread reads) run. No time passes. */
async function settle() { for (let i = 0; i < 20; i++) await Promise.resolve() }

/** A call the bot has picked up and finished its hello on. */
async function answered(t = setup()) {
  await t.session.start()
  await t.bot('Hello! This is helperbot.')
  t.session.playback(true)
  t.session.playback(false)
  expect(t.session.state).toBe('listening')
  return t
}

describe('a phone call with a bot', () => {
  test('rings until the bot replies; its reply is spoken a piece at a time', async () => {
    const t = setup()
    await t.session.start()
    expect(t.json()[0]).toEqual({ type: 'call', thread: 'call-test', bot: 'helperbot' })
    expect(t.session.state).toBe('ringing')
    expect(t.lines).toEqual([{ id: 'in1', direction: 'in', text: CALL_STARTED }])
    // Talking while it rings goes nowhere.
    await t.say(room(500), speech(800), room(1200))
    expect(t.transcribes).toEqual([])

    await t.bot('Hi there! This is helperbot. What can I do for you today?')
    expect(t.json().some(f => f.type === 'answered')).toBe(true)
    expect(t.session.state).toBe('speaking')
    expect(t.renders.length).toBeGreaterThanOrEqual(1)
    expect(t.wavs()).toBe(t.renders.length)
    expect(t.json().filter(f => f.type === 'said').map(f => f.text).join(' ')).toContain('helperbot')
    t.session.playback(true)
    t.session.playback(false)
    expect(t.session.state).toBe('listening')
  })

  test('nobody picks up in 30 s: a missed call, noted for the bot', async () => {
    const t = setup()
    await t.session.start()
    t.clock.advance(29_999)
    expect(t.session.state).toBe('ringing')
    t.clock.advance(1)
    await settle()
    expect(t.session.state).toBe('ended')
    expect(t.json().at(-1)).toEqual({ type: 'end', reason: 'no-answer' })
    expect(t.closed()).toBe(1)
    expect(t.lines.at(-1)!.text).toBe(NO_ANSWER_NOTE)
    expect(t.clock.pending).toBe(0)
  })

  test('a turn: heard, early transcription used, posted, thinking, answered', async () => {
    const t = await answered()
    await t.say(room(1000), speech(1200))
    expect(t.session.state).toBe('hearing')
    await t.say(room(1500))
    // The 400 ms pause started an early transcription; nobody talked after it, so it IS the turn.
    expect(t.transcribes.map(o => o.early ?? false)).toEqual([true])
    expect(t.transcribes[0]!.bot).toBe('helperbot')
    expect(t.json().find(f => f.type === 'heard')).toEqual({ type: 'heard', text: 'what time is it' })
    expect(t.lines.at(-1)).toMatchObject({ direction: 'in', text: 'what time is it' })
    expect(t.session.state).toBe('thinking')
    expect(t.states()).toEqual(['ringing', 'speaking', 'listening', 'hearing', 'understanding', 'thinking'])

    // Deaf while it thinks.
    await t.say(speech(1000), room(1500))
    expect(t.transcribes.length).toBe(1)

    await t.bot("It's ten past nine.")
    expect(t.session.state).toBe('speaking')
    expect(t.renders.at(-1)).toBe("It's ten past nine.")
  })

  test('an early transcription that fails: the whole clip is transcribed instead', async () => {
    const t = await answered(setup({ earlyFails: true }))
    await t.say(room(1000), speech(1200), room(1500))
    expect(t.transcribes.map(o => o.early ?? false)).toEqual([true, false])
    expect(t.session.state).toBe('thinking')
  })

  test('a cough is not a turn', async () => {
    const t = await answered()
    await t.say(room(1000), cough(), room(2000))
    expect(t.states().slice(-2)).toEqual(['hearing', 'listening']) // it did start a turn, then dropped it
    expect(t.transcribes).toEqual([])
    expect(t.session.state).toBe('listening')
  })

  test('nothing understood: back to listening, nothing posted', async () => {
    const t = await answered(setup({ heard: '' }))
    const before = t.lines.length
    await t.say(room(1000), speech(1200), room(1500))
    expect(t.json().filter(f => f.type === 'heard').at(-1)).toEqual({ type: 'heard', text: '' })
    expect(t.lines.length).toBe(before)
    expect(t.session.state).toBe('listening')
  })

  test('talking over the answer stops it at once and is heard', async () => {
    const t = await answered()
    await t.say(room(1000), speech(1200), room(1500))
    await t.bot('Let me tell you a very long story about the weather. It goes on and on. And on.')
    t.session.playback(true)
    expect(t.session.state).toBe('speaking')
    // The phone plays the answer; the (echo-cancelled) mic hears only the room, then the person.
    await t.say(room(2700), speech(1000))
    expect(t.json().some(f => f.type === 'stop')).toBe(true)
    expect(t.session.state).toBe('hearing')
    await t.say(room(1500))
    expect(t.session.state).toBe('thinking')
    expect(t.lines.filter(l => l.direction === 'in').length).toBe(3)
  })

  test('without playback reports it listens once the pieces should have played', async () => {
    const t = setup()
    await t.session.start()
    await t.bot('Hi.')
    expect(t.session.state).toBe('speaking')
    t.clock.advance(500 + 599) // half a second of audio, plus the grace
    expect(t.session.state).toBe('speaking')
    t.clock.advance(1)
    expect(t.session.state).toBe('listening')
  })

  test('the bot hangs up with end_call: its goodbye is spoken, then the call ends', async () => {
    const t = await answered()
    await t.bot('Bye for now!', { end_call: true })
    expect(t.renders.at(-1)).toBe('Bye for now!')
    const end = t.frames.length - 1
    expect(typeof t.frames[end - 1]).not.toBe('string') // the WAV went out before the end
    expect(t.json().at(-1)).toEqual({ type: 'end', reason: 'bot' })
    expect(t.closed()).toBe(1)
    expect(t.clock.pending).toBe(0)
  })

  test('the caller hangs up: noted for the bot, once', async () => {
    const t = await answered()
    t.session.hangup()
    t.session.hangup()
    await settle()
    expect(t.json().at(-1)).toEqual({ type: 'end', reason: 'hangup' })
    expect(t.lines.filter(l => l.text === CALLER_HUNG_UP).length).toBe(1)
    expect(t.closed()).toBe(1)
    // A late reply is not spoken.
    await t.bot('Hello?')
    expect(t.renders.at(-1)).toBe('Hello! This is helperbot.')
  })

  test('an answer in two lines ("on it", then the result) is all spoken', async () => {
    const t = await answered()
    await t.say(room(1000), speech(1200), room(1500))
    await t.bot('On it.')
    await t.bot('Done: the lights are off.')
    expect(t.renders.slice(-2)).toEqual(['On it.', 'Done: the lights are off.'])
  })
})
