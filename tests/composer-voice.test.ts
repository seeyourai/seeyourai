// The Mail compose box's mic: recorded here, transcribed on this host, and only ever
// added to the box. The browser's speech recognition (which uploads audio) is gone.

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { appendTranscript, createDictation, createHoldInput, draftAfterSend, micChoice, type DictationState, type DictationTranscript } from '../src/ui/dictation.ts'
import { HIDDEN_HINT, MIN_HOLD_MS, NOT_READY_HINT, TAIL_MS, TAP_HINT } from '../packages/talk-sdk/src/browser/recorder.ts'
import { fakeClock, fakeMic, flush } from './talk-sdk-fakes.ts'

const UI = join(import.meta.dir, '../src/ui')

describe('no browser speech recognition', () => {
  test('nothing under src/ui uses SpeechRecognition or webkitSpeechRecognition', () => {
    const hits: string[] = []
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(tsx?|js)$/.test(f) && /\b(webkit)?SpeechRecognition\b/.test(readFileSync(p, 'utf8'))) hits.push(p)
      }
    }
    walk(UI)
    expect(hits).toEqual([])
  })
})

describe('appendTranscript', () => {
  test('adds to the draft, never replaces it', () => {
    expect(appendTranscript('', 'hello there')).toBe('hello there')
    expect(appendTranscript('so', 'hello')).toBe('so hello')
    expect(appendTranscript('so ', 'hello')).toBe('so hello')
    expect(appendTranscript('line one\n', ' two ')).toBe('line one\ntwo')
    expect(appendTranscript('keep me', '   ')).toBe('keep me')
  })
})

describe('draftAfterSend', () => {
  test('a transcript that lands while the send is in flight survives the clear', () => {
    // Enter pressed on "so", then the clip that was transcribing lands: appendTranscript.
    const sent = 'so'
    const meanwhile = appendTranscript(sent, 'hello there')
    expect(draftAfterSend(meanwhile, sent)).toBe('hello there')
  })
  test('nothing came in: the box is empty', () => {
    expect(draftAfterSend('so', 'so')).toBe('')
    expect(draftAfterSend('so ', 'so ')).toBe('')
  })
  test('the box no longer starts with what was sent: left alone, never cleared', () => {
    expect(draftAfterSend('other', 'so')).toBe('other')
  })
})

function rig(o: { transcript?: DictationTranscript | Error; deny?: string; hold?: boolean; holdPrompt?: boolean } = {}) {
  const clock = fakeClock()
  const mic = fakeMic(clock, o.deny ? { deny: o.deny } : {})
  if (o.holdPrompt) mic.holdPrompt()
  const texts: string[] = []
  const states: DictationState[] = []
  const clips: Blob[] = []
  let resolve: ((t: DictationTranscript) => void) | null = null
  const d = createDictation({
    recorder: mic.deps,
    transcribe: (audio: Blob) => {
      clips.push(audio)
      if (o.hold) return new Promise(res => { resolve = res })
      const t = o.transcript ?? { text: 'hello world', empty: false }
      return t instanceof Error ? Promise.reject(t) : Promise.resolve(t)
    },
    onText: t => texts.push(t),
    onState: s => states.push(s),
  })
  /** Hold the mic for `ms`, let go, and let the tail run out. */
  const say = async (ms = 1500) => {
    d.press()
    await flush()
    clock.advance(ms)
    d.release()
    clock.advance(TAIL_MS + 10)
    await flush()
  }
  const micLive = () => mic.tracks.some(t => !t.stopped)
  return { d, mic, clock, texts, states, clips, say, micLive, finish: (t: DictationTranscript) => resolve?.(t) }
}

describe('createDictation', () => {
  test('hold, talk, let go: the words go to onText (the box), and the mic is handed back', async () => {
    const r = rig()
    r.d.press()
    await flush()
    expect(r.d.state.phase).toBe('recording')
    expect(r.micLive()).toBe(true)
    r.clock.advance(1500)
    r.d.release()
    expect(r.d.state.phase).toBe('transcribing')
    r.clock.advance(TAIL_MS + 10)
    await flush()
    expect(r.clips).toHaveLength(1)
    expect(r.texts).toEqual(['hello world'])
    expect(r.d.state).toEqual({ phase: 'idle', status: '' })
    // No warm mic: released at once, not after RELEASE_MIC_AFTER_MS.
    expect(r.micLive()).toBe(false)
    expect(r.clock.pending()).toBe(0)
  })

  test('nothing heard: says so, adds nothing', async () => {
    const r = rig({ transcript: { text: '', empty: true, reason: 'silence' } })
    await r.say()
    expect(r.texts).toEqual([])
    expect(r.d.state.phase).toBe('idle')
    expect(r.d.state.status).toContain('silent')
    expect(r.micLive()).toBe(false)
  })

  test('the host fails: a readable error, nothing added, the mic handed back', async () => {
    const r = rig({ transcript: new Error('speech to text is not set up on this host') })
    await r.say()
    expect(r.texts).toEqual([])
    expect(r.d.state.phase).toBe('error')
    expect(r.d.state.status).toBe('Could not transcribe: speech to text is not set up on this host')
    expect(r.micLive()).toBe(false)
  })

  test('a tap is discarded with the hold hint, never transcribed, and the mic is handed back', async () => {
    const r = rig()
    r.d.press()
    await flush()
    r.clock.advance(MIN_HOLD_MS - 100)
    r.d.release()
    await flush()
    expect(r.clips).toHaveLength(0)
    expect(r.d.state).toEqual({ phase: 'idle', status: TAP_HINT })
    expect(r.micLive()).toBe(false)
  })

  test('mic blocked: says how to allow it', async () => {
    const r = rig({ deny: 'NotAllowedError' })
    r.d.press()
    await flush()
    expect(r.d.state.phase).toBe('error')
    expect(r.d.state.status).toContain('NotAllowedError')
  })

  test('dispose() mid-hold: nothing transcribed, the mic not live', async () => {
    const r = rig()
    r.d.press()
    await flush()
    expect(r.micLive()).toBe(true)
    r.d.dispose()
    r.clock.advance(5000)
    await flush()
    expect(r.micLive()).toBe(false)
    expect(r.clips).toHaveLength(0)
    expect(r.texts).toEqual([])
  })

  test('hide() while holding: dropped with the hidden hint, the mic handed back', async () => {
    const r = rig()
    r.d.press()
    await flush()
    r.clock.advance(1500)
    r.d.hide()
    r.clock.advance(TAIL_MS + 10)
    await flush()
    expect(r.clips).toHaveLength(0)
    expect(r.d.state).toEqual({ phase: 'idle', status: HIDDEN_HINT })
    expect(r.micLive()).toBe(false)
  })

  test('hide() in the tail: they had let go, so it is transcribed now; the mic handed back', async () => {
    const r = rig()
    r.d.press()
    await flush()
    r.clock.advance(1500)
    r.d.release()
    r.d.hide()
    await flush()
    expect(r.clips).toHaveLength(1)
    expect(r.texts).toEqual(['hello world'])
    expect(r.micLive()).toBe(false)
  })

  test('let go before the mic was granted: the stream that arrives late is stopped at once', async () => {
    const r = rig({ holdPrompt: true })
    r.d.press()
    await flush()
    r.clock.advance(1500)
    r.d.release()
    expect(r.d.state).toEqual({ phase: 'idle', status: NOT_READY_HINT })
    r.mic.grant()
    await flush()
    expect(r.mic.getStreamCalls).toBe(1)
    expect(r.micLive()).toBe(false)
    expect(r.clips).toHaveLength(0)
    expect(r.clock.pending()).toBe(0)
  })

  test('a press while the last clip is still transcribing is ignored; a late answer after dispose adds nothing', async () => {
    const r = rig({ hold: true })
    await r.say()
    expect(r.d.state.phase).toBe('transcribing')
    const opened = r.mic.getStreamCalls
    r.d.press()
    await flush()
    expect(r.mic.getStreamCalls).toBe(opened)
    r.d.dispose()
    r.finish({ text: 'too late', empty: false })
    await flush()
    expect(r.texts).toEqual([])
  })
})

describe('createHoldInput', () => {
  const make = () => {
    const calls: string[] = []
    const h = createHoldInput({ press: () => calls.push('press'), release: () => calls.push('release') })
    return { h, calls }
  }
  test('a second finger neither starts a second hold nor ends the first', () => {
    const { h, calls } = make()
    h.pointerDown(1)
    h.pointerDown(2)
    h.pointerUp(2)
    expect(calls).toEqual(['press'])
    h.pointerUp(1)
    expect(calls).toEqual(['press', 'release'])
    h.pointerUp(1)
    expect(calls).toEqual(['press', 'release'])
  })
  test('Space and Enter hold it; key repeat is ignored; other keys are not the mic\'s', () => {
    const { h, calls } = make()
    expect(h.keyDown('KeyA', false)).toBe(false)
    expect(h.keyDown('Space', false)).toBe(true)
    expect(h.keyDown('Space', true)).toBe(true)
    expect(h.keyDown('Enter', false)).toBe(true) // another hold key while held: no second press
    expect(h.keyUp('Enter')).toBe(false)
    expect(calls).toEqual(['press'])
    expect(h.keyUp('Space')).toBe(true)
    expect(calls).toEqual(['press', 'release'])
    h.keyDown('Enter', false)
    h.keyUp('Enter')
    expect(calls).toEqual(['press', 'release', 'press', 'release'])
  })
  test('losing focus lets go; reset forgets without letting go; blur when not held does nothing', () => {
    const { h, calls } = make()
    h.blur()
    expect(calls).toEqual([])
    h.pointerDown(7)
    h.blur()
    expect(calls).toEqual(['press', 'release'])
    expect(h.held).toBe(false)
    h.keyDown('Space', false)
    h.reset()
    h.keyUp('Space')
    h.blur()
    expect(calls).toEqual(['press', 'release', 'press'])
  })
})

describe('when the compose box shows a mic', () => {
  const ok = { transcribe: { ok: true } }
  const missing = { transcribe: { ok: false } }
  test('micChoice: none without a secure page, a bot, or an answer from the host', () => {
    expect(micChoice({ secure: false, voiceBot: 'x', avail: ok })).toBe('none')
    expect(micChoice({ secure: true, avail: ok })).toBe('none')
    expect(micChoice({ secure: true, voiceBot: 'x', avail: null })).toBe('none')
  })
  test('micChoice: set up speech where it is not installed, else the mic', () => {
    expect(micChoice({ secure: true, voiceBot: 'x', avail: missing })).toBe('setup')
    expect(micChoice({ secure: true, voiceBot: 'x@other', avail: ok })).toBe('mic')
  })

  // micSupported is what feeds `secure`: stub the browser globals around it.
  const g = globalThis as Record<string, unknown>
  const KEYS = ['window', 'navigator', 'MediaRecorder'] as const
  const withGlobals = async (v: Partial<Record<(typeof KEYS)[number], unknown>>, fn: () => void | Promise<void>) => {
    const saved = KEYS.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const)
    try {
      for (const k of KEYS) Object.defineProperty(globalThis, k, { value: v[k], configurable: true, writable: true })
      await fn()
    } finally {
      for (const [k, d] of saved) { if (d) Object.defineProperty(globalThis, k, d); else delete g[k] }
    }
  }
  const micPath: string = '../packages/talk-sdk/src/browser/dom-mic.ts'
  test('micSupported: only a secure page with getUserMedia and MediaRecorder', async () => {
    const { micSupported } = (await import(micPath)) as { micSupported(): boolean }
    const nav = { mediaDevices: { getUserMedia() { /* */ } } }
    class MR { /* */ }
    await withGlobals({}, () => { expect(micSupported()).toBe(false) })
    await withGlobals({ window: { isSecureContext: false }, navigator: nav, MediaRecorder: MR }, () => { expect(micSupported()).toBe(false) })
    await withGlobals({ window: { isSecureContext: true }, navigator: {}, MediaRecorder: MR }, () => { expect(micSupported()).toBe(false) })
    await withGlobals({ window: { isSecureContext: true }, navigator: nav }, () => { expect(micSupported()).toBe(false) })
    await withGlobals({ window: { isSecureContext: true }, navigator: nav, MediaRecorder: MR }, () => { expect(micSupported()).toBe(true) })
  })
})
