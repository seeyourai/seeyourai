// Push-to-talk RECORDING, the state machine every page uses. The microphone, MediaRecorder,
// Blob and the clock are injected. The numbers are in ./ptt-timing.ts.
//
//   press()   → 'starting', then 'recording' only when the recorder has really started and
//               the mic is not muted.
//   release() → a press shorter than MIN_HOLD_MS: discarded, "Hold the button…"
//             → mic not live yet: nothing was captured, and it says so
//             → otherwise 'transcribing' AT ONCE on screen, while the recording
//               runs on for TAIL_MS; then the audio goes to onAudio().
//   press() during the tail → resumes that same recording (one clip, one message)
//   cancel()  → discarded at once, held or in the tail; never sent
//   hide()    → held: discarded. In the tail: sent now, because the person had let go.
//               The mic is handed back.
//
// One press = one TAKE. Everything asynchronous checks that its take is still the current one,
// so a late event can never act on the next press.
//
// THE MIC IS HELD ONLY WHILE IN USE: Android gives it to ONE app at a time. After a press the
// stream is kept for RELEASE_MIC_AFTER_MS, then handed back. Nothing is recorded before a press.

import { createLevelTracker, type Level, type MeterFrame } from './level.ts'
import {
  MIN_HOLD_MS, pressAction, RELEASE_MIC_AFTER_MS, releaseOutcome, START_SIGNAL_MS, streamUsable, TAIL_MS,
  type TakePhase, type TrackState,
} from './ptt-timing.ts'

export { MIN_HOLD_MS, RELEASE_MIC_AFTER_MS, TAIL_MS }
export const MIN_BLOB_BYTES = 1200

export const TAP_HINT = 'Hold the button while you talk.'
export const NOT_READY_HINT = 'The microphone was not ready yet. Hold the button and wait until it is listening.'
export const HIDDEN_HINT = 'Stopped because the page was hidden. Nothing was sent.'

export interface TrackLike extends TrackState {
  stop(): void
  /** Live talk's mute() switches this off: a disabled track delivers silence and stays open. */
  enabled?: boolean
  onunmute?: (() => void) | null
}
export interface StreamLike { readonly active: boolean; getTracks(): TrackLike[] }
export interface RecorderLike {
  readonly state: string
  readonly mimeType: string
  ondataavailable: ((e: { data: Blob }) => void) | null
  onstart: (() => void) | null
  onstop: (() => void) | null
  start(): void
  stop(): void
  /** Hand over what there is so far (ondataavailable) and go on. */
  requestData?(): void
}

export interface RecorderDeps {
  getStream(): Promise<StreamLike>
  makeRecorder(stream: StreamLike, mime: string): RecorderLike
  /** The best supported audio type ('' = the recorder's default). */
  mime(): string
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(t: unknown): void
  /** A short vibration when recording starts (phones). */
  vibrate?(): void
  /** Report the stream's loudness (dBFS) until the returned function is called; with the new samples, if it can (live talk's clap clap needs them). */
  meter?(stream: StreamLike, onDb: (db: number, frame?: MeterFrame) => void): () => void
  /** The mic has been handed back: free what the meter kept ready. */
  meterOff?(): void
}

export type RecPhase = 'starting' | 'recording' | 'transcribing' | 'idle' | 'error'
/** Why a take was thrown away, as a code. */
export type RecDrop = 'tap' | 'not-ready' | 'hidden' | 'cancelled'

export interface RecorderHooks {
  /** The recorder moved; status '' clears it, undefined leaves it. `drop`: with 'idle'. */
  onPhase(p: RecPhase, status?: string, drop?: RecDrop): void
  /** How loud it is, ~30 a second while recording; null when the take ends. Needs deps.meter. */
  onLevel?(l: Level | null): void
  /** Is anybody drawing it? Asked when a take begins; without it, onLevel is enough. See startMeter(). */
  wantsLevel?(): boolean
  /** A finished, long-enough recording. */
  onAudio(blob: Blob): void
  /** Cut a recording off after this long (null = never). */
  maxRecordMs: number | null
}

/** Pick the first audio type the recorder supports (pass MediaRecorder.isTypeSupported). */
export function pickMime(isTypeSupported: ((m: string) => boolean) | null | undefined): string {
  if (!isTypeSupported) return ''
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    if (isTypeSupported(m)) return m
  }
  return ''
}

interface Take {
  phase: TakePhase
  pressedAt: number
  rec: RecorderLike | null
  stream: StreamLike | null
  /** null = still going. Decided once; only 'send' ever reaches onAudio. */
  outcome: 'send' | 'discard' | null
  tailTimer: unknown
  maxTimer: unknown
  startTimer: unknown
  unmeter: (() => void) | null
}

const stopTracks = (s: StreamLike | null) => { try { s?.getTracks().forEach(t => t.stop()) } catch { /* */ } }

export function createRecorder(deps: RecorderDeps, hooks: RecorderHooks) {
  let stream: StreamLike | null = null
  /** A permission request in flight (a second press waits on the same one). */
  let opening: Promise<StreamLike | null> | null = null
  /** Bumped when the mic is handed back: a stream granted for an older one is closed on arrival. */
  let micGen = 0
  let take: Take | null = null
  let releaseTimer: unknown = null
  let disposed = false
  /** hide() is handing everything back: a hook may not press. */
  let hiding = false

  const clearTimer = (t: unknown) => { if (t !== null) deps.clearTimeout(t) }
  const clearRelease = () => { clearTimer(releaseTimer); releaseTimer = null }
  const clearTake = (t: Take) => {
    clearTimer(t.tailTimer); clearTimer(t.maxTimer); clearTimer(t.startTimer)
    t.tailTimer = t.maxTimer = t.startTimer = null
    for (const tr of t.stream?.getTracks() ?? []) tr.onunmute = null
    try { t.unmeter?.() } catch { /* */ }
  }

  const releaseMic = () => {
    clearRelease()
    micGen++
    opening = null
    stopTracks(stream)
    stream = null
    try { deps.meterOff?.() } catch { /* a meter is a bonus */ }
  }

  const scheduleRelease = () => {
    clearRelease()
    // Never under a recording: the end of the take schedules it again.
    if (stream && !take) releaseTimer = deps.setTimeout(releaseMic, RELEASE_MIC_AFTER_MS)
  }

  const openMic = (): Promise<StreamLike | null> => {
    if (opening) return opening
    const gen = micGen
    const p: Promise<StreamLike | null> = deps.getStream().then(s => {
      if (opening === p) opening = null
      if (disposed || gen !== micGen) { stopTracks(s); return null }
      stream = s
      return s
    }, (err: unknown) => { if (opening === p) opening = null; throw err })
    opening = p
    return p
  }

  /** The take is over: decide it, stop its recorder, free the button. */
  const endTake = (t: Take, outcome: 'send' | 'discard') => {
    if (t.outcome !== null) return
    t.outcome = outcome
    clearTake(t)
    if (take === t) take = null
    if (t.rec && t.rec.state !== 'inactive') { try { t.rec.stop() } catch { /* onstop still delivers what there is */ } }
    scheduleRelease()
    // Last: the page may press() from inside it.
    if (t.unmeter) {
      t.unmeter = null
      try { hooks.onLevel?.(null) } catch { /* a meter is a bonus */ }
    }
  }

  const discard = (status: string | undefined, drop: RecDrop) => {
    const t = take
    if (!t) return
    endTake(t, 'discard')
    if (!take) hooks.onPhase('idle', status, drop) // (not over a press() made while it ended)
  }

  const send = (t: Take) => {
    // The phase first: stopping can deliver the audio synchronously.
    hooks.onPhase('transcribing', '')
    endTake(t, 'send')
  }

  /** The recorder is capturing: only now may the page say "Listening". */
  const announce = (t: Take) => {
    if (take !== t || t.phase !== 'starting' || t.rec?.state !== 'recording') return
    const muted = (t.stream?.getTracks() ?? []).filter(x => x.muted === true)
    if (muted.length) {
      // Open, but the device is not delivering sound yet: wait for it.
      for (const x of muted) x.onunmute = () => announce(t)
      return
    }
    t.phase = 'recording'
    hooks.onPhase('recording', '')
    try { deps.vibrate?.() } catch { /* */ }
  }

  /** Report this take's loudness, if somebody wants it. */
  const startMeter = (t: Take) => {
    if (!deps.meter || !hooks.onLevel || !t.stream || t.unmeter || hooks.wantsLevel?.() === false) return
    const tracker = createLevelTracker()
    try {
      t.unmeter = deps.meter(t.stream, db => { if (take === t) { try { hooks.onLevel!(tracker.push(db)) } catch { /* */ } } })
    } catch { /* no meter: the recording goes on */ }
  }

  const begin = (t: Take, s: StreamLike) => {
    const mime = deps.mime()
    const r = deps.makeRecorder(s, mime)
    const chunks: Blob[] = []
    r.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data) }
    r.onstart = () => announce(t)
    r.onstop = () => {
      if (t.outcome === null) {
        // The browser stopped it (the mic was unplugged or taken away): keep what was said.
        if (t.phase === 'tail' || deps.now() - t.pressedAt >= MIN_HOLD_MS) send(t)
        else discard(TAP_HINT, 'tap')
      }
      if (t.outcome !== 'send' || disposed) return
      hooks.onAudio(new Blob(chunks, { type: r.mimeType || mime || 'audio/webm' }))
    }
    t.rec = r
    t.stream = s
    r.start()
    startMeter(t)
    if (hooks.maxRecordMs !== null) {
      // The cap covers the whole clip, tail included: no tail is added to it.
      t.maxTimer = deps.setTimeout(() => { t.maxTimer = null; if (take === t) send(t) }, hooks.maxRecordMs)
    }
    t.startTimer = deps.setTimeout(() => { t.startTimer = null; announce(t) }, START_SIGNAL_MS)
  }

  const fail = (t: Take, err: unknown) => {
    if (disposed || (take !== null && take !== t)) return
    if (take === t) endTake(t, 'discard')
    if (take) return // a press() made while it ended: that one says how it goes
    const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : String(err)
    hooks.onPhase('error', `Microphone blocked (${name}). Allow the mic for this site, then try again.`)
  }

  return {
    /** The button is down (the tail does not count: the finger has lifted). */
    get holding() { return take !== null && take.phase !== 'tail' },
    /** Audio is being captured — held, or in the tail. */
    get recording() { return take?.rec?.state === 'recording' },
    /** Let go, still recording the last word. */
    get tailing() { return take?.phase === 'tail' },
    get micOpen() { return !!stream?.active },

    /** Start holding. The caller has already checked the page is free to record. */
    press(): void {
      if (disposed || hiding) return
      const act = pressAction(take?.phase ?? null)
      if (act === 'ignore') return
      clearRelease()
      if (act === 'resume') {
        const t = take!
        clearTimer(t.tailTimer)
        t.tailTimer = null
        // Through 'starting' only if the mic never went live; normally straight back to "Listening".
        t.phase = 'starting'
        hooks.onPhase('starting', '')
        announce(t)
        return
      }
      const t: Take = {
        phase: 'starting', pressedAt: deps.now(), rec: null, stream: null, outcome: null,
        tailTimer: null, maxTimer: null, startTimer: null, unmeter: null,
      }
      take = t
      hooks.onPhase('starting', '')
      if (stream && streamUsable(stream.active, stream.getTracks())) {
        // The mic is already open: record from this very moment.
        try { begin(t, stream) } catch (err) { fail(t, err) }
        return
      }
      if (stream) releaseMic() // ended or muted underneath us: ask for a fresh one
      openMic().then(s => {
        if (take !== t) { scheduleRelease(); return } // let go (or hidden) while the prompt was up
        if (!s) { discard(undefined, 'cancelled'); return }
        begin(t, s)
      }).catch((err: unknown) => fail(t, err))
    },

    /** Let go: send what was said (or discard a tap). */
    release(): void {
      const t = take
      if (!t || t.phase === 'tail') return
      // A resumed take keeps its first press time, so it always counts as held.
      const what = releaseOutcome({ pressedAt: t.pressedAt, releasedAt: deps.now(), capturing: t.rec !== null })
      if (what === 'tap') { discard(TAP_HINT, 'tap'); return }
      if (what === 'not-ready') { discard(NOT_READY_HINT, 'not-ready'); return }
      t.phase = 'tail'
      clearTimer(t.startTimer)
      t.startTimer = null
      hooks.onPhase('transcribing', '')
      t.tailTimer = deps.setTimeout(() => { t.tailTimer = null; if (take === t) send(t) }, TAIL_MS)
    },
    /** Throw this recording away — held or in the tail, at once. */
    cancel(): void { discard('', 'cancelled') },
    /** The page was hidden or is closing. */
    hide(): void {
      const t = take
      hiding = true
      try { if (t?.phase === 'tail') send(t); else discard(HIDDEN_HINT, 'hidden') } finally { hiding = false }
      releaseMic()
    },
    /** Somebody began to want the level in the middle of a take. */
    startMeter(): void { if (take) startMeter(take) },

    /** The page went quiet: hand the mic back after a while. */
    scheduleRelease,
    releaseMic,

    dispose(): void {
      disposed = true
      const t = take
      if (t) endTake(t, 'discard')
      releaseMic()
    },
  }
}

export type Recorder = ReturnType<typeof createRecorder>
