// The talk SDK as a whole (packages/talk-sdk/src/browser/sdk.ts).

import { describe, expect, test } from 'bun:test'
import { spokenNote, type ChatLine } from '../packages/talk-sdk/src/browser/conversation.ts'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { REACTED_WAIT_MS } from '../packages/talk-sdk/src/browser/questions.ts'
import { TAIL_MS } from '../packages/talk-sdk/src/browser/recorder.ts'
import { PROFILES, SdkRefused, type ProfileName } from '../packages/talk-sdk/src/browser/profiles.ts'
import { createPageSDK, GIVE_UP_MS } from '../packages/talk-sdk/src/browser/sdk.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport, flush } from './talk-sdk-fakes.ts'

const HOST = { ok: true, kokoroOk: true, defaultVoice: 'kokoro:af_heart', voices: ['kokoro:af_heart', 'kokoro:af_bella'] }
const L = (id: string, direction: 'in' | 'out', text = id): ChatLine => ({ id, direction, text, ts: '2026-01-01T00:00:00Z' })

function make(profile: ProfileName, o: { bot?: string; heard?: string; kv?: ReturnType<typeof memoryKV>; mic?: boolean } = {}) {
  const clock = fakeClock()
  const mic = fakeMic(clock)
  const speech = fakeSpeech()
  const tr = fakeTransport({ heard: o.heard })
  const kv = o.kv ?? memoryKV()
  const { sdk, host } = createPageSDK({
    profile, bot: o.bot ?? 'sparkbot', kv, transport: tr.t, recorder: mic.deps, speech: speech.out,
    mic: o.mic ?? true, secure: true, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
  })
  host.setVoiceHost(HOST)
  host.setBots([{ bot: 'sparkbot', running: true }, { bot: 'otherbot', running: true }])
  return { clock, mic, speech, tr, kv, sdk, host }
}

async function rejects(p: Promise<unknown>): Promise<Error> {
  try { await p } catch (e) { return e as Error }
  throw new Error('expected a rejection')
}

describe('talk SDK: push-to-talk end to end', () => {
  test('hold, speak, let go → transcribed here, sent with the text-reply spoken suffix, waiting; the answer is NOT read aloud by default', async () => {
    const r = make('owner')
    const phases: string[] = []
    r.sdk.on('talk', e => phases.push(e.phase))
    await r.sdk.talk.start()
    expect(r.speech.primes).toBe(1) // the gesture's activation, banked
    await flush()
    r.clock.advance(1500)
    await r.sdk.talk.stop()
    r.clock.advance(TAIL_MS)
    await flush()
    expect(r.tr.sends).toEqual([{ bot: 'sparkbot', thread: 'voice', text: 'what is a comet' + spokenNote({ mode: 'clip', spokenReply: false }) }])
    expect(r.tr.sends[0]!.text).toContain('transcribed locally')
    expect(r.tr.sends[0]!.text).toContain('shown as text, not read aloud')
    expect(r.tr.sends[0]!.text).not.toContain('Your reply is read aloud')
    expect(r.sdk.getState()).toMatchObject({ phase: 'waiting', heard: 'what is a comet', heardTyped: false })
    expect(phases).toEqual(['starting', 'recording', 'transcribing', 'sending', 'waiting'])

    // History replayed by the socket is never "the answer"…
    const replies: string[] = []
    r.sdk.on('reply', l => replies.push(l.text))
    r.host.setLines([L('old', 'out', 'history'), L('in-1', 'in'), L('r1', 'out', 'A ball of ice.')])
    await flush()
    expect(replies).toEqual(['A ball of ice.'])
    expect(r.speech.said).toEqual([])
    expect(r.sdk.getState().replies.map(l => l.id)).toEqual(['r1'])
    // …and the same line is never handled twice.
    r.host.setLines([L('old', 'out'), L('in-1', 'in'), L('r1', 'out', 'A ball of ice.')])
    await flush()
    expect(r.speech.said).toHaveLength(0)
  })

  test('a clip with speakReplies opted in says the reply is read aloud and speaks it; autoSpeak(false) still suppresses it', async () => {
    const r = make('owner')
    await r.sdk.voice.set({ speakReplies: true })
    expect(r.kv.dump()['sya:talk-speak-replies']).toBe('1')
    await r.sdk.talk.start()
    await flush()
    r.clock.advance(1500)
    await r.sdk.talk.stop()
    r.clock.advance(TAIL_MS)
    await flush()
    expect(r.tr.sends[0]!.text).toBe('what is a comet' + spokenNote({ mode: 'clip', spokenReply: true }))
    r.host.setLines([L('in-1', 'in'), L('r1', 'out', 'A ball of ice.')])
    await flush()
    expect(r.speech.said.map(s => s.text)).toEqual(['A ball of ice.'])

    await r.sdk.talk.autoSpeak(false)
    await r.sdk.talk.start()
    await flush()
    r.clock.advance(1500)
    await r.sdk.talk.stop()
    r.clock.advance(TAIL_MS)
    await flush()
    expect(r.tr.sends[1]!.text).toBe('what is a comet' + spokenNote({ mode: 'clip', spokenReply: false }))
  })

  test('two pages on one thread: a question asked on the other one is answered aloud only there', async () => {
    const a = make('owner', { kv: memoryKV({ 'sya:talk-speak-replies': '1' }) })
    const b = make('owner', { kv: memoryKV({ 'sya:talk-speak-replies': '1' }) })
    await a.sdk.chat.send('first') // in-1 of page a
    let thread = [L('in-1', 'in'), L('r1', 'out', 'one'), L('r1b', 'out', 'and one more')]
    a.host.setLines(thread); b.host.setLines(thread)
    await flush(); await flush(); await flush()
    expect(a.speech.said.map(s => s.text)).toEqual(['one', 'and one more'])
    // Asked on page b.
    b.tr.t.chatSend = async () => ({ id: 'in-b' })
    await b.sdk.chat.send('second')
    thread = [...thread, L('in-b', 'in'), L('r2', 'out', 'two')]
    a.host.setLines(thread); b.host.setLines(thread)
    await flush(); await flush(); await flush()
    expect(b.speech.said.map(s => s.text)).toEqual(['two'])
    expect(a.speech.said.map(s => s.text)).toEqual(['one', 'and one more'])
    // And page a again: it reads its own.
    a.tr.t.chatSend = async () => ({ id: 'in-a2' })
    await a.sdk.chat.send('third')
    thread = [...thread, L('in-a2', 'in'), L('r3', 'out', 'three')]
    a.host.setLines(thread); b.host.setLines(thread)
    await flush(); await flush(); await flush()
    expect(a.speech.said.map(s => s.text)).toEqual(['one', 'and one more', 'three'])
    expect(b.speech.said.map(s => s.text)).toEqual(['two'])
  })

  test('a question asked elsewhere before ours was answered does not lose our answer', async () => {
    const r = make('owner', { kv: memoryKV({ 'sya:talk-speak-replies': '1' }) })
    await r.sdk.chat.send('mine')
    r.host.setLines([L('in-1', 'in'), L('theirs', 'in'), L('r1', 'out', 'one')])
    await flush()
    expect(r.speech.said.map(s => s.text)).toEqual(['one'])
  })

  test('our own next line is not taken for somebody else\'s while it is being sent', async () => {
    const r = make('owner', { kv: memoryKV({ 'sya:talk-speak-replies': '1' }) })
    await r.sdk.chat.send('first')
    r.host.setLines([L('in-1', 'in'), L('r1', 'out', 'one')])
    await flush()
    let sent!: (v: { id: string }) => void
    r.tr.t.chatSend = () => new Promise(res => { sent = res })
    const p = r.sdk.chat.send('second')
    r.host.setLines([L('in-1', 'in'), L('r1', 'out', 'one'), L('in-2', 'in'), L('r2', 'out', 'two')])
    sent({ id: 'in-2' })
    await p
    await flush()
    expect(r.speech.said.map(s => s.text)).toEqual(['one', 'two'])
  })

  /** Two pages on one thread; a send is in the thread (and on both sockets) before its response. */
  function twoPages() {
    const a = make('owner', { kv: memoryKV({ 'sya:talk-speak-replies': '1' }) }), b = make('owner', { kv: memoryKV({ 'sya:talk-speak-replies': '1' }) })
    const thread: ChatLine[] = []
    const show = async () => { a.host.setLines([...thread]); b.host.setLines([...thread]); await flush(30) }
    let held: (() => void) | null = null
    let hold = false
    for (const [name, p] of [['a', a], ['b', b]] as const) {
      let n = 0
      p.tr.t.chatSend = p.tr.t.chatAttach = async () => {
        const id = `in-${name}${++n}`
        thread.push(L(id, 'in'))
        await show()
        if (hold) await new Promise<void>(r => { held = r })
        return { id }
      }
    }
    return {
      a, b, thread, show,
      bot: async (text: string) => { thread.push(L(text, 'out', text)); await show() },
      hold: () => { hold = true },
      let: async () => { hold = false; held?.(); await flush(30) },
      said: (p: typeof a) => p.speech.said.map(s => s.text),
    }
  }

  test('two pages: an old answer from the other one is not read while the next question is sent', async () => {
    for (const how of ['typed', 'picture', 'held'] as const) {
      const t = twoPages()
      await t.a.sdk.chat.send('one'); await t.bot('r1')
      await t.b.sdk.chat.send('two'); await t.bot('r2')
      t.hold()
      let p: Promise<unknown> = Promise.resolve()
      if (how === 'typed') p = t.a.sdk.chat.send('three')
      else if (how === 'picture') p = t.a.sdk.chat.attach([{}])
      else {
        await t.a.sdk.talk.start(); await flush(); t.a.clock.advance(1000)
        await t.a.sdk.talk.stop(); t.a.clock.advance(TAIL_MS)
      }
      await flush(30) // its own line is here by socket, and any other line makes it look again
      await t.show()
      expect([how, t.said(t.a), t.said(t.b)]).toEqual([how, ['r1'], ['r2']])
      await t.let()
      await p
      expect(t.said(t.a)).toEqual(['r1'])
      await t.bot('r3')
      expect([how, t.said(t.a), t.said(t.b)]).toEqual([how, ['r1', 'r3'], ['r2']])
    }
  })

  test('two pages: an answer that overtakes the response to its question is read, once the response is there', async () => {
    const t = twoPages()
    await t.a.sdk.chat.send('one'); await t.bot('r1')
    t.hold()
    const p = t.a.sdk.chat.send('two')
    await flush(30)
    await t.bot('r2')
    await t.let(); await p; await flush(30)
    expect([t.said(t.a), t.said(t.b)]).toEqual([['r1', 'r2'], []])
    expect([t.a.sdk.getState().phase, t.a.sdk.getState().replies.map(l => l.id)]).toEqual(['idle', ['r2']])
  })

  test('two pages: asked on the other one while a picture is still being sent here', async () => {
    const t = twoPages()
    await t.a.sdk.chat.send('one'); await t.bot('r1')
    let done!: (v: { id: string }) => void
    t.a.tr.t.chatAttach = () => new Promise(res => { done = res })
    const p = t.a.sdk.chat.attach([{}])
    await flush()
    await t.b.sdk.chat.send('two'); await t.bot('r2')
    expect([t.said(t.a), t.said(t.b)]).toEqual([['r1'], ['r2']])
    t.thread.push(L('in-pic', 'in'))
    done({ id: 'in-pic' })
    await p
    await t.bot('r3')
    expect([t.said(t.a), t.said(t.b)]).toEqual([['r1', 'r3'], ['r2']])
  })

  test('two pages: the last question here got no words: what is asked on the other one is read only there', async () => {
    for (const how of ['reaction', 'gave up'] as const) {
      const t = twoPages()
      await t.a.sdk.chat.send('one')
      if (how === 'reaction') { t.thread[0] = { ...t.thread[0]!, reactions: [{ emoji: '👍', by: ['bot'] }] }; await t.show() }
      t.a.clock.advance(how === 'reaction' ? REACTED_WAIT_MS : GIVE_UP_MS)
      await t.b.sdk.chat.send('two'); await t.bot('r2')
      expect([how, t.said(t.a), t.said(t.b)]).toEqual([how, [], ['r2']])
      await t.a.sdk.chat.send('three'); await t.bot('r3')
      expect([how, t.said(t.a), t.said(t.b)]).toEqual([how, ['r3'], ['r2']])
    }
  })

  test('words that follow a reaction, or come very late, are still read', async () => {
    const t = twoPages()
    await t.a.sdk.chat.send('one')
    t.thread[0] = { ...t.thread[0]!, reactions: [{ emoji: '👍', by: ['bot'] }] }
    await t.show()
    t.a.clock.advance(GIVE_UP_MS)
    await t.bot('r1')
    expect(t.said(t.a)).toEqual(['r1'])
  })

  test('silence and short recordings say why', async () => {
    const r = make('owner', { heard: '' })
    await r.sdk.talk.start(); await flush(); r.clock.advance(1000)
    await r.sdk.talk.stop(); r.clock.advance(TAIL_MS); await flush()
    expect(r.sdk.getState()).toMatchObject({ phase: 'idle', status: 'That was silent — is the mic muted?' })
    expect(r.tr.sends).toHaveLength(0)
  })

  test('no answer after GIVE_UP_MS: stop saying "waiting"; a late answer still lands', async () => {
    const r = make('owner')
    await r.sdk.chat.send('hello')
    expect(r.sdk.getState().phase).toBe('waiting')
    r.clock.advance(GIVE_UP_MS)
    expect(r.sdk.getState().phase).toBe('idle')
    expect(r.sdk.getState().status).toBe('No reply after 3m 0s. If one arrives it will still appear here.')
    r.host.setLines([L('in-1', 'in'), L('late', 'out', 'sorry, busy')])
    expect(r.sdk.getState().replies.map(l => l.id)).toEqual(['late'])
  })

  test('mute: answers are not spoken, but replay (an explicit ask) is', async () => {
    const r = make('owner')
    await r.sdk.voice.set({ muted: true })
    expect(r.kv.dump()['sya:talk-muted']).toBe('1')
    await r.sdk.chat.send('hi')
    r.host.setLines([L('in-1', 'in'), L('r', 'out', 'hello there')])
    await flush()
    expect(r.speech.said).toHaveLength(0)
    expect(await r.sdk.speak('x')).toBe('muted')
    await r.sdk.talk.replay()
    await flush()
    expect(r.speech.said.map(s => s.text)).toEqual(['hello there'])
  })

  test('the owner chat view sends quietly: no anchor, nothing read aloud', async () => {
    const r = make('owner')
    await r.sdk.chat.send('reading, not listening', { quiet: true })
    expect(r.sdk.getState()).toMatchObject({ phase: 'idle', waitStart: null })
    r.host.setLines([L('in-1', 'in'), L('r', 'out', 'ok')])
    await flush()
    expect(r.speech.said).toHaveLength(0)
  })

  test('a reply carries the message it answers to the transport (the Talk page\'s Reply)', async () => {
    const r = make('owner')
    await r.sdk.chat.send('yes, that one', { quiet: true, replyTo: 'out-7' })
    await r.sdk.chat.attach([{ name: 'a.png' }], 'and this', { quiet: true, replyTo: 'out-8' })
    await r.sdk.chat.send('a plain one', { quiet: true })
    expect(r.tr.sends.map(s => s.replyTo)).toEqual(['out-7', undefined])
    expect(r.tr.sends[1]).not.toHaveProperty('replyTo')
    expect(r.tr.attaches.map(a => a.replyTo)).toEqual(['out-8'])
  })

  test('voice.set with sample says "Hi! This is <voice>." in the new voice', async () => {
    const r = make('owner')
    await r.sdk.voice.set({ voice: 'kokoro:af_bella' }, { sample: true })
    await flush()
    expect(r.speech.said[0]).toMatchObject({ via: 'host', text: 'Hi! This is Bella.', voice: 'kokoro:af_bella' })
    expect(r.kv.dump()).toEqual({ 'sya:talk-voice': 'kokoro:af_bella' })
  })

  test('switching bots drops the old conversation', async () => {
    const r = make('owner')
    await r.sdk.chat.send('hi')
    r.host.setBot('otherbot')
    expect(r.sdk.getState()).toMatchObject({ bot: 'otherbot', phase: 'idle', heard: '', replies: [] })
    r.host.setLines([L('in-1', 'in'), L('r', 'out', 'stale')])
    expect(r.sdk.getState().replies).toEqual([])
  })

  test('a failed send says why and fails the call', async () => {
    const r = make('owner')
    r.tr.failNext(Object.assign(new Error('signed out'), { status: 401 }))
    expect((await rejects(r.sdk.chat.send('hi'))).message).toBe('signed out')
    expect(r.sdk.getState().phase).not.toBe('waiting')
  })
})

describe('talk SDK: the profile is enforced in the SDK, for every caller', () => {
  test('a method the profile does not allow rejects with SdkRefused and does nothing', async () => {
    const r = make('owner')
    const caps = PROFILES.owner.caps as Record<string, boolean>
    const was = { ...caps }
    try {
      Object.assign(caps, { typing: false, attach: false, pickBot: false })
      const e = await rejects(r.sdk.chat.send('hi'))
      expect(e).toBeInstanceOf(SdkRefused)
      expect(e.message).toBe('chat.send is not available on this page')
      expect(r.sdk.can('typing')).toBe(false)
      await rejects(r.sdk.chat.attach([{}], 'x'))
      await rejects(r.sdk.bots.select('otherbot'))
    } finally { Object.assign(caps, was) }
    expect(r.tr.sends).toHaveLength(0)
    expect(r.tr.attaches).toHaveLength(0)
  })
  test('the owner: pictures with a caption, every bot', async () => {
    const r = make('owner')
    const picked: string[] = []
    r.host.setCallbacks({ onSelectBot: b => picked.push(b) })
    expect(await r.sdk.chat.attach([{ name: 'a.png' }], 'look')).toEqual({ id: 'in-1' })
    expect(r.tr.attaches).toEqual([{ bot: 'sparkbot', files: [{ name: 'a.png' }], caption: 'look' }])
    expect((await r.sdk.bots.list()).map(b => b.bot)).toEqual(['sparkbot', 'otherbot'])
    await r.sdk.bots.select('otherbot')
    expect(picked).toEqual(['otherbot'])
  })
  test('remote bots (bot@host) are ordinary names: listed, selected, sent to as-is', async () => {
    const r = make('owner')
    r.host.setBots([{ bot: 'sparkbot', running: true }, { bot: 'sparkbot@far-host', running: true }])
    const picked: string[] = []
    r.host.setCallbacks({ onSelectBot: b => picked.push(b) })
    await r.sdk.bots.select('sparkbot@far-host')
    expect(picked).toEqual(['sparkbot@far-host'])
    r.host.setBot('sparkbot@far-host')
    await r.sdk.chat.send('hi')
    expect(r.tr.sends[0]!.bot).toBe('sparkbot@far-host')
  })
  test('no microphone: talk.start says why instead of pretending', async () => {
    const r = make('owner', { mic: false })
    expect((await rejects(r.sdk.talk.start())).message).toBe('this browser cannot record')
  })
})
