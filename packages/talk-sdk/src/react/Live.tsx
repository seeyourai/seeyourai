// Live talk: the switch, and the sign that is there for as long as the mic is on.

import { useEffect } from 'react'
import type { PageSDK, SdkBot, SdkState } from '../browser/sdk.ts'
import { justOff, watchOff } from './just-off.ts'
import { Ring, StopIcon, WavesIcon } from './icons.tsx'
import { MicLevel } from './MicLevel.tsx'
import { useOrbLook } from './Orb.tsx'
import { LIVE_WORDS, liveNote, ORB_WORDS, type LiveWords, type OrbWords } from './words.ts'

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
  return (
    <div className={`psdk-sign ${live.phase}`.trim() + (className && ` ${className}`)}>
      <span className="psdk-sign-dot" aria-hidden="true" />
      <span className="psdk-sign-on">{words.micOn}</span>
      <span className="psdk-sign-doing">
        {open ? <MicLevel sdk={sdk} words={null} /> : look === 'understanding' || look === 'thinking' ? <Ring /> : null}
        <span className="psdk-sign-word">{orbWords[look]}</span>
      </span>
      {stop && <LiveButton sdk={sdk} state={state} words={words} stop={words.stopShort} />}
    </div>
  )
}

/** What came of the last thing said, or why live went off, in a sentence; nothing otherwise. */
export function LiveNews({ state, words = LIVE_WORDS }: { state: SdkState; words?: LiveWords }) {
  const text = liveNote(state.live, state.bot ?? '', words)
  return text ? <div className={`psdk-news${state.live.end === 'stopped' ? '' : ' warn'}`} role="status">{text}</div> : null
}
