// SPEECH OUT: the queue every page speaks through. Both voices (the host's, over
// /api/voice/speak, and the browser's speechSynthesis) are injected.
//
//   say()   queues an item; resolves when it has been spoken (or dropped)
//   hush()  drops the queue and stops at once (a new question, Mute)
//   prime() banks the user activation during a press: Android Chrome will not speak without
//           one, and the answer arrives long after
//
// With engine 'piper' the host voice comes first, sentence by sentence; whatever it cannot say
// the browser voice says. Only speakable(text) is read out.

import { speakable } from '../../../../src/lib/voice/speech-text.ts'
import { heardSoFar, type HeardSoFar } from './interruption.ts'
import { playPieces, type RenderedPiece } from './pieces.ts'
import type { Engine, VoicePrefs } from './prefs.ts'
import { splitSpeech } from './sentences.ts'

/** How loud a clip is: one value (0..1) per `windowMs`. */
export interface SpeechEnvelope { windowMs: number; envelope: readonly number[] }

export interface SpeechOutputs {
  /** Bank a user activation (a silent utterance + a silent clip on the shared <audio>). */
  prime(): void
  /** Stop whatever is sounding now. */
  stop(): void
  /**
   * Render one piece in the host's voice (`engine`: in this engine, see pieces.ts).
   * `envelope`: if the host has it, or the promise of one (dom-envelope.ts). Nothing waits for it.
   */
  render(text: string, prefs: VoicePrefs, o: { engine: string | null; signal: AbortSignal }): Promise<RenderedPiece<Blob> & { envelope?: SpeechEnvelope | Promise<SpeechEnvelope | null> }>
  /**
   * Play a rendered piece; settles when it has ended or stop() was called. `onPlaying`, if the
   * player can tell: the sound has started (call-speed.ts). Optional both ways.
   */
  play(clip: Blob, onPlaying?: () => void): Promise<void>
  /**
   * Optional: how far into `clip` the listener is, in seconds, read from the player itself
   * (audio.currentTime). Negative while `clip` is not the one sounding. A mouth or a meter that
   * follows this stays in step with the voice however late playback starts.
   */
  clockFor?(clip: Blob): () => number
  /**
   * Optional: total duration of `clip` in seconds, read from the player itself (audio.duration).
   * Negative or non-finite while unknown.
   */
  durationFor?(clip: Blob): () => number
  /** Say it with the browser's voice. */
  browser(text: string, pitch: number, rate: number, live: () => boolean): Promise<void>
  /** There is a browser voice to fall back to. Absent = yes. */
  hasBrowser?(): boolean
}

export interface SpeakerClock { now?(): number; setTimeout?(fn: () => void, ms: number): unknown; clearTimeout?(t: unknown): void }

/**
 * When the first sound of one say() got here and when it began (call-speed.ts), once each.
 * `ready`: its first piece is rendered (the browser voice: when it is asked). `playing`: the player
 * says it is sounding; a player that cannot tell, and the browser voice, say so as it is started.
 */
export interface SpeechMarks { ready?(): void; playing?(): void }

interface ActivePlay {
  pieces: string[]
  finishedCount: number
  currentClip: Blob | null
  currentEnvelope: SpeechEnvelope | null
  playStartedAt: number | null
  playerClock: (() => number) | null
  playerDuration: (() => number) | null
  allDone: boolean
}

export function createSpeaker(out: SpeechOutputs, clock: SpeakerClock = {}) {
  const now = clock.now ?? Date.now
  let chain: Promise<void> = Promise.resolve()
  /** Aborted by hush(): everything said before it is over. */
  let ctl = new AbortController()
  let active = 0
  let currentPlay: ActivePlay | null = null
  const listeners = new Set<(speaking: boolean) => void>()
  const set = (n: number) => {
    const was = active > 0
    active = n
    if (was !== active > 0) for (const fn of [...listeners]) { try { fn(active > 0) } catch { /* */ } }
  }

  let primed = false

  return {
    get speaking() { return active > 0 },
    /** Called with true when speech starts and false when the queue empties. */
    onChange(fn: (speaking: boolean) => void): () => void {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    prime(): void {
      primed = true
      try { out.prime() } catch { /* speech is a bonus */ }
    },
    hush(): HeardSoFar | null {
      if (active === 0 && !primed) return null
      primed = false
      let snapshot: HeardSoFar | null = null
      if (active > 0 && currentPlay && !currentPlay.allDone && currentPlay.finishedCount < currentPlay.pieces.length) {
        const p = currentPlay
        let playedMs = 0
        if (p.playerClock) {
          const sec = p.playerClock()
          if (sec >= 0) playedMs = sec * 1000
        } else if (p.playStartedAt !== null) {
          playedMs = Math.max(0, now() - p.playStartedAt)
        }
        let durationMs = 0
        if (p.playerDuration) {
          const sec = p.playerDuration()
          if (Number.isFinite(sec) && sec > 0) durationMs = sec * 1000
        } else if (p.currentEnvelope) {
          durationMs = p.currentEnvelope.envelope.length * p.currentEnvelope.windowMs
        }
        snapshot = heardSoFar(p.pieces, p.finishedCount, playedMs, durationMs)
      }
      currentPlay = null
      const old = ctl
      ctl = new AbortController()
      old.abort()
      try { out.stop() } catch { /* */ }
      chain = Promise.resolve()
      set(0)
      return snapshot
    },
    /** `onStart`: the first sound is about to be heard (once; not when it is dropped before that).
     *  `onPiece`: how loud a piece is from this moment on. */
    say(raw: string, engine: Engine, prefs: VoicePrefs, onStart?: () => void, onPiece?: (e: SpeechEnvelope, clock?: () => number) => void, marks?: SpeechMarks): Promise<void> {
      const text = speakable(raw)
      if (!text) return Promise.resolve()
      const signal = ctl.signal
      const live = () => !signal.aborted
      let started = false
      const start = () => { if (!started && live()) { started = true; try { marks?.ready?.() } catch { /* */ } try { onStart?.() } catch { /* */ } } }
      let sounding = false
      const playing = () => { if (!sounding && live()) { sounding = true; try { marks?.playing?.() } catch { /* */ } } }
      set(active + 1)
      chain = chain.then(async () => {
        if (!live()) return
        const pieces = engine === 'piper' ? splitSpeech(text) : [text]
        const activePlay: ActivePlay = {
          pieces,
          finishedCount: 0,
          currentClip: null,
          currentEnvelope: null,
          playStartedAt: null,
          playerClock: null,
          playerDuration: null,
          allDone: false,
        }
        currentPlay = activePlay
        try {
          let rest = text
          if (engine === 'piper') {
            const left = await playPieces(pieces, {
              render: async (t, o) => {
                const r = await out.render(t, prefs, o)
                void Promise.resolve(r.envelope).catch(() => { /* a piece that is never played */ })
                return { clip: r, engine: r.engine, fellBack: r.fellBack }
              },
              play: r => {
                const t0 = now()
                let over = false
                activePlay.currentClip = r.clip
                activePlay.currentEnvelope = null
                activePlay.playStartedAt = null
                // What is left of the envelope from now (one that comes late skips what has been heard).
                // "Now" is the player's own position when it can tell (out.clockFor), else time since
                // play(); the clock that goes with it counts from the start of what is left.
                const playerClock = out.clockFor?.(r.clip)
                const playerDuration = out.durationFor?.(r.clip)
                activePlay.playerClock = playerClock ?? null
                activePlay.playerDuration = playerDuration ?? null
                const tell = (e: SpeechEnvelope | null) => {
                  if (currentPlay === activePlay && activePlay.currentClip === r.clip) activePlay.currentEnvelope = e
                  if (!e || over || !live()) return
                  const heardMs = playerClock ? Math.max(0, playerClock() * 1000) : Math.max(0, now() - t0)
                  const skip = Math.floor(heardMs / e.windowMs)
                  const rest = e.envelope.slice(skip)
                  if (!rest.length) return
                  const from = (skip * e.windowMs) / 1000
                  const clock = playerClock && (() => { const c = playerClock(); return c < 0 ? -1 : c - from })
                  try { onPiece?.({ windowMs: e.windowMs, envelope: rest }, clock || undefined) } catch { /* */ }
                }
                if (r.envelope instanceof Promise) void r.envelope.then(tell).catch(() => { /* it stays unknown */ })
                else if (r.envelope) tell(r.envelope)
                const onClipPlaying = () => {
                  if (currentPlay === activePlay && activePlay.currentClip === r.clip && activePlay.playStartedAt === null) {
                    activePlay.playStartedAt = now()
                  }
                  playing()
                }
                // (A player that cannot tell when it sounds: it is taken to sound as it is started.)
                const played = out.play(r.clip, onClipPlaying)
                if (out.play.length < 2) onClipPlaying()
                return played.then(() => {
                  if (live() && currentPlay === activePlay) {
                    activePlay.finishedCount++
                    activePlay.currentClip = null
                    activePlay.currentEnvelope = null
                    activePlay.playStartedAt = null
                    activePlay.playerClock = null
                    activePlay.playerDuration = null
                  }
                }).finally(() => { over = true })
              },
              onStart: start,
              maxGapMs: out.hasBrowser?.() === false ? Infinity : undefined,
              setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
            }, signal).catch(() => pieces)
            if (left.length < pieces.length) rest = left.join(' ')
          }
          if (!rest) return
          start()
          onClipPlayingBrowser()
          if (live()) await out.browser(rest, prefs.pitch, prefs.rate, live).catch(() => { /* */ })
          function onClipPlayingBrowser() {
            if (currentPlay === activePlay && activePlay.playStartedAt === null) activePlay.playStartedAt = now()
            playing()
          }
        } finally {
          activePlay.allDone = true
          if (currentPlay === activePlay) currentPlay = null
        }
      }).finally(() => { if (live()) set(Math.max(0, active - 1)) })
      return chain
    },
  }
}

export type Speaker = ReturnType<typeof createSpeaker>
