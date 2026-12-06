// Live talk: the switch, and the sign that is there for as long as the mic is on.

import { useEffect, useRef, useState } from 'react'
import type { PageSDK, SdkBot, SdkState } from '../browser/sdk.ts'
import { callClock, callClockWords, type CallTickerDeps } from '../browser/call-clock.ts'
import { useCallElapsed } from './hooks.ts'
import { justOff, watchOff } from './just-off.ts'
import { MicIcon, MicOffIcon, Ring, SpeakerIcon, StopIcon, WavesIcon } from './icons.tsx'
import { MicLevel } from './MicLevel.tsx'
import { useOrbLook } from './Orb.tsx'
import { LIVE_WORDS, liveNote, MUTE_WORDS, ORB_WORDS, SPEAKER_WORDS, type LiveWords, type MuteWords, type OrbWords, type SpeakerWords } from './words.ts'

interface P { sdk: PageSDK<SdkBot>; state: SdkState; words?: LiveWords }

/** Tap to start, tap to stop. `small`: one picture, for a composer row. */
export function LiveButton({ sdk, state, disabled, small, words = LIVE_WORDS, stop = words.stop }: P & {
  disabled?: boolean
  small?: boolean
  /** What it says while it is on. */
  stop?: string
}) {
  const { on } = state.live
  const missing = on ? null : sdk.live.missing()
  const label = on ? words.stop : missing ? words.missing[missing] : words.start
  useEffect(() => watchOff(sdk), [sdk])
  const tap = () => { if (on || !justOff(sdk)) void (on ? sdk.live.stop() : sdk.live.start()).catch(() => { /* refused: a recording is on its way */ }) }
  return (
    // (Talk or Live, not both: while a recording is on its way this waits.)
    <button type="button" className={`psdk-live${small ? ' small' : ''}${on ? ' on' : ''}`} aria-pressed={on} aria-label={label} title={label}
      disabled={!on && (disabled || !!missing || ['starting', 'recording', 'transcribing', 'sending'].includes(state.phase))} onClick={tap}>
      {on ? <StopIcon /> : <WavesIcon />}{!small && <span>{on ? stop : words.start}</span>}
    </button>
  )
}

/** The mic-on sign, what it is doing, a stop button: one line. Nothing while it is off. */
export function LiveSign({ sdk, state, words = LIVE_WORDS, orbWords = ORB_WORDS, className = '', stop = true }: P & {
  orbWords?: OrbWords
  className?: string
  /** False: the page has a stop button right beside it. */
  stop?: boolean
}) {
  const look = useOrbLook(sdk, state)
  const { live } = state
  if (!live.on) return null
  // (The mic is listened to while somebody may talk: only then is there a level.)
  const open = live.phase === 'listening' || live.phase === 'hearing'
  // Muted: nothing it hears counts, so no level and no "listening" (live.mute).
  const muted = live.micMuted === true
  return (
    <div className={`psdk-sign ${live.phase}${muted ? ' muted' : ''}`.trim() + (className && ` ${className}`)}>
      <span className="psdk-sign-dot" aria-hidden="true" />
      <span className="psdk-sign-on">{muted ? (words.micMuted ?? LIVE_WORDS.micMuted) : words.micOn}</span>
      <span className="psdk-sign-doing">
        {muted ? (look === 'understanding' || look === 'thinking' ? <Ring /> : null)
          : open ? <MicLevel sdk={sdk} words={null} /> : look === 'understanding' || look === 'thinking' ? <Ring /> : null}
        <span className="psdk-sign-word">{muted && open ? '' : orbWords[look]}</span>
      </span>
      {stop && <LiveButton sdk={sdk} state={state} words={words} stop={words.stopShort} />}
    </div>
  )
}

/**
 * How long the call has been going: `4:12`, `1:02:09` from an hour on, moving every second, from the
 * moment Live went on (`live.startedAt`). Nothing while Live is off. Muting does not stop it.
 *
 * Reading: the text changes every second, so it is NOT a live region (a screen reader would talk all
 * the time). It is a `role="timer"` (implicitly polite-off) whose `aria-label` says it in words
 * ("Call time 4 minutes 12 seconds"), read when someone goes to it. Digits are tabular so it does not jitter.
 */
export function CallTimer({ state, words = LIVE_WORDS, className = '', clock }: {
  state: SdkState
  words?: LiveWords
  className?: string
  /** Tests: the clock to read and tick by. */
  clock?: CallTickerDeps
}) {
  const startedAt = state.live.on ? state.live.startedAt ?? null : null
  const ms = useCallElapsed(startedAt, clock)
  if (ms === null) return null
  return <span className={`psdk-call-time${className && ` ${className}`}`} role="timer" aria-label={`${words.callTime ?? LIVE_WORDS.callTime} ${callClockWords(ms)}`}>{callClock(ms)}</span>
}

/** What came of the last thing said, or why live went off, in a sentence; nothing otherwise. */
export function LiveNews({ state, words = LIVE_WORDS }: { state: SdkState; words?: LiveWords }) {
  const text = liveNote(state.live, state.bot ?? '', words)
  return text ? <div className={`psdk-news${state.live.end === 'stopped' ? '' : ' warn'}`} role="status">{text}</div> : null
}

/**
 * Mute the microphone while Live is on (live.mute): Live stays on and the bot may go on speaking,
 * but nothing the mic hears counts. A real button: its name says what a tap does, `aria-pressed`
 * says it is muted, and a change is announced. Nothing while Live is off (a mute ends with it).
 * `small`: one picture, for a composer row.
 */
export function MuteButton({ sdk, state, small, words = MUTE_WORDS, className = '', disabled }: {
  sdk: PageSDK<SdkBot>
  state: SdkState
  words?: MuteWords
  small?: boolean
  className?: string
  disabled?: boolean
}) {
  const { on, micMuted } = state.live
  // (Told to a screen reader when it changes, not when the button first appears.)
  const [said, setSaid] = useState('')
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    setSaid(micMuted ? words.saidMuted : words.saidOn)
  }, [micMuted, words.saidMuted, words.saidOn])
  if (!on) return null
  const label = micMuted ? words.unmute : words.mute
  return (
    <>
      <button type="button" className={`psdk-mute${small ? ' small' : ''}${micMuted ? ' on' : ''}${className && ` ${className}`}`} aria-pressed={micMuted} aria-label={label} title={label}
        disabled={disabled} onClick={() => void sdk.live.mute().catch(() => { /* off by now */ })}>
        {micMuted ? <MicOffIcon /> : <MicIcon />}{!small && <span>{micMuted ? words.unmuteShort : words.muteShort}</span>}
      </button>
      <span className="psdk-sr" role="status">{said}</span>
    </>
  )
}

/** Where a call's sound goes, as the native app around the page reports it (see the app's bridge). */
export interface SpeakerState {
  /** The sound is on the loudspeaker (or a tap asked for it and the app has not answered yet). */
  on: boolean
  /** The app can switch it now. */
  available: boolean
  /** `on` is a tapped wish the app has not confirmed yet. */
  pending?: boolean
}

/**
 * The loudspeaker on or off, beside Mute, for Live talk that is a call in a native app that can
 * route its sound. `speaker` comes from the app: null (a plain browser, which owns its own audio
 * output, or an app that cannot switch) shows nothing, and so does Live being off. `aria-pressed`
 * says the speaker is on; its name stays "Speaker". `onToggle(on)` asks for the new state; the
 * button follows `speaker` as the app reports it.
 */
export function SpeakerButton({ state, speaker, onToggle, small, words = SPEAKER_WORDS, className = '', disabled }: {
  state: SdkState
  speaker: SpeakerState | null
  onToggle(on: boolean): void
  words?: SpeakerWords
  small?: boolean
  className?: string
  disabled?: boolean
}) {
  const shown = !!speaker && speaker.available && state.live.on
  const isOn = shown && speaker.on
  const [said, setSaid] = useState('')
  const first = useRef(true)
  useEffect(() => {
    if (!shown) { first.current = true; return }
    if (first.current) { first.current = false; return }
    setSaid(isOn ? words.saidOn : words.saidOff)
  }, [shown, isOn, words.saidOn, words.saidOff])
  if (!shown) return null
  return (
    <>
      <button type="button" className={`psdk-speaker${small ? ' small' : ''}${isOn ? ' on' : ''}${className && ` ${className}`}`} aria-pressed={isOn}
        aria-label={words.speaker} title={words.speaker} disabled={disabled} onClick={() => onToggle(!isOn)}>
        <SpeakerIcon />{!small && <span>{words.speaker}</span>}
      </button>
      <span className="psdk-sr" role="status">{said}</span>
    </>
  )
}

/** "Muted", where nobody can miss it: for the stage, while the microphone is muted. Nothing otherwise. */
export function MutedBanner({ state, words = MUTE_WORDS, className = '' }: { state: SdkState; words?: MuteWords; className?: string }) {
  if (!state.live.on || !state.live.micMuted) return null
  return (
    <div className={`psdk-muted-banner${className && ` ${className}`}`}>
      <MicOffIcon /><span><b>{words.muted}</b></span>
    </div>
  )
}
