// The orb: one shape for a whole turn. It shows, and takes no taps: put it inside a
// button (HoldButton does). It needs the SDK and its state, and ui.css, nothing else.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PageSDK, SdkBot, SdkState } from '../browser/sdk.ts'
import type { TurnStep } from '../browser/turn-news.ts'
import { elapsed } from '../browser/conversation.ts'
import { MicIcon, Ring } from './icons.tsx'
import { orbLook, type OrbLook } from './orb-look.ts'
import { createOrbPainter, type OrbPainter } from './orb-paint.ts'
import { ORB_WORDS, SECONDS_AFTER_MS, type OrbWords } from './words.ts'

type P = { sdk: PageSDK<SdkBot>; state: SdkState }

/** What the orb shows now (drawn again a few times per turn, not per sound). */
export function useOrbLook(sdk: PageSDK<SdkBot>, state: SdkState): OrbLook {
  const [step, setStep] = useState<TurnStep | null>(null)
  useEffect(() => {
    setStep(null)
    return sdk.on('turn', n => setStep(n.step))
  }, [sdk])
  return orbLook(state, step)
}

export function Orb({ sdk, state, className = '' }: P & { className?: string }) {
  const look = useOrbLook(sdk, state)
  const root = useRef<HTMLSpanElement | null>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const disc = useRef<HTMLSpanElement | null>(null)
  const halo = useRef<HTMLSpanElement | null>(null)
  const painter = useRef<OrbPainter | null>(null)
  useLayoutEffect(() => {
    const p = painter.current = createOrbPainter({ root: root.current!, canvas: canvas.current!, disc: disc.current!, halo: halo.current! })
    const offs = [
      sdk.on('level', l => p.level(l)),
      sdk.on('turn', n => { if (n.step === 'speaking' && n.envelope) p.speak(n.envelope) }),
    ]
    return () => { for (const off of offs) off(); p.dispose(); painter.current = null }
  }, [sdk])
  useLayoutEffect(() => { painter.current?.look(look) }, [look, sdk])
  return (
    <span ref={root} className={`psdk-orb ${look} ${className}`} aria-hidden="true">
      <span ref={halo} className="psdk-orb-halo" />
      <canvas ref={canvas} className="psdk-orb-canvas" />
      <span className="psdk-orb-mic" />
      <Ring className="psdk-orb-ring" />
      <span ref={disc} className="psdk-orb-disc">
        <span className="psdk-orb-face" />
        <span className="psdk-orb-icon"><MicIcon /></span>
      </span>
    </span>
  )
}

/** One short line for what the orb shows: always one line high. */
export function OrbWord({ sdk, state, now, words = ORB_WORDS, className = '' }: P & {
  /** For the seconds (useWaitClock). */
  now: number
  words?: OrbWords
  className?: string
}) {
  const look = useOrbLook(sdk, state)
  const waited = look === 'thinking' && state.waitStart !== null ? now - state.waitStart : 0
  return (
    <div className={`psdk-word ${look} ${className}`}>
      {/* (New for every word, so that it fades in.) */}
      <span key={words[look]} className="psdk-word-text" role="status">{words[look]}</span>
      {waited >= SECONDS_AFTER_MS && <span className="psdk-word-secs" aria-hidden="true">{elapsed(waited)}</span>}
    </div>
  )
}
