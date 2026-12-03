// The stage: the orb, the word under it, Live, the status line. Each part can be
// replaced: hand in your own, or leave the stage out and put the pieces together.
// Every part keeps its height, whatever it says.

import type { PointerEvent as RPointerEvent, ReactNode } from 'react'
import type { PageSDK, SdkBot, SdkState } from '../browser/sdk.ts'
import { HoldButton } from './HoldButton.tsx'
import { LiveButton, LiveNews } from './Live.tsx'
import { OrbWord } from './Orb.tsx'
import { FACE, HINTS, hintFor, LIVE_WORDS, ORB_WORDS, type Face, type Hints, type LiveWords, type OrbWords } from './words.ts'

export function TalkStage({ sdk, state, now, onPointerDown, disabled, faces = FACE, words = ORB_WORDS, hints = HINTS, liveWords = LIVE_WORDS, hint = '', button, word, live, status }: {
  sdk: PageSDK<SdkBot>
  state: SdkState
  /** For "Thinking… 12s" (useWaitClock). */
  now: number
  onPointerDown: (e: RPointerEvent<HTMLElement>) => void
  disabled?: boolean
  /** What the button is called, for a screen reader. */
  faces?: Face
  /** The line under the orb. */
  words?: OrbWords
  hints?: Hints
  liveWords?: LiveWords
  /** In the status line when there is nothing else to say. */
  hint?: string
  button?: ReactNode
  word?: ReactNode
  live?: ReactNode
  status?: ReactNode
}) {
  const on = state.live.on
  const news = on ? !!state.live.note : !!state.live.end
  const text = state.status
  return (
    <div className="psdk-stage">
      {button ?? <HoldButton sdk={sdk} state={state} onPointerDown={onPointerDown} disabled={disabled} faces={faces} stop={liveWords.stop} />}
      {word ?? <OrbWord sdk={sdk} state={state} now={now} words={words} />}
      {/* (While it is on the orb stops it; its place says so.) */}
      {live ?? (sdk.can('live') && (on ? <div className="psdk-live-place">{hintFor(state, hints)}</div>
        : <LiveButton sdk={sdk} state={state} disabled={disabled} words={liveWords} />))}
      {status ?? (
        <div className="psdk-status" aria-live="polite">
          {text || (news ? <LiveNews state={state} words={liveWords} /> : (on ? '' : hintFor(state, hints) || (state.phase === 'idle' ? hint : '')))}
        </div>
      )}
    </div>
  )
}
