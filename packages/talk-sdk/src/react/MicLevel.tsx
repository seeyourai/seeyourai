// Bars that move with the voice, and the words for "a voice is heard". The level is
// written straight to the element (`--lvl`, 0..1, about 30 a second), never to React.

import { useEffect, useRef } from 'react'
import type { Level } from '../browser/level.ts'
import type { PageSDK, SdkBot } from '../browser/sdk.ts'
import { LEVEL_WORDS } from './words.ts'

/** A voice that stopped this long ago is not heard any more (longer than any syllable gap). */
export const HEARD_FOR_MS = 700

/** Draw levels on an element: `--lvl`, and the class `heard`. */
export function levelPainter(el: { style: { setProperty(k: string, v: string): void }; classList: { toggle(c: string, on: boolean): unknown } }, now: () => number = Date.now) {
  let heardAt = -Infinity
  return (l: Level | null) => {
    if (l?.heard) heardAt = now()
    else if (!l) heardAt = -Infinity
    el.style.setProperty('--lvl', l ? l.level.toFixed(2) : '0')
    el.classList.toggle('heard', now() - heardAt < HEARD_FOR_MS)
  }
}

export function MicLevel({ sdk, bars = 5, words = LEVEL_WORDS, className = '' }: {
  sdk: PageSDK<SdkBot>
  bars?: number
  /** Null: only the bars. */
  words?: { quiet: string; heard: string } | null
  className?: string
}) {
  const ref = useRef<HTMLSpanElement | null>(null)
  useEffect(() => (ref.current ? sdk.on('level', levelPainter(ref.current)) : undefined), [sdk])
  return (
    <span ref={ref} className={`psdk-level ${className}`}>
      <span className="psdk-bars" aria-hidden="true">{Array.from({ length: bars }, (_, i) => <i key={i} />)}</span>
      {words && <>
        <span className="psdk-level-quiet">{words.quiet}</span>
        <span className="psdk-level-heard">{words.heard}</span>
      </>}
    </span>
  )
}
