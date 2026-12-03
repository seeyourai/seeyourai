// The real microphone for recorder.ts and live.ts. Imports nothing of the
// dashboard's, so another page can use the recorder without the rest of the SDK.

import { LEVEL_EVERY_MS, rmsDb, type MeterFrame } from './level.ts'
import type { ClapCue } from './live.ts'
import { pickMime, type RecorderDeps, type RecorderLike, type StreamLike } from './recorder.ts'

export function domRecorder(): RecorderDeps & Required<Pick<RecorderDeps, 'meter'>> & { onHidden(fn: () => void): () => void; hidden(): boolean; cue(c: ClapCue): number } {
  return {
    getStream: () => navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    }) as Promise<StreamLike>,
    makeRecorder: (s, mime) => (mime
      ? new MediaRecorder(s as MediaStream, { mimeType: mime })
      : new MediaRecorder(s as MediaStream)) as unknown as RecorderLike,
    mime: () => (typeof MediaRecorder === 'undefined' ? '' : pickMime(m => MediaRecorder.isTypeSupported?.(m) ?? false)),
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: t => clearTimeout(t as ReturnType<typeof setTimeout>),
    vibrate: () => { navigator.vibrate?.(18) },
    meter: domMeter,
    meterOff: domMeterOff,
    onHidden: domHidden,
    hidden: () => document.hidden,
    cue: domCue,
  }
}

/** A context that was put to sleep is asked again this often, not only when its state changes. */
const RESUME_EVERY_MS = 1000
/**
 * The analyser holds this many samples (~340 ms at 48 kHz) so a reading the timer delivers late
 * still has everything since the last one: Chrome was measured firing this 33 ms timer up to
 * ~145 ms apart while an answer played, which a 4096 buffer (85 ms) cannot cover.
 */
const HOLD_SAMPLES = 16384
/** The level is the RMS of this many samples (what an analyser of 2048 always gave). */
const LEVEL_SAMPLES = 2048

// One AudioContext for the page: nothing is kept, and the only thing played is a clap cue. It
// sleeps when nobody is metering and is closed when the mic is handed back.
let meterCtx: AudioContext | null = null
let meters = 0

const newContext = (): AudioContext => {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  return new Ctx()
}
const closeContext = () => {
  const ctx = meterCtx
  meterCtx = null
  if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => { /* */ })
}

/** Free the AudioContext, unless a meter is still using it. */
export function domMeterOff(): void { if (meters === 0) closeContext() }

/** Loudness of a live stream, every LEVEL_EVERY_MS until the returned function is called. */
export function domMeter(stream: StreamLike, onDb: (db: number, frame?: MeterFrame) => void): () => void {
  if (!meterCtx || meterCtx.state === 'closed') meterCtx = newContext()
  let src: MediaStreamAudioSourceNode
  try { src = meterCtx.createMediaStreamSource(stream as MediaStream) } catch (err) {
    // A context from before the headset changed may not fit this stream: a new one does.
    if (meters > 0) throw err
    closeContext()
    meterCtx = newContext()
    try { src = meterCtx.createMediaStreamSource(stream as MediaStream) } catch (err2) { closeContext(); throw err2 }
  }
  const ctx = meterCtx
  const an = ctx.createAnalyser()
  if (typeof an.getFloatTimeDomainData !== 'function') { domMeterOff(); throw new Error('no level data in this browser') }
  // The level is the newest LEVEL_SAMPLES; the rest is history, so the samples new since the
  // last reading (clap.ts) are all there even when a timer runs late.
  an.fftSize = HOLD_SAMPLES
  src.connect(an) // deliberately not connected to the speakers
  const buf = new Float32Array(an.fftSize)
  const level = buf.subarray(buf.length - LEVEL_SAMPLES)
  let readAt: number | null = null
  let on = true
  meters++
  // 'interrupted' is Safari's (a phone call, another app's sound). Refused = no gesture
  // yet or still interrupted: asked again below, and live talk gives up by itself.
  const resume = () => { if (on && ctx.state !== 'closed') void ctx.resume().catch(() => { /* */ }) }
  const changed = () => { if (ctx.state !== 'running') resume() }
  ctx.addEventListener('statechange', changed)
  resume() // even when it runs: it may be on its way to sleep
  let asleep = 0
  const timer = setInterval(() => {
    // A suspended context repeats its last samples: that is not a reading.
    if (ctx.state !== 'running') {
      asleep += LEVEL_EVERY_MS
      if (asleep >= RESUME_EVERY_MS) { asleep = 0; resume() }
      return
    }
    asleep = 0
    an.getFloatTimeDomainData(buf)
    // What is new since the last reading, by the audio clock (a frame or two either way is harmless).
    const at = typeof ctx.currentTime === 'number' ? ctx.currentTime : null
    const sr = ctx.sampleRate
    const timed = at !== null && readAt !== null && sr > 0
    const since = at !== null && readAt !== null && sr > 0 ? Math.max(0, Math.round((at - readAt) * sr)) : 0
    const fresh = Math.min(buf.length, since)
    readAt = at
    // (Loudness is of the newest LEVEL_SAMPLES only, as it always was: not of the whole buffer.)
    // A reading between two render quanta has no new samples: an empty frame, not none (none is a gap).
    onDb(rmsDb(level), timed ? { samples: buf.subarray(buf.length - fresh), sampleRate: sr, missed: since - fresh } : undefined)
  }, LEVEL_EVERY_MS)
  return () => {
    if (!on) return
    on = false
    meters--
    clearInterval(timer)
    ctx.removeEventListener('statechange', changed)
    src.disconnect()
    an.disconnect()
    if (meters === 0 && ctx.state !== 'closed') void ctx.suspend().catch(() => { /* */ })
  }
}

/**
 * Live talk's clap cues, from oscillators on the meter's context (no files): `pause` two notes
 * down, `resume` two notes up, `discard` a short tick, then the two down. Quiet (peak ~-20 dBFS).
 * Returns how long it lasts (ms); 0 when there is nothing to play it on (live talk is not on).
 */
export function domCue(cue: ClapCue): number {
  const ctx = meterCtx
  if (!ctx || ctx.state !== 'running') return 0
  const HI = 880, LO = 587.33 // A5, D5
  const notes: [freq: number, at: number, len: number, type: OscillatorType, gain: number][] =
    cue === 'resume' ? [[LO, 0, 0.09, 'sine', 0.1], [HI, 0.11, 0.11, 'sine', 0.1]]
      : [[HI, 0, 0.09, 'sine', 0.1], [LO, 0.11, 0.11, 'sine', 0.1]]
  if (cue === 'discard') {
    for (const n of notes) n[1] += 0.07
    notes.unshift([1600, 0, 0.025, 'square', 0.05])
  }
  try {
    const t0 = ctx.currentTime + 0.01
    let end = 0
    for (const [freq, at, len, type, peak] of notes) {
      const osc = ctx.createOscillator(), g = ctx.createGain()
      osc.type = type
      osc.frequency.value = freq
      g.gain.setValueAtTime(0, t0 + at)
      g.gain.linearRampToValueAtTime(peak, t0 + at + 0.008)
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + at + len)
      osc.connect(g).connect(ctx.destination)
      osc.start(t0 + at)
      osc.stop(t0 + at + len + 0.02)
      osc.onended = () => { osc.disconnect(); g.disconnect() }
      end = Math.max(end, at + len + 0.02)
    }
    return Math.round((end + 0.01) * 1000)
  } catch { return 0 }
}

/** The page was hidden or is going away (a phone may never fire anything after that). */
export function domHidden(fn: () => void): () => void {
  const vis = () => { if (document.hidden) fn() }
  document.addEventListener('visibilitychange', vis)
  window.addEventListener('pagehide', fn)
  return () => { document.removeEventListener('visibilitychange', vis); window.removeEventListener('pagehide', fn) }
}

export const micSupported = (): boolean => typeof window !== 'undefined' && window.isSecureContext
  && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'
