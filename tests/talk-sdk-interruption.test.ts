// Interruption ("heard so far") in live calls: pure word math, note formatting,
// and end-to-end live-call barge-in tests with injected playback position & clock.

import { describe, expect, test } from 'bun:test'
import { stripSuffix, type ChatLine } from '../packages/talk-sdk/src/browser/conversation.ts'
import { END_PAUSE_MS } from '../packages/talk-sdk/src/browser/endpoint.ts'
import {
  countWordsInClip,
  heardSoFar,
  interruptionNote,
  MAX_HEARD_SNIPPET_WORDS,
  splitWords,
} from '../packages/talk-sdk/src/browser/interruption.ts'
import { LEVEL_EVERY_MS, type MeterFrame } from '../packages/talk-sdk/src/browser/level.ts'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { createPageSDK } from '../packages/talk-sdk/src/browser/sdk.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport, flush } from './talk-sdk-fakes.ts'

const HOST = { ok: true, kokoroOk: true, defaultVoice: 'kokoro:af_heart', voices: ['kokoro:af_heart'] }
const ROOM = -62
const VOICE = -24
const END = END_PAUSE_MS + 200
const SYLLABLES = [-3, 0, -1, -2, -6, -14, -13, -8]

describe('interruption: pure word math and note formatting', () => {
  test('countWordsInClip rounds proportionally and clamps to [0, words_in_clip]', () => {
    expect(countWordsInClip('one two three four', 500, 1000)).toBe(2)
    expect(countWordsInClip('one two three four', 0, 1000)).toBe(0)
    expect(countWordsInClip('one two three four', -50, 1000)).toBe(0)
    expect(countWordsInClip('one two three four', 2000, 1000)).toBe(4)
    expect(countWordsInClip('one two three four', 500, 0)).toBe(0)
    expect(countWordsInClip('', 500, 1000)).toBe(0)
  })

  test('heardSoFar: finished clips + partial clip', () => {
    const clips = ['First sentence here.', 'Second sentence has four words.', 'Third sentence.']
    // Clip 0 (3 words) finished; clip 1 (5 words) at 1200 / 2000 ms => round(5 * 0.6) = 3 words; total = 10
    const res = heardSoFar(clips, 1, 1200, 2000)
    expect(res).toEqual({
      heardWords: 6,
      totalWords: 10,
      heardText: 'First sentence here. Second sentence has',
    })
    expect(interruptionNote(res)).toBe(
      '[you were interrupted: they heard "First sentence here. Second sentence has" — about 6 of 10 words; the rest was not heard]',
    )
  })

  test('heardSoFar: cut before any audio', () => {
    const clips = ['Hello there.', 'How are you?']
    const res = heardSoFar(clips, 0, 0, 1500)
    expect(res).toEqual({ heardWords: 0, totalWords: 5, heardText: '' })
    expect(interruptionNote(res)).toBe('[you were interrupted before they heard any of your reply]')
  })

  test('heardSoFar: cut exactly at a clip boundary', () => {
    const clips = ['First clip done.', 'Second clip next.']
    const res = heardSoFar(clips, 1, 0, 1500)
    expect(res).toEqual({
      heardWords: 3,
      totalWords: 6,
      heardText: 'First clip done.',
    })
  })

  test('interruptionNote trims long heard text to last 25 words with ellipsis', () => {
    const words = Array.from({ length: 35 }, (_, i) => `w${i + 1}`)
    const clips = [words.join(' '), 'extra tail words here']
    const res = heardSoFar(clips, 1, 0, 1000)
    expect(res.heardWords).toBe(35)
    expect(res.totalWords).toBe(39)
    const note = interruptionNote(res)
    const expectedTail = words.slice(-MAX_HEARD_SNIPPET_WORDS).join(' ')
    expect(note).toBe(
      `[you were interrupted: they heard "… ${expectedTail}" — about 35 of 39 words; the rest was not heard]`,
    )
    expect(splitWords(expectedTail).length).toBe(25)
  })

  test('stripSuffix removes leading interruption note while keeping user words', () => {
    const note = '[you were interrupted: they heard "hello world" — about 2 of 10 words; the rest was not heard]'
    expect(stripSuffix(`${note}\nwait a second\n\n(spoken on a live call in the See Your AI app, transcribed locally — may contain mis-hearings. Short turns)`)).toBe('wait a second')
    expect(stripSuffix('[you were interrupted before they heard any of your reply]\nstop')).toBe('stop')
  })
})

function makeLiveHarness() {
  const clock = fakeClock()
  const mic = fakeMic(clock, { asyncStop: true })
  const speech = fakeSpeech()
  speech.holdSpeech()

  // Per-clip injected playback position (seconds) and duration (seconds).
  let clipPosSec = -1
  let clipDurSec = -1
  speech.out.clockFor = () => () => clipPosSec
  speech.out.durationFor = () => () => clipDurSec

  const tr = fakeTransport()
  let nextHeard = 'what is a comet'
  tr.t.transcribe = async () => ({ text: nextHeard })

  let onDb: ((db: number, f?: MeterFrame) => void) | null = null
  const { sdk, host } = createPageSDK({
    profile: 'owner',
    bot: 'helperbot',
    kv: memoryKV(),
    transport: tr.t,
    speech: speech.out,
    mic: true,
    secure: true,
    recorder: {
      ...mic.deps,
      meter: (_s: unknown, fn: (db: number, f?: MeterFrame) => void) => {
        onDb = fn
        return () => { if (onDb === fn) onDb = null }
      },
    },
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  })
  host.setVoiceHost(HOST)

  const thread: ChatLine[] = []
  const sound = async (db: number, ms: number) => {
    for (let t = 0; t < ms; t += LEVEL_EVERY_MS) {
      clock.advance(LEVEL_EVERY_MS)
      onDb?.(db)
      await flush(4)
    }
  }
  const talk = async (ms: number) => {
    for (let i = 0; i * LEVEL_EVERY_MS < ms; i++) await sound(VOICE + SYLLABLES[i % 8]!, LEVEL_EVERY_MS)
  }

  return {
    clock,
    mic,
    speech,
    tr,
    sdk,
    host,
    talk,
    setPlayback(posSec: number, durSec: number) { clipPosSec = posSec; clipDurSec = durSec },
    setHeard(text: string) { nextHeard = text },
    async start() {
      await sdk.live.start()
      await sound(ROOM, 300)
    },
    async sayTurn(text: string) {
      nextHeard = text
      await talk(900)
      await sound(ROOM, END)
      await flush(30)
    },
    async reply(text: string) {
      const last = `in-${tr.sends.length}`
      if (!thread.some(l => l.id === last)) thread.push({ id: last, direction: 'in', text: last, ts: '' })
      const id = `r-${thread.length + 1}`
      thread.push({ id, direction: 'out', text, ts: '' })
      host.setLines([...thread])
      await flush(30)
    },
    async finishClip() {
      speech.finish()
      await flush(30)
    },
    async bargeIn(text: string) {
      nextHeard = text
      await sound(ROOM, 2700)
      await talk(900)
      await flush(20)
    },
    async endTurn() {
      await sound(ROOM, END)
      await flush(30)
    },
  }
}

describe('interruption: live call integration', () => {
  test('finished clips + partial clip: measured at speech start, sent on next turn', async () => {
    const h = makeLiveHarness()
    await h.start()
    await h.sayTurn('tell me a story')

    // 2 clips (>= MIN_PIECE=20 chars each): clip 0 (6 words), clip 1 (6 words). Total = 12 words.
    h.setPlayback(1.0, 1.0)
    await h.reply('The morning sky is bright blue. The white clouds are drifting away.')
    await h.finishClip()

    // Clip 1 is playing: 1.5s of 3.0s => round(6 * 1500 / 3000) = 3 words.
    h.setPlayback(1.5, 3.0)
    await h.bargeIn('hold on')

    // Even if playback position resets after speech start, the snapshot was already taken.
    h.setPlayback(-1, -1)
    await h.endTurn()

    const sent = h.tr.sends.at(-1)!.text
    expect(sent.startsWith('[you were interrupted: they heard "The morning sky is bright blue. The white clouds" — about 9 of 12 words; the rest was not heard]\nhold on\n\n')).toBe(true)
  })

  test('cut before any audio reports before they heard any of your reply', async () => {
    const h = makeLiveHarness()
    await h.start()
    await h.sayTurn('hello')

    h.setPlayback(-1, 2.0)
    await h.reply('Here is a long explanation about stars.')
    await h.bargeIn('wait')
    await h.endTurn()

    const sent = h.tr.sends.at(-1)!.text
    expect(sent.startsWith('[you were interrupted before they heard any of your reply]\nwait\n\n')).toBe(true)
  })

  test('cut exactly at a clip boundary reports only the finished clips', async () => {
    const h = makeLiveHarness()
    await h.start()
    await h.sayTurn('explain')

    h.setPlayback(1.0, 1.0)
    await h.reply('First sentence here. Second sentence has more.')
    await h.finishClip()

    // Clip 1 has not started playing yet (0s of 2.0s).
    h.setPlayback(0, 2.0)
    await h.bargeIn('stop')
    await h.endTurn()

    const sent = h.tr.sends.at(-1)!.text
    expect(sent.startsWith('[you were interrupted: they heard "First sentence here." — about 3 of 7 words; the rest was not heard]\nstop\n\n')).toBe(true)
  })

  test('long heard text is trimmed to last 25 words with ellipsis', async () => {
    const h = makeLiveHarness()
    await h.start()
    await h.sayTurn('go on')

    // 28 short words (< MAX_PIECE=140 chars) so piece 0 has all 28 words.
    const words = Array.from({ length: 28 }, (_, i) => `w${i + 1}`)
    h.setPlayback(5.0, 5.0)
    await h.reply(`${words.join(' ')}. Final sentence here is extra.`)
    await h.finishClip()

    h.setPlayback(0, 1.0)
    await h.bargeIn('okay thanks')
    await h.endTurn()

    const expectedTail = words.slice(-25).join(' ')
    const sent = h.tr.sends.at(-1)!.text
    expect(sent.startsWith(`[you were interrupted: they heard "… ${expectedTail}." — about 28 of 33 words; the rest was not heard]\nokay thanks\n\n`)).toBe(true)
  })

  test('no note when the reply finished, and no note for a hold after playback ended', async () => {
    const h = makeLiveHarness()
    await h.start()
    await h.sayTurn('hi')

    h.setPlayback(1.0, 1.0)
    await h.reply('All done.')
    await h.finishClip()

    // Reply finished; now start a hold after playback ended.
    expect(await h.sdk.live.hold()).toBe(true)
    h.setHeard('new question')
    await h.talk(300)
    h.clock.advance(100)
    await h.sdk.live.release({ send: true })
    await h.endTurn()

    const sent = h.tr.sends.at(-1)!.text
    expect(sent.startsWith('[you were interrupted')).toBe(false)
    expect(stripSuffix(sent)).toBe('new question')
  })
})
