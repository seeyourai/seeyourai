// The talk SDK over an APP's own server (packages/talk-sdk/src/browser/app-thread.ts + profile 'app'):
// the transport, following the thread, and a whole hold-to-talk turn with no harness HTTP.

import { describe, expect, test } from 'bun:test'
import { appTransport, followThread, fromAppLine, type AppLine } from '../packages/talk-sdk/src/browser/app-thread.ts'
import type { ChatLine } from '../packages/talk-sdk/src/browser/conversation.ts'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { PROFILES, SdkRefused } from '../packages/talk-sdk/src/browser/profiles.ts'
import { TAIL_MS } from '../packages/talk-sdk/src/browser/recorder.ts'
import { createPageSDK } from '../packages/talk-sdk/src/browser/sdk.ts'
import { fakeClock, fakeMic, fakeSpeech, flush } from './talk-sdk-fakes.ts'

const A = (id: string, role: 'user' | 'bot', text = id): AppLine => ({ id, role, text, ts: '2026-01-01T00:00:00Z' })

describe('appTransport', () => {
  test('transcribe and send go to the app; pictures and reactions are refused', async () => {
    const sent: string[] = []
    const t = appTransport({ transcribe: async () => ({ text: 'hi' }), send: async text => { sent.push(text); return { id: 'u1' } } })
    expect(await t.transcribe(new Blob(['x']), 'anybot')).toEqual({ text: 'hi' })
    expect(await t.chatSend('anybot', 'voice', 'hello')).toEqual({ id: 'u1' })
    expect(sent).toEqual(['hello'])
    for (const p of [t.chatAttach('b', 't', [], ''), t.chatImage('b', 'x'), t.chatReact('b', 't', 'i', '👍')]) {
      expect(await p.catch(e => e)).toBeInstanceOf(SdkRefused)
    }
  })

  test('fromAppLine: bot → out, user → in', () => {
    expect(fromAppLine(A('1', 'bot', 'yo'))).toEqual({ id: '1', direction: 'out', text: 'yo', ts: '2026-01-01T00:00:00Z' })
    expect(fromAppLine({ id: '2', role: 'user', text: 'me' }).direction).toBe('in')
  })
})

describe('followThread', () => {
  test('recent lines first, then only what is new; a failure resyncs from the recent lines', async () => {
    const clock = fakeClock()
    const asked: (string | null)[] = []
    const answers: (AppLine[] | Error)[] = [[A('1', 'user'), A('2', 'bot')], [], [A('3', 'user')], new Error('gone'), [A('2', 'bot'), A('3', 'user'), A('4', 'bot')]]
    const got: ChatLine[][] = []
    const stop = followThread(async after => {
      asked.push(after)
      const a = answers.shift() ?? []
      if (a instanceof Error) throw a
      return a
    }, l => got.push(l), { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, retryMs: 100, minPollMs: 50 })
    for (let i = 0; i < 20; i++) { await flush(10); clock.advance(50) }
    stop()
    expect(asked.slice(0, 5)).toEqual([null, '2', '2', '3', null])
    expect(got.map(g => g.map(l => l.id).join(','))).toEqual(['1,2', '1,2,3', '2,3,4'])
    const n = asked.length
    clock.advance(1000); await flush(10)
    expect(asked.length).toBe(n) // stopped
  })
})

describe('followThread: no leaks', () => {
  test('many empty looks leave no abort listeners behind', async () => {
    const proto = AbortSignal.prototype as unknown as { addEventListener: (...a: unknown[]) => void; removeEventListener: (...a: unknown[]) => void }
    const add = proto.addEventListener, remove = proto.removeEventListener
    let live = 0
    proto.addEventListener = function (this: unknown, ...a: unknown[]) { if (a[0] === 'abort') live++; return add.apply(this, a) }
    proto.removeEventListener = function (this: unknown, ...a: unknown[]) { if (a[0] === 'abort') live--; return remove.apply(this, a) }
    try {
      const clock = fakeClock()
      let looks = 0
      const stop = followThread(async () => { looks++; return looks === 1 ? [A('1', 'bot')] : [] }, () => {},
        { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, minPollMs: 50 })
      for (let i = 0; i < 40; i++) { await flush(10); clock.advance(50) }
      expect(looks).toBeGreaterThan(30)
      expect(live).toBeLessThan(5) // one per look would be 30+
      stop()
    } finally { proto.addEventListener = add; proto.removeEventListener = remove }
  })
})

describe('createPageSDK, profile app', () => {
  test('the profile: typing, history, live; no pictures, reactions, bot picking or voice settings', () => {
    const p = PROFILES.app
    expect(p.caps).toMatchObject({ typing: true, history: true, live: true, attach: false, react: false, pickBot: false, voiceSettings: false })
    expect(p.never).toEqual(expect.arrayContaining(['chat.attach', 'chat.react', 'bots.select', 'voice.set', 'voice.sample']))
  })

  test('hold to talk over the app: sent with NO suffix (spokenSuffix ""), the answer read aloud', async () => {
    const clock = fakeClock()
    const mic = fakeMic(clock)
    const speech = fakeSpeech()
    const sent: string[] = []
    const { sdk, host } = createPageSDK({
      profile: 'app', bot: 'alphabot', kv: memoryKV({ 'sya:talk-speak-replies': '1' }), spokenSuffix: '',
      transport: appTransport({ transcribe: async () => ({ text: 'what is a comet' }), send: async text => { sent.push(text); return { id: 'u1' } } }),
      recorder: mic.deps, speech: speech.out, mic: true, secure: true, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    })
    host.setVoiceHost({ ok: true, kokoroOk: true, defaultVoice: 'kokoro:af_heart', voices: ['kokoro:af_heart'] })
    host.setBots([{ bot: 'alphabot', running: true }])
    await sdk.talk.start()
    await flush()
    clock.advance(1500)
    await sdk.talk.stop()
    clock.advance(TAIL_MS)
    await flush()
    expect(sent).toEqual(['what is a comet'])
    host.setLines([fromAppLine(A('u1', 'user', 'what is a comet')), fromAppLine(A('b1', 'bot', 'A ball of ice.'))])
    await flush()
    expect(speech.said.map(s => s.text)).toEqual(['A ball of ice.'])
    expect(await sdk.chat.attach([{}]).catch(e => e)).toBeInstanceOf(SdkRefused)
    expect(await sdk.voice.set({ muted: true }).catch(e => e)).toBeInstanceOf(SdkRefused)
    expect(await sdk.voice.sample().catch(e => e)).toBeInstanceOf(SdkRefused)
  })
})
