// Fakes for the talk SDK tests: a manual clock, a fake microphone and
// MediaRecorder, fake speech outputs and a fake HTTP transport. The SDK is pure
// (packages/talk-sdk/src/browser), so these are all it needs to run under `bun test`.

import type { RecorderDeps, RecorderLike, StreamLike } from '../packages/talk-sdk/src/browser/recorder.ts'
import type { VoicePrefs } from '../packages/talk-sdk/src/browser/prefs.ts'
import type { SpeechOutputs } from '../packages/talk-sdk/src/browser/speaker.ts'
import type { Transport } from '../packages/talk-sdk/src/browser/sdk.ts'

/** setTimeout you advance by hand. */
export function fakeClock(start = 1_000_000) {
  let t = start
  let nextId = 1
  const timers = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => t,
    setTimeout: (fn: () => void, ms: number): unknown => { const id = nextId++; timers.set(id, { at: t + ms, fn }); return id },
    clearTimeout: (id: unknown) => { timers.delete(id as number) },
    clearInterval: (id: unknown) => { timers.delete(id as number) },
    /** Fires every `ms` until cleared (clearTimeout clears it too). */
    setInterval(fn: () => void, ms: number): unknown {
      const id = nextId++
      const again = () => { timers.set(id, { at: t + ms, fn: () => { again(); fn() } }) }
      again()
      return id
    },
    pending: () => timers.size,
    /** Move time forward, firing every timer that comes due, in order. */
    advance(ms: number) {
      const end = t + ms
      for (;;) {
        let due: [number, { at: number; fn: () => void }] | null = null
        for (const e of timers) if (e[1].at <= end && (!due || e[1].at < due[1].at)) due = e
        if (!due) break
        timers.delete(due[0])
        t = due[1].at
        due[1].fn()
      }
      t = end
    },
  }
}
export type FakeClock = ReturnType<typeof fakeClock>

/** Let pending promise callbacks run. */
export const flush = async (n = 10) => { for (let i = 0; i < n; i++) await Promise.resolve() }

export class FakeRecorder implements RecorderLike {
  state = 'inactive'
  mimeType: string
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstart: (() => void) | null = null
  onstop: (() => void) | null = null
  startedAt = -1
  stoppedAt = -1
  stops = 0
  constructor(mime: string, private bytes: number, private now: () => number, private o: { silentStart?: boolean; asyncStop?: boolean; setTimeout?(fn: () => void, ms: number): unknown }) {
    this.mimeType = mime || 'audio/webm'
  }
  start() {
    this.state = 'recording'
    this.startedAt = this.now()
    // Like the real one: `start` is an event, later than the call.
    if (!this.o.silentStart) queueMicrotask(() => { if (this.state === 'recording') this.onstart?.() })
  }
  requests = 0
  /** Deliver requested data this much later (0 = as soon as can be). */
  dataAfterMs = 0
  /** Like the real one: the data comes later than the call, and ends where it was asked for. */
  requestData() {
    this.requests++
    const deliver = () => this.ondataavailable?.({ data: new Blob([new Uint8Array(100)]) })
    if (this.dataAfterMs) this.o.setTimeout?.(deliver, this.dataAfterMs)
    else queueMicrotask(deliver)
  }
  stop() {
    this.stops++
    if (this.state !== 'recording') throw Object.assign(new Error('not recording'), { name: 'InvalidStateError' })
    this.state = 'inactive'
    this.stoppedAt = this.now()
    const flush = () => {
      this.ondataavailable?.({ data: new Blob([new Uint8Array(this.bytes)]) })
      this.onstop?.()
    }
    if (this.o.asyncStop) queueMicrotask(flush); else flush()
  }
  /** How long this recorder captured. */
  get capturedMs() { return this.stoppedAt - this.startedAt }
}

export function fakeMic(clock: FakeClock, o: {
  deny?: string
  bytes?: number
  /** The recorder never fires `start`. */
  silentStart?: boolean
  /** stop() delivers its data and `stop` event later, like a real one. */
  asyncStop?: boolean
  /** Fresh tracks begin muted (the device is still waking up). */
  muted?: boolean
} = {}) {
  interface FakeTrack { stopped: boolean; muted: boolean; enabled: boolean; onunmute: (() => void) | null; stop(): void }
  const tracks: FakeTrack[] = []
  const recorders: FakeRecorder[] = []
  let pendingGrant: (() => void) | null = null
  let manual = false
  const stream = (): StreamLike => {
    const track: FakeTrack = { stopped: false, muted: !!o.muted, enabled: true, onunmute: null, stop() { this.stopped = true } }
    tracks.push(track)
    return { get active() { return !track.stopped }, getTracks: () => [track] }
  }
  const deps: RecorderDeps = {
    getStream: () => {
      if (o.deny) return Promise.reject(Object.assign(new Error('denied'), { name: o.deny }))
      if (!manual) return Promise.resolve(stream())
      return new Promise(res => { pendingGrant = () => res(stream()) })
    },
    makeRecorder: (_s, mime) => { const r = new FakeRecorder(mime, o.bytes ?? 4000, clock.now, { ...o, setTimeout: clock.setTimeout }); recorders.push(r); return r },
    mime: () => 'audio/webm;codecs=opus',
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  }
  return {
    deps,
    tracks,
    recorders,
    /** Hold the permission prompt open until grant() is called. */
    holdPrompt() { manual = true },
    grant() { pendingGrant?.(); pendingGrant = null },
    /** The device starts delivering sound. */
    unmute() { for (const t of tracks) { t.muted = false; t.onunmute?.() } },
    get getStreamCalls() { return tracks.length },
  }
}

export function fakeSpeech() {
  const said: { via: 'host' | 'browser'; text: string; pitch: number; rate: number; voice?: string }[] = []
  let hostWorks = true
  let primes = 0
  let stops = 0
  /** Pending utterances: call finish() to end the oldest. */
  const playing: (() => void)[] = []
  let hold = false
  const wait = () => (hold ? new Promise<void>(r => playing.push(r)) : Promise.resolve())
  const out: SpeechOutputs = {
    prime: () => { primes++ },
    stop: () => { stops++; while (playing.length) playing.shift()!() },
    render: async (text, prefs) => {
      if (!hostWorks) throw new Error('host voice down')
      return { clip: { text, prefs } as unknown as Blob, engine: 'kokoro', fellBack: false }
    },
    play: async clip => {
      const { text, prefs } = clip as unknown as { text: string; prefs: VoicePrefs }
      said.push({ via: 'host', text, pitch: prefs.pitch, rate: prefs.rate, voice: prefs.voice })
      await wait()
    },
    browser: async (text, pitch, rate) => { said.push({ via: 'browser', text, pitch, rate }); await wait() },
  }
  return {
    out,
    said,
    get primes() { return primes },
    get stops() { return stops },
    breakHost() { hostWorks = false },
    /** Utterances stay "playing" until finish(). */
    holdSpeech() { hold = true },
    finish() { playing.shift()?.() },
  }
}

export function fakeTransport(o: { heard?: string } = {}) {
  const sends: { bot: string; thread: string; text: string; replyTo?: string }[] = []
  const attaches: { bot: string; files: unknown[]; caption: string; replyTo?: string }[] = []
  const reacts: { bot: string; thread: string; id: string; emoji: string; remove?: boolean }[] = []
  let n = 0
  let failWith: Error | null = null
  const t: Transport = {
    transcribe: async () => (o.heard === '' ? { text: '', empty: true, reason: 'silence' } : { text: o.heard ?? 'what is a comet' }),
    chatSend: async (bot, thread, text, replyTo) => {
      if (failWith) throw failWith
      sends.push({ bot, thread, text, ...(replyTo ? { replyTo } : {}) })
      return { id: `in-${++n}` }
    },
    chatAttach: async (bot, _thread, files, caption, replyTo) => { attaches.push({ bot, files, caption, ...(replyTo ? { replyTo } : {}) }); return { id: `in-${++n}` } },
    chatImage: async () => new Blob(['img']),
    chatReact: async (bot, thread, id, emoji, remove) => {
      reacts.push({ bot, thread, id, emoji, remove })
      return { reactions: remove ? [] : [{ emoji, by: ['human'] }] }
    },
  }
  return { t, sends, attaches, reacts, failNext(e: Error) { failWith = e }, ok() { failWith = null } }
}
