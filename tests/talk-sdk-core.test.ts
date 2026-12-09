// The talk SDK's pure cores (packages/talk-sdk/src/browser): the recording state machine,
// the speech queue, the capability profile, the voice prefs and the
// anchor-by-position reply rule.

import { describe, expect, test } from 'bun:test'
import { freshReplies, shouldSpeakReply, SPOKEN_SUFFIX, spokenNote, stripSuffix, toSdkLine, type ChatLine } from '../packages/talk-sdk/src/browser/conversation.ts'
import { memoryKV, NO_VOICE_HOST, readStoredVoice, resolveVoice, sampleName, speechEngineSentence, VOICE_KEYS, writeVoicePatch, type VoiceHost } from '../packages/talk-sdk/src/browser/prefs.ts'
import { hasCapability, PROFILES, refusal, SDK_METHODS } from '../packages/talk-sdk/src/browser/profiles.ts'
import { createRecorder, MIN_HOLD_MS, pickMime, RELEASE_MIC_AFTER_MS, TAIL_MS, type RecPhase } from '../packages/talk-sdk/src/browser/recorder.ts'
import { createSpeaker, type SpeechEnvelope } from '../packages/talk-sdk/src/browser/speaker.ts'
import { fakeClock, fakeMic, fakeSpeech, flush } from './talk-sdk-fakes.ts'

// ---------------------------------------------------------------- recorder

function rig(o: { maxRecordMs?: number | null; deny?: string; bytes?: number } = {}) {
  const clock = fakeClock()
  const mic = fakeMic(clock, { deny: o.deny, bytes: o.bytes })
  const phases: [RecPhase, string | undefined][] = []
  const audio: Blob[] = []
  const rec = createRecorder(mic.deps, {
    maxRecordMs: o.maxRecordMs === undefined ? null : o.maxRecordMs,
    onPhase: (p, s) => phases.push([p, s]),
    onAudio: b => audio.push(b),
  })
  return { clock, mic, phases, audio, rec, last: () => phases[phases.length - 1] }
}

describe('recorder: push-to-talk', () => {
  test('press → starting → recording; release after MIN_HOLD → transcribing + the audio', async () => {
    const r = rig()
    r.rec.press()
    expect(r.last()).toEqual(['starting', ''])
    await flush()
    expect(r.last()).toEqual(['recording', ''])
    expect(r.rec.recording).toBe(true)
    r.clock.advance(MIN_HOLD_MS + 200)
    r.rec.release()
    expect(r.last()).toEqual(['transcribing', '']) // on screen at once…
    expect(r.audio).toHaveLength(0) // …while the last word is still being recorded
    r.clock.advance(TAIL_MS)
    expect(r.audio).toHaveLength(1)
    expect(r.audio[0]!.size).toBe(4000)
    expect(r.audio[0]!.type).toBe('audio/webm;codecs=opus')
  })

  test('a tap shorter than MIN_HOLD is discarded with a hint', async () => {
    const r = rig()
    r.rec.press()
    await flush()
    r.clock.advance(MIN_HOLD_MS - 50)
    r.rec.release()
    expect(r.last()).toEqual(['idle', 'Hold the button while you talk.'])
    expect(r.audio).toHaveLength(0)
  })

  test('cancel discards silently', async () => {
    const r = rig()
    r.rec.press()
    await flush()
    r.clock.advance(2000)
    r.rec.cancel()
    expect(r.last()).toEqual(['idle', ''])
    expect(r.audio).toHaveLength(0)
  })

  test('let go while the permission prompt is up → idle, never records', async () => {
    const r = rig()
    r.mic.holdPrompt()
    r.rec.press()
    r.rec.release()
    expect(r.last()).toEqual(['idle', 'Hold the button while you talk.'])
    r.mic.grant()
    await flush()
    expect(r.mic.recorders).toHaveLength(0)
    expect(r.last()![0]).toBe('idle')
  })

  test('a discarded tap cannot be resurrected by a quick re-press', async () => {
    const r = rig()
    r.rec.press(); await flush()
    r.rec.release() // too short → discarded
    r.rec.press(); await flush()
    r.clock.advance(1000)
    r.rec.release()
    r.clock.advance(TAIL_MS)
    expect(r.audio).toHaveLength(1) // only the second one
  })

  test('mic denied → error naming the reason', async () => {
    const r = rig({ deny: 'NotAllowedError' })
    r.rec.press()
    await flush()
    expect(r.last()![0]).toBe('error')
    expect(r.last()![1]).toContain('Microphone blocked (NotAllowedError)')
  })

  test('a cap: a page that never lets go is cut off at maxRecordMs and SENT', async () => {
    const r = rig({ maxRecordMs: 60_000 })
    r.rec.press(); await flush()
    r.clock.advance(60_000)
    expect(r.audio).toHaveLength(1)
    expect(r.rec.recording).toBe(false)
  })

  test('the owner has no cap', async () => {
    const r = rig({ maxRecordMs: null })
    r.rec.press(); await flush()
    r.clock.advance(10 * 60_000)
    expect(r.rec.recording).toBe(true)
  })

  test('the mic is reused within the window, then handed back', async () => {
    const r = rig()
    r.rec.press(); await flush(); r.clock.advance(500); r.rec.release(); r.clock.advance(TAIL_MS)
    r.rec.scheduleRelease()
    r.rec.press(); await flush()
    expect(r.mic.getStreamCalls).toBe(1) // reused, no second prompt
    r.clock.advance(500); r.rec.release(); r.clock.advance(TAIL_MS)
    r.rec.scheduleRelease()
    expect(r.rec.micOpen).toBe(true)
    r.clock.advance(RELEASE_MIC_AFTER_MS)
    expect(r.rec.micOpen).toBe(false)
    expect(r.mic.tracks.every(t => t.stopped)).toBe(true)
  })

  test('pickMime prefers opus webm and copes with no support check', () => {
    expect(pickMime(m => m === 'audio/mp4')).toBe('audio/mp4')
    expect(pickMime(m => m.startsWith('audio/webm'))).toBe('audio/webm;codecs=opus')
    expect(pickMime(null)).toBe('')
  })
})

// ---------------------------------------------------------------- speaker

describe('speaker: the queue', () => {
  const P = { voice: 'kokoro:af_heart', pitch: 1.2, rate: 0.9 }
  test('items are spoken in order; host voice first, browser when it fails', async () => {
    const s = fakeSpeech()
    const sp = createSpeaker(s.out)
    await Promise.all([sp.say('one', 'piper', P), sp.say('two', 'browser', P)])
    expect(s.said.map(x => `${x.via}:${x.text}`)).toEqual(['host:one', 'browser:two'])
    s.breakHost()
    await sp.say('three', 'piper', P)
    expect(s.said[2]).toEqual({ via: 'browser', text: 'three', pitch: 1.2, rate: 0.9 })
  })
  test('markers and markdown are never read out; an empty result is not spoken', async () => {
    const s = fakeSpeech()
    const sp = createSpeaker(s.out)
    await sp.say('[attached image: /x/y.png]', 'browser', P)
    expect(s.said).toHaveLength(0)
  })
  test('hush drops the queue and reports not speaking', async () => {
    const s = fakeSpeech()
    s.holdSpeech()
    const sp = createSpeaker(s.out)
    const changes: boolean[] = []
    sp.onChange(v => changes.push(v))
    void sp.say('first', 'browser', P)
    void sp.say('second', 'browser', P)
    await flush()
    expect(sp.speaking).toBe(true)
    sp.hush()
    await flush()
    expect(sp.speaking).toBe(false)
    expect(s.said.map(x => x.text)).toEqual(['first']) // 'second' never started
    expect(changes).toEqual([true, false])
  })
  test('loudness that comes later: from that moment on, only while its piece plays, and nothing waits for it', async () => {
    const run = async () => {
      const s = fakeSpeech()
      s.holdSpeech()
      let t = 0
      let come!: (e: SpeechEnvelope | null) => void
      let fail!: (e: Error) => void
      const render = s.out.render
      s.out.render = async (...a) => ({ ...(await render(...a)), envelope: new Promise((ok, no) => { come = ok; fail = no }) })
      const sp = createSpeaker(s.out, { now: () => t })
      const told: SpeechEnvelope[] = []
      const done = sp.say('one', 'piper', P, undefined, e => told.push(e))
      await flush()
      expect(s.said.map(x => x.text)).toEqual(['one']) // it plays
      return { s, sp, told, done, come, fail, at: (ms: number) => { t = ms } }
    }
    const e = { windowMs: 20, envelope: [0, .1, .2, .3] }
    const late = await run()
    late.at(45)
    late.come(e)
    await flush()
    expect(late.told).toEqual([{ windowMs: 20, envelope: [.2, .3] }])
    late.s.finish()
    await late.done

    const over = await run()
    over.s.finish()
    await over.done
    over.come(e)
    const cut = await run()
    cut.sp.hush()
    cut.come(e)
    const none = await run()
    none.fail(new Error('no decoder'))
    const past = await run()
    past.at(200)
    past.come(e)
    await flush()
    expect([over, cut, none, past].map(r => r.told.length)).toEqual([0, 0, 0, 0])
    none.s.finish()
    await none.done
    expect(none.s.said).toHaveLength(1)
  })
})

// ---------------------------------------------------------------- profiles

describe('profiles: who may call what', () => {
  test('every method once; the owner may call them all; nothing else exists', () => {
    expect(new Set(SDK_METHODS).size).toBe(SDK_METHODS.length)
    for (const m of SDK_METHODS) expect(refusal(PROFILES.owner, m)).toBeNull()
    for (const m of ['nope', 'storage.set', 'sound.play', 'file', 'toString', '']) expect(refusal(PROFILES.owner, m)).toBe('no such method')
  })
  test('a profile without a capability refuses the method that needs it', () => {
    const none = { ...PROFILES.owner, never: ['talk.start'] as const, caps: { ...PROFILES.owner.caps, typing: false, attach: false, react: false, pickBot: false } }
    const nolive = { ...PROFILES.owner, caps: { ...PROFILES.owner.caps, live: false } }
    expect(['live.start', 'live.mute'].map(m => refusal(nolive, m))).toEqual(['live.start is not available on this page', 'live.mute is not available on this page'])
    expect(refusal(nolive, 'live.stop')).toBeNull()
    for (const m of ['chat.send', 'chat.attach', 'chat.react', 'bots.select', 'talk.start']) expect(refusal(none, m)).toBe(`${m} is not available on this page`)
    expect(refusal(none, 'talk.stop')).toBeNull()
    expect(hasCapability(none, 'typing')).toBe(false)
    expect(hasCapability(none, 'fullscreen')).toBe(true)
  })
  test('the owner has every capability and no recording limit', () => {
    for (const c of ['typing', 'attach', 'pickBot', 'fullscreen', 'history', 'voiceSettings', 'react', 'links'] as const) expect(hasCapability(PROFILES.owner, c)).toBe(true)
    expect(PROFILES.owner.maxRecordMs).toBeNull()
  })
})

// ---------------------------------------------------------------- prefs

describe('prefs: the saved keys are a contract', () => {
  const host: VoiceHost = { ok: true, kokoroOk: true, defaultVoice: 'kokoro:af_heart', voices: ['kokoro:af_heart', 'kokoro:af_bella', 'en_US-amy-medium'] }
  test('the exact key names', () => {
    expect(VOICE_KEYS).toEqual({ muted: 'sya:talk-muted', speakReplies: 'sya:talk-speak-replies', engine: 'sya:talk-engine', voice: 'sya:talk-voice', pitch: 'sya:talk-pitch', rate: 'sya:talk-rate' })
  })
  test('speakReplies defaults to false (off) and is remembered per device', () => {
    const kv = memoryKV()
    expect(resolveVoice(readStoredVoice(kv), host).speakReplies).toBe(false)
    const on = writeVoicePatch(kv, readStoredVoice(kv), { speakReplies: true })
    expect(resolveVoice(on, host).speakReplies).toBe(true)
    expect(kv.dump()['sya:talk-speak-replies']).toBe('1')
    const off = writeVoicePatch(kv, on, { speakReplies: false })
    expect(resolveVoice(off, host).speakReplies).toBe(false)
    expect(kv.dump()['sya:talk-speak-replies']).toBe('0')
  })
  test('an existing phone\'s saved prefs are read back unchanged', () => {
    const kv = memoryKV({ 'sya:talk-muted': '1', 'sya:talk-engine': 'piper', 'sya:talk-voice': 'kokoro:af_bella', 'sya:talk-pitch': '1.4', 'sya:talk-rate': '0.85' })
    const v = resolveVoice(readStoredVoice(kv), host)
    expect(v).toMatchObject({ muted: true, engine: 'piper', effEngine: 'piper', voice: 'kokoro:af_bella', pitch: 1.4, rate: 0.85 })
  })
  test('defaults: Kokoro installed → host voice; none → the browser voice; out-of-range ignored', () => {
    expect(resolveVoice(readStoredVoice(memoryKV()), host).engine).toBe('piper')
    expect(resolveVoice(readStoredVoice(memoryKV()), { ...host, kokoroOk: false }).engine).toBe('browser')
    expect(resolveVoice(readStoredVoice(memoryKV()), NO_VOICE_HOST).effEngine).toBe('browser')
    expect(resolveVoice(readStoredVoice(memoryKV({ 'sya:talk-pitch': '9' })), host).pitch).toBe(1)
  })
  test('a choice is written under the exact key and wins; a removed voice falls back', () => {
    const kv = memoryKV()
    const st = writeVoicePatch(kv, readStoredVoice(kv), { pitch: 0.9, voice: 'en_US-amy-medium' })
    expect(resolveVoice(st, host)).toMatchObject({ pitch: 0.9, voice: 'en_US-amy-medium' })
    expect(resolveVoice(st, { ...host, voices: [] }).voice).toBe('')
    expect(kv.dump()).toEqual({ 'sya:talk-pitch': '0.9', 'sya:talk-voice': 'en_US-amy-medium' })
  })
  test('the footer names the engine that will actually speak', () => {
    const say = (stored: Record<string, string>, h: VoiceHost) => speechEngineSentence(resolveVoice(readStoredVoice(memoryKV(stored)), h))
    const both = { ...host, piperOk: true }
    expect(say({}, both)).toBe('a local Kokoro voice on this host (Piper if Kokoro fails)')
    expect(say({}, { ...host, piperOk: false })).toBe('a local Kokoro voice on this host')
    expect(say({ 'sya:talk-voice': 'en_US-amy-medium' }, both)).toBe('a local Piper voice on this host')
    const piperOnly = { ok: true, kokoroOk: false, defaultVoice: 'en_US-amy-medium', voices: ['en_US-amy-medium'], piperOk: true }
    expect(say({ 'sya:talk-engine': 'piper' }, piperOnly)).toBe('a local Piper voice on this host')
    expect(say({ 'sya:talk-engine': 'browser' }, both)).toBe("your browser's own voice")
    expect(say({ 'sya:talk-engine': 'piper' }, NO_VOICE_HOST)).toBe("your browser's own voice")
  })
  test('the sample line names the voice', () => {
    expect(sampleName('piper', 'kokoro:af_heart', host)).toContain('Heart')
  })
})

// ---------------------------------------------------------------- conversation

describe('conversation: anchor by POSITION', () => {
  const L = (id: string, direction: 'in' | 'out', text = id): ChatLine => ({ id, direction, text, ts: '2026-01-01T00:00:00Z' })
  test('only bot lines after our own send are the answer; history never is', () => {
    const lines = [L('a', 'out'), L('q1', 'in'), L('b', 'out'), L('c', 'out')]
    expect(freshReplies(lines, null, new Set())).toEqual([])
    expect(freshReplies(lines, 'q1', new Set()).map(l => l.id)).toEqual(['b', 'c'])
    expect(freshReplies(lines, 'q1', new Set(['b'])).map(l => l.id)).toEqual(['c'])
    // Our send has not come back on the socket yet: nothing is an answer.
    expect(freshReplies(lines, 'q9', new Set())).toEqual([])
  })
  test('the spoken suffix is stripped for display and for pages', () => {
    expect(stripSuffix('hi' + SPOKEN_SUFFIX)).toBe('hi')
    expect(toSdkLine('sparkbot', L('x', 'in', 'hello' + SPOKEN_SUFFIX))).toMatchObject({ from: 'me', text: 'hello', images: [] })
  })
})

describe('spokenNote', () => {
  const modes = ['call', 'live', 'clip'] as const
  test('every mode, aloud or not: one parenthesised line that keeps the recognisable phrases', () => {
    for (const mode of modes) for (const spokenReply of [true, false]) {
      const n = spokenNote({ mode, spokenReply })
      expect(n.startsWith('\n\n(spoken on ')).toBe(true)
      expect(n.endsWith(')')).toBe(true)
      expect(n.slice(2)).not.toContain('\n')
      expect(n).toContain('transcribed locally')
      expect(n).toContain('may contain mis-hearings')
      expect(stripSuffix('hi' + n)).toBe('hi')
    }
  })
  test('call and live: noisy-turn advice and the speakable rule, whatever spokenReply says', () => {
    for (const mode of ['call', 'live'] as const) for (const spokenReply of [true, false]) {
      const n = spokenNote({ mode, spokenReply })
      expect(n).toContain('check a key word that looks off before acting')
      expect(n).toContain('read aloud')
      expect(n).toContain('no markdown, lists, code or URLs')
    }
    expect(spokenNote({ mode: 'call', spokenReply: true })).toContain('live call in the See Your AI app')
    expect(spokenNote({ mode: 'live', spokenReply: true })).toContain('hands-free Live talk')
  })
  test('clip: the speakable rule only when the reply is read aloud, else it is shown as text', () => {
    const aloud = spokenNote({ mode: 'clip', spokenReply: true })
    const text = spokenNote({ mode: 'clip', spokenReply: false })
    expect(aloud).toContain('voice message')
    expect(aloud).toContain('no markdown, lists, code or URLs')
    expect(text).toContain('shown as text')
    expect(text).not.toContain('no markdown')
  })
  test('the notes differ by mode, and an older note is still stripped', () => {
    expect(new Set(modes.map(mode => spokenNote({ mode, spokenReply: true }))).size).toBe(3)
    const old = '\n\n(spoken on the See Your AI talk page, transcribed locally — may contain mis-hearings. Your reply is read aloud: keep it short and speakable — no markdown, lists, code or URLs.)'
    expect(stripSuffix('hello' + old)).toBe('hello')
  })
})

describe('shouldSpeakReply', () => {
  test('in chat (not in a call): off by default, on only when speakReplies is explicitly enabled', () => {
    expect(shouldSpeakReply({ inCall: false, speakReplies: false })).toBe(false)
    expect(shouldSpeakReply({ inCall: false, speakReplies: true })).toBe(true)
  })
  test('in a live call: on by default, even when chat speakReplies is off', () => {
    expect(shouldSpeakReply({ inCall: true, speakReplies: false })).toBe(true)
    expect(shouldSpeakReply({ inCall: true, speakReplies: true })).toBe(true)
  })
  test('muted, autoSpeak=false, or silent always suppresses speech', () => {
    expect(shouldSpeakReply({ inCall: true, speakReplies: true, muted: true })).toBe(false)
    expect(shouldSpeakReply({ inCall: false, speakReplies: true, muted: true })).toBe(false)
    expect(shouldSpeakReply({ inCall: true, speakReplies: true, autoSpeak: false })).toBe(false)
    expect(shouldSpeakReply({ inCall: false, speakReplies: true, autoSpeak: false })).toBe(false)
    expect(shouldSpeakReply({ inCall: true, speakReplies: true, silent: true })).toBe(false)
  })
})
