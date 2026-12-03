// Push-to-talk timing (packages/talk-sdk/src/browser/ptt-timing.ts + recorder.ts): the tail
// after letting go, starting on an open mic, handing the mic back, and the ways
// a recording must NOT be sent. Manual clock, fake microphone, fake recorder.

import { describe, expect, test } from 'bun:test'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { MIN_HOLD_MS, pressAction, RELEASE_MIC_AFTER_MS, releaseOutcome, START_SIGNAL_MS, streamUsable, TAIL_MS } from '../packages/talk-sdk/src/browser/ptt-timing.ts'
import { createRecorder, HIDDEN_HINT, NOT_READY_HINT, TAP_HINT, type RecPhase } from '../packages/talk-sdk/src/browser/recorder.ts'
import { createPageSDK } from '../packages/talk-sdk/src/browser/sdk.ts'
import { MIN_SPEECH_MS } from '../src/lib/voice/voice.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport, flush } from './talk-sdk-fakes.ts'

type MicOptions = Parameters<typeof fakeMic>[1]

function rig(o: MicOptions & { maxRecordMs?: number } = {}) {
  const clock = fakeClock()
  const mic = fakeMic(clock, o)
  const phases: [RecPhase, string | undefined][] = []
  const audio: Blob[] = []
  const rec = createRecorder(mic.deps, {
    maxRecordMs: o.maxRecordMs ?? null,
    onPhase: (p, s) => phases.push([p, s]),
    onAudio: b => audio.push(b),
  })
  const hold = async (ms: number) => { rec.press(); await flush(); clock.advance(ms) }
  return { clock, mic, phases, audio, rec, hold, names: () => phases.map(p => p[0]), last: () => phases[phases.length - 1]! }
}

describe('timing helpers', () => {
  test('the numbers', () => {
    expect(TAIL_MS).toBe(350)
    expect(RELEASE_MIC_AFTER_MS).toBe(30_000)
    // A quick "no" is a real answer, and with the tail it passes the host's clip floor.
    expect(MIN_HOLD_MS).toBe(300)
    expect(MIN_HOLD_MS + TAIL_MS).toBeGreaterThan(MIN_SPEECH_MS)
  })
  test('letting go is judged by how long the button was down', () => {
    const at = (ms: number, capturing = true) => releaseOutcome({ pressedAt: 1000, releasedAt: 1000 + ms, capturing })
    expect(at(0)).toBe('tap')
    expect(at(MIN_HOLD_MS - 1)).toBe('tap')
    expect(at(MIN_HOLD_MS - 1, false)).toBe('tap')
    expect(at(MIN_HOLD_MS)).toBe('tail')
    expect(at(MIN_HOLD_MS, false)).toBe('not-ready')
  })
  test('pressing: new, resume the tail, or a repeat', () => {
    expect(pressAction(null)).toBe('new')
    expect(pressAction('tail')).toBe('resume')
    expect(pressAction('starting')).toBe('ignore')
    expect(pressAction('recording')).toBe('ignore')
  })
  test('an ended or muted stream is not reused', () => {
    expect(streamUsable(true, [{}])).toBe(true)
    expect(streamUsable(true, [{ muted: false, readyState: 'live' }])).toBe(true)
    expect(streamUsable(false, [{}])).toBe(false)
    expect(streamUsable(true, [{ muted: true }])).toBe(false)
    expect(streamUsable(true, [{ readyState: 'ended' }])).toBe(false)
  })
})

describe('the tail', () => {
  test('the clip runs TAIL_MS past the release; the screen moves at once', async () => {
    const r = rig()
    await r.hold(1500)
    r.rec.release()
    expect(r.last()).toEqual(['transcribing', ''])
    expect(r.rec.holding).toBe(false)
    expect(r.rec.tailing).toBe(true)
    r.clock.advance(TAIL_MS - 1)
    expect(r.rec.recording).toBe(true)
    expect(r.audio).toHaveLength(0)
    r.clock.advance(1)
    expect(r.rec.recording).toBe(false)
    expect(r.audio).toHaveLength(1)
    expect(r.mic.recorders[0]!.capturedMs).toBe(1500 + TAIL_MS)
  })

  test('letting go twice (pointerup then pointercancel) sends once, and does not stretch the tail', async () => {
    const r = rig({ asyncStop: true })
    await r.hold(800)
    r.rec.release()
    r.clock.advance(200)
    r.rec.release()
    r.clock.advance(TAIL_MS - 200)
    r.rec.release()
    await flush()
    r.clock.advance(60_000)
    expect(r.audio).toHaveLength(1)
    expect(r.mic.recorders[0]!.capturedMs).toBe(800 + TAIL_MS)
    expect(r.mic.recorders[0]!.stops).toBe(1)
  })

  test('a tap gets no tail and no upload', async () => {
    const r = rig()
    await r.hold(MIN_HOLD_MS - 1)
    r.rec.release()
    expect(r.last()).toEqual(['idle', TAP_HINT])
    expect(r.rec.recording).toBe(false)
    r.clock.advance(60_000)
    expect(r.audio).toHaveLength(0)
  })

  test('pressing in the tail resumes the same recording: one clip, one message, no gap', async () => {
    const r = rig()
    await r.hold(1000)
    r.rec.release()
    r.clock.advance(TAIL_MS - 10)
    r.rec.press()
    await flush()
    expect(r.last()).toEqual(['recording', ''])
    expect(r.rec.holding).toBe(true)
    r.clock.advance(5000) // the old tail timer must not fire
    expect(r.audio).toHaveLength(0)
    r.rec.release()
    r.clock.advance(TAIL_MS)
    expect(r.mic.recorders).toHaveLength(1)
    expect(r.audio).toHaveLength(1)
    expect(r.mic.recorders[0]!.capturedMs).toBe(1000 + TAIL_MS - 10 + 5000 + TAIL_MS)
  })

  test('a bounced finger (a tap inside the tail) does not lose the first clip', async () => {
    const r = rig()
    await r.hold(1000)
    r.rec.release()
    r.clock.advance(50)
    r.rec.press()
    r.clock.advance(20)
    r.rec.release()
    r.clock.advance(TAIL_MS)
    expect(r.audio).toHaveLength(1)
    expect(r.names().filter(p => p === 'idle')).toHaveLength(0)
  })

  test('a press after the tail is a new recording', async () => {
    const r = rig()
    await r.hold(600); r.rec.release(); r.clock.advance(TAIL_MS)
    await r.hold(600); r.rec.release(); r.clock.advance(TAIL_MS)
    expect(r.audio).toHaveLength(2)
    expect(r.mic.recorders).toHaveLength(2)
  })
})

describe('what is never sent', () => {
  test('cancel while held: at once, no tail', async () => {
    const r = rig()
    await r.hold(2000)
    r.rec.cancel()
    expect(r.last()).toEqual(['idle', ''])
    expect(r.rec.recording).toBe(false)
    r.clock.advance(60_000)
    expect(r.audio).toHaveLength(0)
  })
  test('cancel in the tail: at once, not sent', async () => {
    const r = rig({ asyncStop: true })
    await r.hold(2000)
    r.rec.release()
    r.clock.advance(100)
    r.rec.cancel()
    expect(r.last()).toEqual(['idle', ''])
    expect(r.rec.recording).toBe(false)
    await flush()
    r.clock.advance(60_000)
    expect(r.audio).toHaveLength(0)
  })
  test('hidden while held: discarded with a reason, mic handed back now', async () => {
    const r = rig()
    await r.hold(2000)
    r.rec.hide()
    expect(r.last()).toEqual(['idle', HIDDEN_HINT])
    expect(r.mic.tracks[0]!.stopped).toBe(true)
    r.rec.release() // the late pointerup
    r.clock.advance(60_000)
    expect(r.audio).toHaveLength(0)
    expect(r.phases.filter(p => p[0] === 'transcribing')).toHaveLength(0)
  })
  test('hidden in the tail: the finished question goes now, without waiting, once', async () => {
    const r = rig()
    await r.hold(1000)
    r.rec.release()
    r.clock.advance(100)
    r.rec.hide()
    expect(r.audio).toHaveLength(1)
    expect(r.mic.recorders[0]!.capturedMs).toBe(1100)
    expect(r.mic.tracks[0]!.stopped).toBe(true)
    r.clock.advance(60_000)
    expect(r.audio).toHaveLength(1)
  })
  test('hidden with nothing going on just hands the mic back, quietly', async () => {
    const r = rig()
    await r.hold(600); r.rec.release(); r.clock.advance(TAIL_MS)
    const n = r.phases.length
    expect(r.rec.micOpen).toBe(true)
    r.rec.hide()
    expect(r.rec.micOpen).toBe(false)
    expect(r.phases).toHaveLength(n)
  })
  test('dispose in the tail: nothing arrives afterwards', async () => {
    const r = rig({ asyncStop: true })
    await r.hold(1000); r.rec.release()
    r.rec.dispose()
    await flush()
    r.clock.advance(60_000)
    expect(r.audio).toHaveLength(0)
    expect(r.mic.tracks[0]!.stopped).toBe(true)
    expect(r.clock.pending()).toBe(0)
  })
})

describe('starting', () => {
  test('an open mic records inside the press itself — no promise in between', async () => {
    const r = rig()
    await r.hold(600); r.rec.release(); r.clock.advance(TAIL_MS)
    r.clock.advance(RELEASE_MIC_AFTER_MS - 1)
    r.rec.press()
    expect(r.mic.recorders).toHaveLength(2)
    expect(r.rec.recording).toBe(true) // before any flush
    expect(r.mic.getStreamCalls).toBe(1)
  })
  test('a closed mic: "Listening" waits for the permission AND the recorder', async () => {
    const r = rig({ silentStart: true })
    r.mic.holdPrompt()
    r.rec.press()
    await flush()
    expect(r.names()).toEqual(['starting'])
    r.mic.grant()
    await flush()
    expect(r.names()).toEqual(['starting']) // recording asked for, not confirmed
    r.mic.recorders[0]!.onstart!()
    expect(r.names()).toEqual(['starting', 'recording'])
  })
  test('a browser with no start event is believed after START_SIGNAL_MS', async () => {
    const r = rig({ silentStart: true })
    await r.hold(START_SIGNAL_MS - 1)
    expect(r.names()).toEqual(['starting'])
    r.clock.advance(1)
    expect(r.names()).toEqual(['starting', 'recording'])
  })
  test('a muted device is not "Listening" until it delivers sound', async () => {
    const r = rig({ muted: true })
    await r.hold(START_SIGNAL_MS * 3)
    expect(r.names()).toEqual(['starting'])
    r.mic.unmute()
    expect(r.names()).toEqual(['starting', 'recording'])
    r.rec.release(); r.clock.advance(TAIL_MS)
    expect(r.audio).toHaveLength(1)
  })
  test('let go before the confirmation: the hold was real, so it is still sent, and never says "Listening"', async () => {
    const r = rig({ silentStart: true })
    await r.hold(MIN_HOLD_MS + 50)
    r.rec.release()
    r.mic.recorders[0]!.onstart!()
    r.clock.advance(TAIL_MS)
    expect(r.audio).toHaveLength(1)
    expect(r.names()).not.toContain('recording')
  })
  test('held, but the mic never came: says so; a late grant records nothing and is handed back', async () => {
    const r = rig()
    r.mic.holdPrompt()
    r.rec.press()
    r.clock.advance(3000)
    r.rec.release()
    expect(r.last()).toEqual(['idle', NOT_READY_HINT])
    r.mic.grant()
    await flush()
    expect(r.mic.recorders).toHaveLength(0)
    expect(r.rec.micOpen).toBe(true)
    r.clock.advance(RELEASE_MIC_AFTER_MS)
    expect(r.rec.micOpen).toBe(false)
  })
  test('hidden while the prompt is up: the stream granted later is closed on arrival', async () => {
    const r = rig()
    r.mic.holdPrompt()
    r.rec.press()
    r.rec.hide()
    r.mic.grant()
    await flush()
    expect(r.mic.tracks[0]!.stopped).toBe(true)
    expect(r.rec.micOpen).toBe(false)
    expect(r.mic.recorders).toHaveLength(0)
  })
  test('press, let go, press again during one prompt: one request, one recording', async () => {
    const r = rig()
    let asks = 0
    const real = r.mic.deps.getStream
    r.mic.deps.getStream = () => { asks++; return real() }
    r.mic.holdPrompt()
    r.rec.press(); r.clock.advance(1000); r.rec.release()
    r.rec.press()
    r.mic.grant()
    await flush()
    expect(asks).toBe(1)
    expect(r.mic.recorders).toHaveLength(1)
    r.clock.advance(1000); r.rec.release(); r.clock.advance(TAIL_MS)
    expect(r.audio).toHaveLength(1)
  })
})

describe('the microphone and the cap', () => {
  test('the mic is handed back RELEASE_MIC_AFTER_MS after the last press, with no help from the page', async () => {
    const r = rig()
    await r.hold(600); r.rec.release(); r.clock.advance(TAIL_MS)
    r.clock.advance(RELEASE_MIC_AFTER_MS - 1)
    expect(r.rec.micOpen).toBe(true)
    r.clock.advance(1)
    expect(r.rec.micOpen).toBe(false)
  })
  test('a long hold is never cut off by the idle timer', async () => {
    const r = rig()
    await r.hold(600); r.rec.release(); r.clock.advance(TAIL_MS)
    r.rec.press()
    r.rec.scheduleRelease() // e.g. an answer landed mid-hold
    r.clock.advance(RELEASE_MIC_AFTER_MS * 3)
    expect(r.rec.recording).toBe(true)
    expect(r.rec.micOpen).toBe(true)
  })
  test('the cap covers the whole clip: at the cap while held there is no tail on top', async () => {
    const r = rig({ maxRecordMs: 60_000 })
    await r.hold(60_000)
    expect(r.audio).toHaveLength(1)
    expect(r.mic.recorders[0]!.capturedMs).toBe(60_000)
    r.rec.release() // the finger lifts later
    r.clock.advance(TAIL_MS)
    expect(r.audio).toHaveLength(1)
  })
  test('the cap inside the tail, and across a resume, still holds — and sends once', async () => {
    const r = rig({ maxRecordMs: 60_000 })
    await r.hold(30_000)
    r.rec.release(); r.clock.advance(100); r.rec.press()
    r.clock.advance(60_000 - 30_100 - 50)
    r.rec.release()
    r.clock.advance(TAIL_MS)
    expect(r.audio).toHaveLength(1)
    expect(r.mic.recorders[0]!.capturedMs).toBe(60_000)
  })
  test('the browser stops the recorder itself (mic taken away): what was said is sent once', async () => {
    const r = rig()
    await r.hold(2000)
    r.mic.recorders[0]!.stop()
    expect(r.audio).toHaveLength(1)
    r.rec.release()
    r.clock.advance(60_000)
    expect(r.audio).toHaveLength(1)
  })
})

describe('through the talk SDK', () => {
  function page(o: MicOptions = {}) {
    const clock = fakeClock()
    const mic = fakeMic(clock, o)
    const tr = fakeTransport()
    const { sdk, host } = createPageSDK({
      profile: 'owner', bot: 'sparkbot', kv: memoryKV(), transport: tr.t, recorder: mic.deps, speech: fakeSpeech().out,
      mic: true, secure: true, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    })
    const hold = async (ms: number) => { await sdk.talk.start(); await flush(); clock.advance(ms) }
    return { clock, mic, tr, sdk, host, hold }
  }

  test('"transcribing" shows during the tail; a press then resumes; one message is sent', async () => {
    const r = page()
    await r.hold(1000)
    await r.sdk.talk.stop()
    expect(r.sdk.getState().phase).toBe('transcribing')
    r.clock.advance(100)
    await r.sdk.talk.start(); await flush()
    expect(r.sdk.getState().phase).toBe('recording')
    r.clock.advance(1000)
    await r.sdk.talk.stop(); r.clock.advance(TAIL_MS); await flush()
    expect(r.tr.sends).toHaveLength(1)
    expect(r.sdk.getState().phase).toBe('waiting')
  })
  test('a press once the clip has gone for transcription is still refused (double-send guard)', async () => {
    const r = page({ asyncStop: true })
    await r.hold(1000)
    await r.sdk.talk.stop(); r.clock.advance(TAIL_MS)
    await r.sdk.talk.start() // the recorder is flushing
    await flush()
    expect(r.mic.recorders).toHaveLength(1)
    expect(r.tr.sends).toHaveLength(1)
  })
  test('cancel in the tail sends nothing', async () => {
    const r = page()
    await r.hold(1000)
    await r.sdk.talk.stop(); r.clock.advance(50)
    await r.sdk.talk.cancel()
    expect(r.sdk.getState().phase).toBe('idle')
    r.clock.advance(60_000); await flush()
    expect(r.tr.sends).toHaveLength(0)
  })
  test('hidden: a hold is dropped, a finished question is sent', async () => {
    const r = page()
    await r.hold(1000)
    r.host.hidden()
    await flush()
    expect(r.sdk.getState()).toMatchObject({ phase: 'idle', status: HIDDEN_HINT })
    expect(r.tr.sends).toHaveLength(0)
    await r.hold(1000)
    await r.sdk.talk.stop()
    r.host.hidden()
    await flush()
    expect(r.tr.sends).toHaveLength(1)
  })
  test('switching bots in the tail (or while the recorder flushes) never sends the question to the new bot', async () => {
    const tail = page()
    await tail.hold(1000)
    await tail.sdk.talk.stop()
    tail.host.setBot('otherbot')
    tail.clock.advance(TAIL_MS); await flush()
    expect(tail.tr.sends).toHaveLength(0)
    const flushing = page({ asyncStop: true })
    await flushing.hold(1000)
    await flushing.sdk.talk.stop()
    flushing.clock.advance(TAIL_MS)
    flushing.host.setBot('otherbot')
    await flush()
    expect(flushing.tr.sends).toHaveLength(0)
  })
})
