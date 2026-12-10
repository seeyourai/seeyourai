// Live talk in the talk SDK (live-chat.ts, questions.ts, sdk.live) and the turn
// events (turn-news.ts), for holding and live. Manual clock, scripted loudness, fakes.

import { describe, expect, test } from 'bun:test'
import { SPOKEN_SUFFIX, spokenNote, stripSuffix, type ChatLine } from '../packages/talk-sdk/src/browser/conversation.ts'
import { END_PAUSE_MS } from '../packages/talk-sdk/src/browser/endpoint.ts'
import { LEVEL_EVERY_MS, rmsDb, type MeterFrame } from '../packages/talk-sdk/src/browser/level.ts'
import type { LiveOptions, LivePhase } from '../packages/talk-sdk/src/browser/live.ts'
import type { TranscribeOptions, Transcript } from '../packages/talk-sdk/src/browser/live-chat.ts'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { createQuestions, GIVE_UP_MS, QUIET_WAIT_MS, REACTED_WAIT_MS } from '../packages/talk-sdk/src/browser/questions.ts'
import { TAIL_MS, type StreamLike } from '../packages/talk-sdk/src/browser/recorder.ts'
import { createPageSDK, type TalkPhase } from '../packages/talk-sdk/src/browser/sdk.ts'
import type { SpeechEnvelope } from '../packages/talk-sdk/src/browser/speaker.ts'
import type { TurnNews } from '../packages/talk-sdk/src/browser/turn-news.ts'
import { claps, speech as talking, SR, tape } from './talk-sdk-clap-signals.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport, flush } from './talk-sdk-fakes.ts'

const HOST = { ok: true, kokoroOk: true, defaultVoice: 'kokoro:af_heart', voices: ['kokoro:af_heart'] }
const ROOM = -62, VOICE = -24
/** Quiet long enough to end a turn (live talk waits END_PAUSE_MS when it knows nothing of the words). */
const END = END_PAUSE_MS + 200
const SYLLABLES = [-3, 0, -1, -2, -6, -14, -13, -8]

function make(o: { early?: boolean; deny?: string; bytes?: number; envelope?: SpeechEnvelope; noMeter?: boolean; mic?: boolean; live?: LiveOptions } = {}) {
  const clock = fakeClock()
  const mic = fakeMic(clock, { asyncStop: true, deny: o.deny, bytes: o.bytes })
  const speech = fakeSpeech()
  speech.holdSpeech()
  if (o.envelope) {
    const render = speech.out.render
    speech.out.render = async (...a) => ({ ...(await render(...a)), envelope: o.envelope })
  }
  const tr = fakeTransport()
  // What was said last, and whatever a test wants to hold back.
  let heard: Transcript | Error = { text: 'what is a comet' }
  let held: { text: boolean; send: boolean } = { text: false, send: false }
  const waiting: (() => void)[] = []
  const asked: TranscribeOptions[] = []
  const gateOf = (signal?: AbortSignal) => new Promise<void>((res, rej) => {
    waiting.push(res)
    signal?.addEventListener('abort', () => rej(new DOMException('gone', 'AbortError')))
  })
  tr.t.transcribe = async (_b, _bot, to = {}) => {
    asked.push(to)
    if (held.text) await gateOf(to.signal)
    if (heard instanceof Error) throw heard
    return heard
  }
  const send = tr.t.chatSend
  tr.t.chatSend = async (...a) => { const r = await send(...a); if (held.send) await gateOf(); return r }
  let onDb: ((db: number, f?: MeterFrame) => void) | null = null
  let awake = 0
  const { sdk, host } = createPageSDK({
    profile: 'owner', bot: 'sparkbot', kv: memoryKV(), transport: tr.t, speech: speech.out, mic: o.mic ?? true, secure: true,
    recorder: { ...mic.deps, ...(o.noMeter ? {} : { meter: (_s: unknown, fn: (db: number, f?: MeterFrame) => void) => { onDb = fn; return () => { if (onDb === fn) onDb = null } } }) },
    ...(o.live ? { live: o.live } : {}),
    stayAwake: () => { awake++; return () => { awake-- } },
    now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
  })
  host.setVoiceHost({ ...HOST, early: o.early })
  const news: TurnNews[] = []
  sdk.on('turn', n => news.push(n))
  const thread: ChatLine[] = []
  const line = (id: string, direction: 'in' | 'out', text = id) => { thread.push({ id, direction, text, ts: '' }); host.setLines([...thread]) }
  const sound = async (db: number, ms: number) => {
    for (let t = 0; t < ms; t += LEVEL_EVERY_MS) { clock.advance(LEVEL_EVERY_MS); onDb?.(db); await flush(4) }
  }
  const talk = async (ms: number) => { for (let i = 0; i * LEVEL_EVERY_MS < ms; i++) await sound(VOICE + SYLLABLES[i % 8]!, LEVEL_EVERY_MS) }
  /** Real samples (clap clap hears them), in the meter's chunks; the level of the newest 2048, as domMeter. */
  const play = async (x: Float32Array) => {
    const chunk = Math.round((LEVEL_EVERY_MS * SR) / 1000)
    for (let i = chunk; i <= x.length; i += chunk) {
      clock.advance(LEVEL_EVERY_MS)
      onDb?.(rmsDb(x.subarray(Math.max(0, i - 2048), i)), { samples: x.slice(i - chunk, i), sampleRate: SR })
      await flush(4)
    }
  }
  const r = {
    clock, mic, speech, tr, sdk, host, news, thread, line, sound, talk, asked, play,
    /** Time passes; the room stays as it is. */
    wait: async (ms: number) => { while (ms > 0) { const d = Math.min(500, ms); await sound(ROOM, d); ms -= d } },
    heard: (h: Transcript | Error) => { heard = h },
    hold: (what: 'text' | 'send') => { held = { text: false, send: false, [what]: true } },
    let: async () => { held = { text: false, send: false }; for (const f of waiting.splice(0)) f(); await flush(30) },
    /** The bot answers the last line that was sent. */
    reply: async (id: string, text = id) => {
      const last = `in-${tr.sends.length}`
      if (!thread.some(l => l.id === last)) thread.push({ id: last, direction: 'in', text: last, ts: '' })
      line(id, 'out', text)
      await flush(30)
    },
    finish: async () => { speech.finish(); await flush(30) },
    start: async () => { await sdk.live.start(); await sound(ROOM, 300) },
    /** Say something and stop: a turn is under way. */
    say: async (text?: string) => {
      if (text) heard = { text }
      await talk(900)
      await sound(ROOM, END)
      await flush(30)
    },
    /** Say it over the answer that is playing (with headphones: none of it in the mic). */
    over: async () => { await sound(ROOM, 2700); await talk(900); await flush(20) },
    get live() { return sdk.getState().live },
    get phase() { return sdk.getState().phase as TalkPhase },
    get sent() { return tr.sends.map(s => stripSuffix(s.text)) },
    get said() { return speech.said.map(s => s.text) },
    get steps() { return news.map(n => n.reason ? `${n.step}:${n.reason}` : n.step) },
    get metering() { return onDb !== null },
    get awake() { return awake },
  }
  return r
}
type Rig = ReturnType<typeof make>
const closed = (r: Rig) => {
  expect(r.live).toMatchObject({ on: false, phase: 'off' })
  expect(r.mic.tracks.length).toBeGreaterThan(0)
  expect(r.mic.tracks.every(t => t.stopped)).toBe(true)
  expect(r.mic.recorders.every(x => x.state === 'inactive')).toBe(true)
  expect(r.metering).toBe(false)
  expect(r.awake).toBe(0)
}
async function refused(p: Promise<unknown>): Promise<string> {
  try { await p } catch (e) { return (e as Error).message }
  throw new Error('expected a refusal')
}

describe('live talk', () => {
  test('the note says how it was spoken: Live in a browser, then a call in the app', async () => {
    const r = make()
    await r.start()
    await r.say()
    expect(r.tr.sends.at(-1)!.text).toBe('what is a comet' + spokenNote({ mode: 'live', spokenReply: true }))
    await r.reply('r1', 'A ball of ice.')
    await r.finish()
    r.host.setSurface('app-call')
    await r.say('and a star')
    expect(r.tr.sends.at(-1)!.text).toBe('and a star' + spokenNote({ mode: 'call', spokenReply: true }))
    r.host.setSurface(null)
    await r.reply('r2', 'A ball of gas.')
    await r.finish()
    await r.say('and the moon')
    expect(r.tr.sends.at(-1)!.text).toBe('and the moon' + spokenNote({ mode: 'live', spokenReply: true }))
  })

  test('two turns in a row: heard, sent, answered aloud, listening again', async () => {
    const r = make()
    const phases: LivePhase[] = []
    r.sdk.on('live', s => { if (phases.at(-1) !== s.phase) phases.push(s.phase) })
    await r.start()
    expect(r.speech.primes).toBe(1)
    expect(r.awake).toBe(1)
    expect([r.live.on, r.live.phase, r.phase]).toEqual([true, 'listening', 'recording'])
    await r.say()
    expect(r.tr.sends).toEqual([{ bot: 'sparkbot', thread: 'voice', text: 'what is a comet' + SPOKEN_SUFFIX }])
    expect([r.live.phase, r.phase, r.sdk.getState().heard]).toEqual(['busy', 'waiting', 'what is a comet'])
    await r.reply('r1', 'A ball of ice.')
    expect([r.live.phase, r.phase, r.said]).toEqual(['speaking', 'speaking', ['A ball of ice.']])
    await r.finish()
    expect([r.live.phase, r.phase]).toEqual(['listening', 'recording'])
    await r.say('and a star')
    expect(r.sent).toEqual(['what is a comet', 'and a star'])
    await r.reply('r2', 'A ball of gas.')
    expect(r.said).toEqual(['A ball of ice.', 'A ball of gas.'])
    expect(r.sdk.getState().replies.map(l => l.id)).toEqual(['r2'])
    await r.finish()
    await r.sdk.live.stop()
    expect(phases).toEqual(['opening', 'listening', 'hearing', 'busy', 'speaking', 'listening', 'hearing', 'busy', 'speaking', 'listening', 'off'])
    expect([r.live.end, r.phase]).toEqual(['stopped', 'idle'])
    closed(r)
  })

  test('an answer in several lines is one answer; one that comes while listening is spoken too', async () => {
    const r = make()
    await r.start()
    await r.say()
    await r.reply('r1')
    await r.reply('r2')
    expect(r.said).toEqual(['r1'])
    await r.finish()
    expect([r.said, r.live.phase]).toEqual([['r1', 'r2'], 'speaking'])
    await r.finish()
    expect(r.live.phase).toBe('listening')
    await r.wait(2000)
    await r.reply('r3')
    expect([r.said, r.live.phase]).toEqual([['r1', 'r2', 'r3'], 'speaking'])
    await r.finish()
    expect(r.live.phase).toBe('listening')
    // …but not over somebody who is talking.
    await r.talk(600)
    await r.reply('r4')
    expect([r.said.length, r.live.phase]).toEqual([3, 'hearing'])
    expect(r.sdk.getState().replies.map(l => l.id)).toEqual(['r1', 'r2', 'r3', 'r4'])
  })

  test('muted, or not read aloud: straight back to listening', async () => {
    const r = make()
    await r.start()
    await r.sdk.talk.autoSpeak(false)
    await r.say()
    await r.reply('r1')
    expect([r.said, r.live.phase]).toEqual([[], 'listening'])
    expect(r.sdk.getState().replies.map(l => l.id)).toEqual(['r1'])
    let moves = 0
    r.sdk.on('live', () => moves++)
    await r.reply('r2')
    expect([r.live.phase, moves]).toEqual(['listening', 0])
  })

  test('no words in it: nothing is sent, and it listens on', async () => {
    const r = make()
    await r.start()
    r.heard({ text: '', empty: true, reason: 'silence' })
    await r.say()
    expect([r.sent, r.live.phase, r.live.note, r.live.detail]).toEqual([[], 'listening', 'not-heard', 'silence'])
    await r.talk(400)
    expect(r.live.note).toBeNull()
  })

  test('a clip too small to hold anything is not even transcribed', async () => {
    const r = make({ bytes: 100 })
    await r.start()
    await r.say()
    expect([r.asked.length, r.live.phase, r.live.note]).toEqual([0, 'listening', 'not-heard'])
  })

  test('transcribing or sending fails: said so, and it listens on', async () => {
    const r = make()
    await r.start()
    r.heard(new Error('no whisper'))
    await r.say()
    expect([r.live.phase, r.live.note, r.live.detail]).toEqual(['listening', 'failed', 'no whisper'])
    r.tr.failNext(new Error('host down'))
    await r.say('hello')
    expect([r.live.phase, r.live.note, r.live.detail]).toEqual(['listening', 'failed', 'host down'])
    r.tr.ok()
    await r.say('hello again')
    expect(r.sent).toEqual(['hello again'])
  })

  test('only a reaction: after a while that was the answer', async () => {
    const r = make()
    await r.start()
    await r.say()
    r.thread.push({ id: 'in-1', direction: 'in', text: '', ts: '', reactions: [{ emoji: '👍', by: ['bot'] }] })
    r.host.setLines([...r.thread])
    await r.wait(REACTED_WAIT_MS - 1000)
    expect(r.live.phase).toBe('busy')
    await r.wait(2000)
    expect([r.live.phase, r.live.note]).toEqual(['listening', 'reacted'])
  })

  test('no answer: it ends, and a late one lands', async () => {
    const r = make()
    await r.start()
    await r.say()
    await r.wait(GIVE_UP_MS + 1000)
    expect([r.live.end, r.phase, r.sdk.getState().waitStart]).toEqual(['timeout', 'idle', null])
    closed(r)
    await r.reply('late')
    expect(r.sdk.getState().replies.map(l => l.id)).toEqual(['late'])
  })
})

describe('live talk: stopped', () => {
  test('while it opens: the mic that comes later is closed', async () => {
    const r = make()
    r.mic.holdPrompt()
    const p = r.sdk.live.start()
    expect([r.live.phase, r.phase]).toEqual(['opening', 'starting'])
    await r.sdk.live.stop()
    expect([r.live.end, r.phase]).toEqual(['stopped', 'idle'])
    r.mic.grant()
    await p
    closed(r)
  })
  test('while listening, and while they talk: nothing is sent', async () => {
    for (const ms of [0, 900]) {
      const r = make()
      await r.start()
      if (ms) await r.talk(ms)
      expect(r.live.phase).toBe(ms ? 'hearing' : 'listening')
      await r.sdk.live.stop()
      await flush(30)
      expect([r.sent, r.asked.length, r.phase]).toEqual([[], 0, 'idle'])
      closed(r)
    }
  })
  test('while it is transcribed: given up, nothing is sent', async () => {
    const r = make()
    r.hold('text')
    await r.start()
    await r.say()
    expect(r.phase).toBe('transcribing')
    await r.sdk.live.stop()
    expect(r.asked[0]!.signal!.aborted).toBe(true)
    await r.let()
    expect([r.sent, r.phase, r.live.note]).toEqual([[], 'idle', 'not-sent'])
    closed(r)
  })
  test('a host that transcribes it all the same: still nothing is sent', async () => {
    const r = make()
    let give!: (t: Transcript) => void
    r.tr.t.transcribe = () => new Promise(res => { give = res })
    await r.start()
    await r.say()
    await r.sdk.live.stop()
    give({ text: 'too late' })
    await flush(30)
    expect([r.sent, r.sdk.getState().heard]).toEqual([[], ''])
  })
  test('while it is sent: the answer lands silently', async () => {
    const r = make()
    r.hold('send')
    await r.start()
    await r.say()
    expect(r.phase).toBe('sending')
    await r.sdk.live.stop()
    expect(r.phase).toBe('idle')
    await r.let()
    expect(r.phase).toBe('waiting')
    await r.reply('r1')
    expect([r.sdk.getState().replies.map(l => l.id), r.said, r.phase]).toEqual([['r1'], [], 'idle'])
    closed(r)
  })
  test('while it waits: the answer lands silently', async () => {
    const r = make()
    await r.start()
    await r.say()
    await r.sdk.live.stop()
    expect([r.live.end, r.phase]).toEqual(['stopped', 'waiting'])
    closed(r)
    await r.reply('r1')
    await r.reply('r2')
    expect([r.sdk.getState().replies.map(l => l.id), r.said, r.phase]).toEqual([['r1', 'r2'], [], 'idle'])
    // Ending a call does not leave read-aloud switched on for chat (typed or voice message).
    await r.sdk.chat.send('typed')
    await r.reply('r3')
    expect(r.said).toEqual([])
    expect(r.sdk.getState().voice.speakReplies).toBe(false)
    await r.sdk.talk.start(); await flush(); r.clock.advance(1000)
    await r.sdk.talk.stop(); r.clock.advance(TAIL_MS); await flush(30)
    expect(r.tr.sends.at(-1)!.text).toBe('what is a comet' + spokenNote({ mode: 'clip', spokenReply: false }))
    await r.reply('r4')
    expect(r.said).toEqual([])
  })
  test('while it speaks: silent at once, and so is the rest', async () => {
    const r = make()
    await r.start()
    await r.say()
    await r.reply('r1')
    await r.reply('r2')
    await r.sdk.live.stop()
    expect([r.sdk.getState().speaking, r.phase]).toEqual([false, 'idle'])
    await flush(30)
    await r.reply('r3')
    expect(r.said).toEqual(['r1'])
    closed(r)
  })
  test('off means quiet: whatever the bot says later is shown, not said', async () => {
    const off: [string, (r: Rig) => unknown][] = [
      ['stopped', r => r.sdk.live.stop()],
      ['hidden', r => r.host.hidden()],
      ['idle', r => r.wait(61_000)],
      ['stopped, talking', async r => { await r.talk(900); await r.sdk.live.stop() }],
      ['hidden, transcribing', async r => { r.hold('text'); await r.say('second'); r.host.hidden(); await r.let() }],
    ]
    for (const [name, end] of off) {
      const r = make()
      await r.start()
      await r.say()
      await r.reply('r1')
      await r.finish()
      await end(r)
      closed(r)
      await r.reply('r2')
      r.clock.advance(3_600_000)
      await r.reply('r3')
      expect([name, r.said, r.phase]).toEqual([name, ['r1'], 'idle'])
      expect(r.sdk.getState().replies.map(l => l.id)).toEqual(['r1', 'r2', 'r3'])
      // Ending a call does not leave read-aloud switched on for chat.
      await r.sdk.chat.send('typed')
      await r.reply('r4')
      expect([name, r.said]).toEqual([name, ['r1']])
    }
  })
  test('off means quiet: also for what was asked before it was on, or was still being sent', async () => {
    const held = make()
    await held.sdk.talk.start(); await flush(); held.clock.advance(1000)
    await held.sdk.talk.stop(); held.clock.advance(TAIL_MS); await flush(30)
    await held.start()
    await held.sdk.live.stop()
    await held.reply('r1')
    expect([held.said, held.sdk.getState().replies.length]).toEqual([[], 1])
    const typed = make()
    await typed.start()
    typed.hold('send')
    const p = typed.sdk.chat.send('typed')
    await flush()
    await typed.sdk.live.stop()
    await typed.let()
    await p
    await typed.reply('r1')
    expect([typed.said, typed.sdk.getState().replies.length]).toEqual([[], 1])
  })
  test('hidden, idle, refused, the mic lost, left for good: each says why', async () => {
    const hidden = make()
    await hidden.start()
    await hidden.say()
    hidden.host.hidden()
    expect(hidden.live.end).toBe('hidden')
    closed(hidden)
    const idle = make()
    await idle.start()
    await idle.wait(61_000)
    expect(idle.live.end).toBe('idle')
    closed(idle)
    const no = make({ deny: 'NotAllowedError' })
    await no.sdk.live.start()
    expect([no.live.end, no.live.detail, no.phase]).toEqual(['mic-blocked', 'NotAllowedError: denied', 'idle'])
    const lost = make()
    await lost.start()
    lost.mic.tracks[0]!.stop()
    await lost.sound(ROOM, 600)
    expect(lost.live.end).toBe('mic-lost')
    const gone = make()
    await gone.start()
    await gone.say()
    gone.host.dispose()
    closed(gone)
    await gone.sdk.live.start()
    expect(gone.mic.tracks).toHaveLength(1)
  })
  test('why it ended is forgotten when something else begins', async () => {
    const r = make()
    await r.start()
    await r.sdk.live.stop()
    await r.start()
    expect(r.live.end).toBeNull()
    await r.sdk.live.stop()
    await r.sdk.talk.start()
    expect(r.live.end).toBeNull()
  })
})

describe('live talk: who answers what', () => {
  test('talked over: the voice stops, the next line is sent, its answer is spoken', async () => {
    const r = make()
    await r.start()
    await r.say()
    await r.reply('r1')
    await r.over()
    expect([r.live.phase, r.sdk.getState().speaking]).toEqual(['hearing', false])
    r.heard({ text: 'no, the other one' })
    await r.sound(ROOM, END)
    expect(r.sent).toEqual(['what is a comet', 'no, the other one'])
    await r.reply('r2')
    expect(r.said).toEqual(['r1', 'r2'])
  })
  test('talked on while it thinks: the new line is sent at once, after the first, and the answer is read once', async () => {
    const r = make()
    await r.start()
    await r.say('What is the weather')
    expect([r.sent, r.live.phase]).toEqual([['What is the weather'], 'busy'])
    await r.say('for tomorrow in the park')
    // Not queued behind its own question: sent straight away, in the order it was said.
    expect([r.sent, r.live.note]).toEqual([['What is the weather', 'for tomorrow in the park'], null])
    await r.reply('r1', 'Sunny, and warm.')
    expect([r.said, r.live.phase]).toEqual([['Sunny, and warm.'], 'speaking'])
    await r.finish()
    expect(r.live.phase).toBe('listening')
    expect(r.said).toEqual(['Sunny, and warm.'])
  })
  test('talked on while the first line is still being sent: both go, in the order they were said', async () => {
    const r = make()
    await r.start()
    r.hold('send')
    await r.say('first part')
    await r.say('second part')
    expect(r.sent).toEqual(['first part'])
    await r.let()
    expect(r.sent).toEqual(['first part', 'second part'])
  })
  test('a sound while it thinks that has no words: nothing is sent, the turn under way is not touched', async () => {
    const r = make()
    await r.start()
    await r.say('what is a comet')
    r.heard({ text: '', empty: true })
    await r.say()
    expect(r.sent).toEqual(['what is a comet'])
    await r.reply('r1')
    expect([r.said, r.live.phase]).toEqual([['r1'], 'speaking'])
  })
  test('its own voice coming back into the mic is not sent, and the page says so', async () => {
    const r = make()
    await r.start()
    await r.say()
    await r.reply('r1', 'A comet is a ball of ice and dust.')
    await r.over()
    r.heard({ text: 'a ball of ice and dust' })
    await r.sound(ROOM, END)
    expect([r.sent, r.live.note, r.live.detail]).toEqual([['what is a comet'], 'echo', 'a ball of ice and dust'])
    // A short word over it is always somebody.
    r.heard({ text: 'stop' })
    await r.say()
    expect(r.sent).toEqual(['what is a comet', 'stop'])
  })
  test('the pause that ends a turn is END_PAUSE_MS (not the 900 ms a raw detector uses)', async () => {
    const r = make()
    await r.start()
    await r.talk(900)
    await r.sound(ROOM, 1000)
    expect([r.sent, r.live.phase]).toEqual([[], 'hearing']) // a thinking pause mid-sentence does not end it
    await r.sound(ROOM, END_PAUSE_MS - 1000 + 200)
    await flush(30)
    expect(r.sent).toEqual(['what is a comet'])
  })
  test('with early words, a finished sentence ends sooner and an unfinished one waits', async () => {
    const r = make({ early: true })
    await r.start()
    r.heard({ text: "I'm just going to" })
    await r.talk(900)
    await r.sound(ROOM, END_PAUSE_MS + 200)
    expect([r.sent, r.live.phase]).toEqual([[], 'hearing'])
    r.heard({ text: "I'm just going to check the weather." })
    await r.talk(600)
    await r.sound(ROOM, 1200)
    await flush(30)
    expect(r.sent).toEqual(["I'm just going to check the weather."])
  })
  test('the rest of an answer that was talked over lands, silently', async () => {
    const r = make()
    await r.start()
    await r.say()
    await r.reply('r1')
    await r.over()
    expect(r.live.phase).toBe('hearing')
    await r.reply('r1b')
    expect([r.said, r.sdk.getState().replies.map(l => l.id)]).toEqual([['r1'], ['r1', 'r1b']])
  })
  test('more of the last answer while the next line is sent: shown, not taken for its answer', async () => {
    const r = make()
    await r.start()
    await r.say()
    await r.reply('r1')
    await r.finish()
    r.hold('send')
    await r.say('second')
    r.line('r1b', 'out')
    await r.let()
    expect([r.said, r.phase, r.sdk.getState().replies]).toEqual([['r1'], 'waiting', []])
    await r.reply('r2')
    expect(r.said).toEqual(['r1', 'r2'])
  })
  test('stopped while waiting, and on again: the next line waits for the late answer', async () => {
    const r = make()
    await r.start()
    await r.say('first')
    await r.sdk.live.stop()
    await r.start()
    await r.say('second')
    expect([r.sent, r.live.note, r.phase]).toEqual([['first'], 'queued', 'waiting'])
    await r.reply('late')
    expect([r.sent, r.live.note, r.said]).toEqual([['first', 'second'], null, []])
    expect(r.sdk.getState().replies).toEqual([])
    await r.reply('r2')
    expect(r.said).toEqual(['r2'])
  })
  const asked = async (r: Rig) => { // held, and not answered yet
    r.heard({ text: 'first' })
    await r.sdk.talk.start(); await flush(); r.clock.advance(1000)
    await r.sdk.talk.stop(); r.clock.advance(TAIL_MS); await flush(30)
  }
  test('queued: the answer that comes first is shown under its own question and read out, then the line is sent', async () => {
    const r = make()
    await asked(r)
    await r.start()
    await r.say('second')
    expect([r.sent, r.live.note, r.live.detail, r.sdk.getState().heard]).toEqual([['first'], 'queued', 'second', 'first'])
    await r.reply('r1')
    await r.reply('r1b')
    expect([r.sent, r.said, r.live.phase, r.sdk.getState().heard]).toEqual([['first'], ['r1'], 'busy', 'first'])
    expect(r.sdk.getState().replies.map(l => l.id)).toEqual(['r1', 'r1b'])
    expect(r.news.at(-1)!.step).toBe('speaking')
    await r.finish()
    expect(r.said).toEqual(['r1', 'r1b'])
    await r.finish()
    expect([r.sent, r.live.note, r.sdk.getState().heard, r.sdk.getState().replies]).toEqual([['first', 'second'], null, 'second', []])
    expect(r.steps.slice(-2)).toEqual(['speaking', 'thinking'])
    await r.reply('r2')
    expect([r.said, r.live.phase]).toEqual([['r1', 'r1b', 'r2'], 'speaking'])
  })
  test('queued, with the sound off: sent as soon as the answer is there', async () => {
    const r = make()
    await r.sdk.talk.autoSpeak(false)
    await asked(r)
    await r.start()
    await r.say('second')
    await r.reply('r1')
    expect([r.sent, r.said, r.live.phase]).toEqual([['first', 'second'], [], 'busy'])
  })
  test('queued, and the answer before it is cut off: the line is sent', async () => {
    const r = make()
    await asked(r)
    await r.start()
    await r.say('second')
    await r.reply('r1')
    await r.reply('r1b')
    await r.sdk.hush()
    await flush(30)
    expect([r.sent, r.said]).toEqual([['first', 'second'], ['r1']])
  })
  test('off before a finished line was sent: it says so, and the line is not taken for a question', async () => {
    for (const how of ['text', 'queue', 'read'] as const) {
      for (const end of ['stopped', 'hidden'] as const) {
        const r = make()
        await asked(r)
        if (how === 'text') { await r.reply('r1'); await r.finish(); r.hold('text') }
        await r.start()
        await r.say('second')
        if (how === 'read') { await r.reply('r1'); expect(r.sdk.getState().speaking).toBe(true) }
        if (end === 'hidden') r.host.hidden(); else await r.sdk.live.stop()
        expect([how, r.live.end, r.live.note, r.sdk.getState().heard]).toEqual([how, end, 'not-sent', 'first'])
        await r.let()
        if (how === 'queue') await r.reply('late')
        expect([how, r.sent, r.phase, r.sdk.getState().speaking]).toEqual([how, ['first'], 'idle', false])
        expect(r.sdk.getState().replies.map(l => l.id)).toEqual([how === 'queue' ? 'late' : 'r1'])
        closed(r)
        await r.start()
        expect(r.live.note).toBeNull()
      }
    }
  })
  test('a line two claps threw away (held at its length limit, so busy) is not called not-sent when live talk then stops', async () => {
    const r = make({ live: { clap: true, maxTurnMs: 2400 } })
    await r.start()
    // Talking, then two claps; the limit comes between them, so its clip waits for them, and is dropped.
    await r.play(tape(4500).room(-65).add(100, talking(1800)).add(1935, claps(2, 300)).x)
    expect([r.live.phase, r.sent]).toEqual(['paused', []])
    await r.sdk.live.stop()
    expect([r.live.end, r.live.note]).toEqual(['stopped', null])
  })
  test('off with nothing finished and unsent: it does not say so', async () => {
    const r = make()
    await r.start()
    await r.talk(600)
    await r.sdk.live.stop()
    expect(r.live.note).toBeNull()
    await r.start()
    r.heard({ text: '', empty: true, reason: 'silence' })
    await r.say()
    await r.sdk.live.stop()
    expect(r.live.note).toBeNull()
    await r.start()
    await r.say('sent')
    await r.sdk.live.stop()
    expect([r.sent, r.live.note]).toEqual([['sent'], null])
    await r.reply('r1')
    r.tr.failNext(new Error('host down'))
    await r.start()
    await r.say('lost')
    expect(r.live.note).toBe('failed')
    await r.sdk.live.stop()
    expect(r.live.note).toBeNull()
  })
  test('it waits for an earlier answer only so long', async () => {
    const r = make()
    await r.sdk.chat.send('typed, never answered')
    await r.start()
    await r.say('second')
    expect(r.live.note).toBe('queued')
    await r.wait(GIVE_UP_MS)
    expect(r.sent).toEqual(['typed, never answered', 'second'])
  })
  test('a question held before live was started is answered in it', async () => {
    const r = make()
    await r.sdk.talk.start(); await flush(); r.clock.advance(1000)
    await r.sdk.talk.stop(); r.clock.advance(TAIL_MS); await flush(30)
    expect(r.phase).toBe('waiting')
    await r.start()
    await r.reply('r1')
    expect([r.said, r.live.phase]).toEqual([['r1'], 'speaking'])
  })
  test('another bot in the middle of a turn: off, nothing of it is taken for the new one', async () => {
    for (const step of ['text', 'send', 'wait', 'speak'] as const) {
      const r = make()
      if (step === 'text' || step === 'send') r.hold(step)
      await r.start()
      await r.say()
      if (step === 'speak') await r.reply('r1')
      r.host.setBot('otherbot')
      expect([r.live.end, r.phase, r.sdk.getState().speaking]).toEqual(['bot-changed', 'idle', false])
      closed(r)
      const sends = r.sent.length
      await r.let()
      r.thread.length = 0
      r.line('in-1', 'in')
      r.line('x', 'out')
      await flush(30)
      expect([r.sent.length, r.sdk.getState().replies, r.phase]).toEqual([sends, [], 'idle'])
      expect(sends).toBe(step === 'text' ? 0 : 1)
      // The new bot starts with nothing to wait for.
      await r.start()
      await r.say('hi')
      expect(r.tr.sends.at(-1)).toMatchObject({ bot: 'otherbot' })
    }
  })
  test('what another bot was asked is not waited for', async () => {
    const r = make()
    await r.sdk.chat.send('typed, never answered')
    r.host.setBot('otherbot')
    await r.start()
    await r.say('hi')
    expect(r.tr.sends.at(-1)!.bot).toBe('otherbot')
  })
  test('typed while it waits: both answers come, in their order', async () => {
    const r = make()
    await r.start()
    await r.say('spoken')
    await r.sdk.chat.send('typed')
    expect([r.live.phase, r.phase, r.sdk.getState().heard]).toEqual(['busy', 'waiting', 'spoken'])
    r.line('in-1', 'in'); r.line('in-2', 'in')
    r.line('r1', 'out')
    await flush(30)
    expect(r.said).toEqual(['r1'])
    r.line('r2', 'out')
    await r.finish()
    expect(r.said).toEqual(['r1', 'r2'])
  })
  test('typed while it listens: its answer is spoken; a quiet line is not', async () => {
    const r = make()
    await r.start()
    await r.sdk.chat.send('typed')
    await r.reply('r1')
    expect([r.said, r.live.phase]).toEqual([['r1'], 'speaking'])
    await r.finish()
    await r.sdk.chat.send('read it', { quiet: true })
    await r.reply('r2')
    expect([r.said, r.live.phase]).toEqual([['r1'], 'listening'])
  })
  test('typed while it speaks: it stops reading, all of it', async () => {
    const r = make()
    await r.start()
    await r.say()
    await r.reply('r1')
    await r.reply('r1b')
    await r.sdk.chat.send('typed', { quiet: true })
    await flush(30)
    expect([r.said, r.live.phase]).toEqual([['r1'], 'listening'])
  })
})

describe('live talk and the rest', () => {
  test('holding is refused while it is on; live while a recording is on its way', async () => {
    const r = make()
    await r.start()
    expect(await refused(r.sdk.talk.start())).toBe('live talk is on')
    await r.sdk.talk.stop()
    await r.sdk.talk.cancel()
    await r.sdk.live.start()
    expect([r.live.phase, r.mic.tracks.length]).toEqual(['listening', 1])
    await r.sdk.live.stop()
    await r.sdk.talk.start()
    await flush()
    expect(await refused(r.sdk.live.start())).toBe('busy with the last question')
    expect(r.phase).toBe('recording')
    r.clock.advance(1000)
    await r.sdk.talk.stop(); r.clock.advance(TAIL_MS); await flush(30)
    expect(r.sent).toEqual(['what is a comet'])
  })
  test('a sample asked for while it speaks does not touch the answer', async () => {
    const r = make()
    await r.start()
    await r.say()
    await r.reply('r1')
    const primes = r.speech.primes
    await r.sdk.voice.sample()
    await r.sdk.voice.set({ pitch: 1.2 }, { sample: true })
    await flush(30)
    expect([r.speech.primes - primes, r.said, r.live.phase, r.sdk.getState().speaking]).toEqual([0, ['r1'], 'speaking', true])
    await r.finish()
    await r.sdk.voice.sample()
    await flush(30)
    expect([r.speech.primes - primes, r.said.length]).toEqual([1, 2])
  })
  test('a listener that starts the other one in the middle of a start: only one microphone', async () => {
    const r = make()
    await r.sdk.voice.set({ speakReplies: true })
    await r.sdk.chat.send('first')
    await r.reply('r1')
    const why: string[] = []
    let once = true
    r.sdk.on('turn', n => { if (n.step !== 'speaking' && once) { once = false; r.sdk.talk.start().catch(e => why.push(e.message)) } })
    await r.start()
    expect([why, r.mic.tracks.length, r.live.phase]).toEqual([['live talk is on'], 1, 'listening'])
    await r.sdk.live.stop()
    closed(r)
    const h = make()
    await h.sdk.voice.set({ speakReplies: true })
    await h.sdk.chat.send('first')
    await h.reply('r1')
    let twice = true
    h.sdk.on('turn', n => { if (n.step === 'ended' && twice) { twice = false; void h.sdk.live.start() } })
    expect(await refused(h.sdk.talk.start())).toBe('live talk is on')
    await h.sound(ROOM, 300)
    expect([h.mic.tracks.length, h.live.phase, h.news.at(-1)!.mode]).toEqual([1, 'listening', 'live'])
    await h.sdk.live.stop()
    closed(h)
  })
  test('a recorder that is a class instance', async () => {
    const clock = fakeClock()
    const mic = fakeMic(clock, { asyncStop: true })
    class Rec {
      #deps = mic.deps
      off = 0
      hide: (() => void) | null = null
      getStream() { return this.#deps.getStream() }
      makeRecorder(s: StreamLike, m: string) { return this.#deps.makeRecorder(s, m) }
      mime() { return this.#deps.mime() }
      now() { return this.#deps.now() }
      setTimeout(fn: () => void, ms: number) { return this.#deps.setTimeout(fn, ms) }
      clearTimeout(t: unknown) { this.#deps.clearTimeout(t) }
      meter(_s: StreamLike, fn: (db: number) => void) { fn(this.#deps.now() ? ROOM : 0); return () => {} }
      meterOff() { this.off++ }
      onHidden(fn: () => void) { this.hide = fn; return () => { this.hide = null } }
    }
    const recorder = new Rec()
    const { sdk } = createPageSDK({
      profile: 'owner', bot: 'sparkbot', kv: memoryKV(), transport: fakeTransport().t, recorder, speech: fakeSpeech().out,
      mic: true, secure: true, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    })
    const off = recorder.off
    await sdk.live.start()
    expect(sdk.getState().live.phase).toBe('listening')
    recorder.hide!()
    expect([sdk.getState().live.end, recorder.off > off, mic.tracks[0]!.stopped]).toEqual(['hidden', true, true])
  })
  test('host.setLive: limits for the next live talk only; a host that never calls it is unchanged', async () => {
    const plain = make()
    await plain.start()
    expect(plain.host.keepsWhenHidden()).toBe(false)
    await plain.wait(61_000)
    expect(plain.live).toMatchObject({ on: false, end: 'idle' })

    const r = make()
    r.host.setLive({ keepWhenHidden: true, idleOffMs: Infinity })
    await r.start()
    expect(r.host.keepsWhenHidden()).toBe(true)
    await r.wait(300_000)
    expect(r.live).toMatchObject({ on: true, phase: 'listening' })
    r.host.setLive(null) // what is on keeps the limits it began with
    expect(r.host.keepsWhenHidden()).toBe(true)
    await r.sdk.live.stop()
    expect(r.host.keepsWhenHidden()).toBe(false)
    await r.start()
    expect(r.host.keepsWhenHidden()).toBe(false)
    await r.wait(61_000)
    expect(r.live).toMatchObject({ on: false, end: 'idle' })
  })
  test('the warm mic of a hold is handed back first', async () => {
    const r = make()
    await r.sdk.talk.start(); await flush(); r.clock.advance(1000)
    await r.sdk.talk.stop(); r.clock.advance(TAIL_MS); await flush(30)
    expect(r.mic.tracks[0]!.stopped).toBe(false)
    await r.start()
    expect(r.mic.tracks.map(t => t.stopped)).toEqual([true, false])
  })
  test('what it needs', async () => {
    expect(await refused(make({ mic: false }).sdk.live.start())).toBe('this browser cannot record')
    expect(await refused(make({ noMeter: true }).sdk.live.start())).toBe('there is no level meter')
    expect([make().sdk.live.missing(), make({ mic: false }).sdk.live.missing(), make({ noMeter: true }).sdk.live.missing()]).toEqual([null, 'mic', 'meter'])
    const r = make()
    r.host.setBot(null)
    expect(await refused(r.sdk.live.start())).toBe('no agent to talk to')
  })
  test('early transcription only with a host that knows it; what it heard is used', async () => {
    const old = make()
    await old.start()
    await old.say()
    expect(old.asked.map(a => !!a.early)).toEqual([false])
    const r = make({ early: true })
    await r.start()
    await r.say('early words')
    expect([r.asked.map(a => !!a.early), r.sent]).toEqual([[true], ['early words']])
  })
  test('an early clip that was refused, or had no words: the whole one decides', async () => {
    for (const first of [new Error('429'), { text: '', empty: true }] as const) {
      const r = make({ early: true })
      const t = r.tr.t.transcribe
      r.tr.t.transcribe = async (b, bot, to) => {
        const all = await t(b, bot, to)
        if (!to?.early) return all
        if (first instanceof Error) throw first
        return first
      }
      await r.start()
      await r.say()
      expect([r.asked.map(a => !!a.early), r.sent]).toEqual([[true, false], ['what is a comet']])
    }
  })
  test('something said on request: only while it listens, and its mic is deaf to it', async () => {
    const r = make()
    await r.start()
    const p = r.sdk.speak('a joke')
    await flush(30)
    expect([r.said, r.live.phase]).toEqual([['a joke'], 'speaking'])
    expect(await r.sdk.speak('another')).toBe('muted')
    await r.finish()
    expect(await p).toBe('done')
    expect(r.live.phase).toBe('listening')
    await r.talk(600)
    expect(await r.sdk.speak('over you')).toBe('muted')
    expect([r.live.phase, r.said]).toEqual(['hearing', ['a joke']])
  })
  test('levels come while it listens, and while it thinks (it still listens then); they stop when it is off', async () => {
    const r = make()
    const got: (boolean | null)[] = []
    r.sdk.on('level', l => got.push(l && l.heard))
    await r.start()
    expect(got.at(-1)).toBe(false)
    await r.talk(600)
    expect(got.at(-1)).toBe(true)
    await r.sound(ROOM, END)
    expect([r.live.phase, got.at(-1)]).toEqual(['busy', false])
    await r.sdk.live.stop()
    expect(got.at(-1)).toBeNull()
  })
})

describe('turn events', () => {
  test('a full turn, held', async () => {
    const envelope = { windowMs: 20, envelope: [0, .5, 1] }
    const r = make({ envelope })
    await r.sdk.voice.set({ speakReplies: true })
    await r.sdk.talk.start(); await flush()
    await r.talk(600)
    await r.sdk.talk.stop(); r.clock.advance(TAIL_MS); await flush(30)
    await r.reply('r1')
    await r.finish()
    expect(r.steps).toEqual(['ready', 'listening', 'hearing', 'understanding', 'thinking', 'speaking', 'speaking', 'ended:done'])
    expect(r.news.every(n => n.mode === 'hold')).toBe(true)
    expect(r.news.filter(n => n.step === 'speaking').map(n => n.envelope)).toEqual([undefined, envelope])
  })
  test('held: a pause between words is listening again', async () => {
    const r = make()
    await r.sdk.talk.start(); await flush()
    await r.talk(600)
    await r.sound(ROOM, 500)
    await r.talk(300)
    expect(r.steps).toEqual(['ready', 'listening', 'hearing'])
    await r.sound(ROOM, END)
    expect(r.steps.slice(3)).toEqual(['listening'])
  })
  test('held: pressing again right after letting go carries on', async () => {
    const r = make()
    await r.sdk.talk.start(); await flush(); r.clock.advance(1000)
    await r.sdk.talk.stop()
    await r.sdk.talk.start(); await flush(); r.clock.advance(1000)
    await r.sdk.talk.stop(); r.clock.advance(TAIL_MS); await flush(30)
    expect(r.steps).toEqual(['ready', 'listening', 'understanding', 'listening', 'understanding', 'thinking'])
  })
  test('interrupted, held: pressing while it speaks', async () => {
    const r = make()
    await r.sdk.voice.set({ speakReplies: true })
    await r.sdk.chat.send('typed')
    await r.reply('r1')
    await r.sdk.talk.start(); await flush()
    expect(r.steps).toEqual(['thinking', 'speaking', 'interrupted', 'ended:replaced', 'ready', 'listening'])
    expect(r.news.map(n => n.mode)).toEqual(['typed', 'typed', 'typed', 'typed', 'hold', 'hold'])
  })
  test('held: why nothing came of it', async () => {
    const tap = make()
    await tap.sdk.talk.start(); await flush()
    await tap.sdk.talk.stop()
    expect(tap.steps).toEqual(['ready', 'listening', 'ended:tap'])
    const no = make({ deny: 'NotAllowedError' })
    await no.sdk.talk.start(); await flush()
    expect(no.steps).toEqual(['ended:mic-blocked'])
    const hid = make()
    await hid.sdk.talk.start(); await flush()
    hid.host.hidden()
    expect(hid.steps.at(-1)).toBe('ended:hidden')
    for (const [h, why] of [[{ text: '', empty: true, reason: 'silence' }, 'not-heard'], [new Error('no'), 'failed']] as const) {
      const r = make()
      r.heard(h)
      await r.sdk.talk.start(); await flush(); r.clock.advance(1000)
      await r.sdk.talk.stop(); r.clock.advance(TAIL_MS); await flush(30)
      expect(r.steps).toEqual(['ready', 'listening', 'understanding', `ended:${why}`])
    }
    const late = make()
    await late.sdk.voice.set({ speakReplies: true })
    await late.sdk.chat.send('typed')
    late.clock.advance(GIVE_UP_MS)
    expect(late.steps).toEqual(['thinking', 'ended:timeout'])
    await late.reply('r1')
    await late.finish()
    expect(late.steps.slice(2)).toEqual(['speaking', 'ended:done'])
    expect(late.news.at(-1)!.mode).toBe('say')
  })
  test('held: a muted answer, another bot, gone', async () => {
    const r = make()
    await r.sdk.voice.set({ muted: true })
    await r.sdk.chat.send('typed')
    await r.reply('r1')
    expect(r.steps).toEqual(['thinking', 'ended:done'])
    await r.sdk.chat.send('typed')
    r.host.setBot('otherbot')
    expect(r.steps.slice(2)).toEqual(['thinking', 'ended:bot-changed'])
    r.host.dispose()
    expect(r.steps).toHaveLength(4)
  })
  test('a full turn and the next, live', async () => {
    const r = make()
    await r.start()
    await r.say()
    await r.reply('r1')
    await r.finish()
    r.heard({ text: '', empty: true })
    await r.say()
    await r.sdk.live.stop()
    expect(r.steps).toEqual([
      'ready', 'listening', 'hearing', 'understanding', 'thinking', 'speaking',
      'listening:done', 'hearing', 'understanding', 'listening:not-heard', 'ended:stopped',
    ])
    expect(r.news.every(n => n.mode === 'live')).toBe(true)
  })
  test('interrupted, live: talked over, then stopped in the middle of the next answer', async () => {
    const r = make()
    await r.start()
    await r.say()
    await r.reply('r1')
    await r.over()
    await r.sound(ROOM, END)
    await r.reply('r2')
    await r.sdk.live.stop()
    expect(r.steps).toEqual([
      'ready', 'listening', 'hearing', 'understanding', 'thinking', 'speaking', 'interrupted',
      'hearing', 'understanding', 'thinking', 'speaking', 'interrupted', 'ended:stopped',
    ])
  })
  test('live: it could not start', async () => {
    const r = make({ deny: 'NotAllowedError' })
    await r.sdk.live.start()
    expect(r.steps).toEqual(['ended:mic-blocked'])
  })
})

describe('questions', () => {
  const at = () => { const clock = fakeClock(); return { clock, q: createQuestions(clock) } }
  const out = (id: string): ChatLine => ({ id, direction: 'out', text: '', ts: '' })
  const sent = (id: string): ChatLine => ({ id, direction: 'in', text: '', ts: '' })
  test('a line of the bot answers what was asked before it, not after', () => {
    const { q } = at()
    const a = q.ask(), b = q.ask()
    q.sent(a, 'a'); q.sent(b, 'b')
    q.lines([out('x'), sent('a')])
    expect([a.outcome, b.outcome]).toEqual([null, null])
    q.lines([out('x'), sent('a'), out('r'), sent('b')])
    expect([a.outcome, b.outcome, q.open]).toEqual(['answered', null, true])
    q.lines([sent('a'), out('r'), sent('b'), out('s')])
    expect(q.open).toBe(false)
  })
  test('a quiet line is waited for less', () => {
    const { clock, q } = at()
    q.sent(q.ask(true), 'a')
    clock.advance(QUIET_WAIT_MS - 1)
    expect(q.open).toBe(true)
    clock.advance(1)
    expect(q.open).toBe(false)
  })
  test('waiting ends with the answer, the time, or the signal, and leaves no timer', async () => {
    const { clock, q } = at()
    const ac = new AbortController()
    const a = q.ask(), b = q.ask()
    q.sent(a, 'a'); q.sent(b, 'b')
    const got: unknown[] = []
    void q.outcome(a, ac.signal).then(o => got.push(o))
    void q.settled(ac.signal).then(() => got.push('settled'))
    q.lines([sent('a'), out('r'), sent('b')])
    await flush()
    expect(got).toEqual(['answered'])
    ac.abort()
    await flush()
    expect([got, clock.pending()]).toEqual([['answered', 'settled'], 0])
    expect(await q.outcome(b, ac.signal)).toBeNull()
    const o = q.outcome(b, new AbortController().signal)
    clock.advance(GIVE_UP_MS)
    expect([await o, clock.pending()]).toEqual(['timeout', 0])
  })
})

describe('the page greets as the call begins (host.greet)', () => {
  test('it is spoken through the voice, can be talked over, and is told to the bot with the first question only', async () => {
    const r = make()
    await r.start()
    expect(await Promise.race([r.host.greet('Hi, sparkbot here.'), flush(30).then(() => 'held')])).toBe('held')
    expect(r.said).toEqual(['Hi, sparkbot here.'])
    expect(r.live.phase).toBe('speaking')
    await r.finish()
    await r.sound(ROOM, 300)
    expect(r.live.phase).toBe('listening')
    // Nothing was sent to the bot for it: no model turn.
    expect(r.tr.sends).toHaveLength(0)
    await r.say('what is a comet')
    expect(r.tr.sends.at(-1)!.text).toBe('what is a comet' + spokenNote({ mode: 'live', spokenReply: true, opened: 'Hi, sparkbot here.' }))
    expect(stripSuffix(r.tr.sends.at(-1)!.text)).toBe('what is a comet')
    await r.reply('r1', 'A ball of ice.')
    await r.finish()
    await r.say('and a star')
    expect(r.tr.sends.at(-1)!.text).toBe('and a star' + spokenNote({ mode: 'live', spokenReply: true }))
  })

  test('it is dropped while somebody is talking, when voice is muted, and when Live is off', async () => {
    const r = make()
    expect(await r.host.greet('Hi.')).toBe(false) // not on
    await r.start()
    await r.talk(600) // hearing
    expect(await r.host.greet('Hi.')).toBe(false)
    expect(r.said).toEqual([])
    r.sdk.voice.set({ muted: true })
    await flush(10)
    await r.sdk.live.stop()
    await r.start()
    expect(await r.host.greet('Hi.')).toBe(false)
    expect(r.said).toEqual([])
  })

  test('a new call does not carry the old opening line', async () => {
    const r = make()
    await r.start()
    void r.host.greet('Hi, sparkbot here.')
    await flush(30)
    await r.sdk.live.stop()
    await flush(30)
    await r.start()
    await r.say('what is a comet')
    expect(r.tr.sends.at(-1)!.text).toBe('what is a comet' + spokenNote({ mode: 'live', spokenReply: true }))
  })
})
