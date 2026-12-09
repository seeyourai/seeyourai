// The hold-to-talk button, big (the orb) or small. `onPointerDown` is useHoldToTalk's;
// the release is listened for on the window. While live talk is on the big one is the
// same button, and a tap stops live.

import type { PointerEvent as RPointerEvent, ReactNode } from 'react'
import type { PageSDK, SdkBot, SdkState, TalkPhase } from '../browser/sdk.ts'
import { MicIcon, Ring, SpeakerIcon } from './icons.tsx'
import { Orb } from './Orb.tsx'
import { FACE, LIVE_WORDS, type Face } from './words.ts'

const BUSY = <Ring />
/** What the small button shows. */
export const MINI_ICON: Record<TalkPhase, ReactNode> = {
  idle: <MicIcon />, starting: <MicIcon />, recording: <MicIcon />, transcribing: BUSY, sending: BUSY, waiting: BUSY, speaking: <SpeakerIcon />, error: <MicIcon />,
}

export interface HoldButtonProps {
  sdk: PageSDK<SdkBot>
  state: SdkState
  onPointerDown: (e: RPointerEvent<HTMLElement>) => void
  disabled?: boolean
  /** Small: one picture, for a composer row. */
  small?: boolean
  faces?: Face
  /** The pictures of the small one. */
  icons?: Record<TalkPhase, ReactNode>
  /** What the big one is called while live talk is on. */
  stop?: string
  /** Why it is disabled, for its tooltip. */
  why?: string | null
  /** Custom tooltip when enabled (falls back to faces.idle.label). */
  title?: string
  /** In the big one, in place of the orb. */
  children?: ReactNode
}

export function HoldButton({ sdk, state, onPointerDown, disabled, small, faces = FACE, icons = MINI_ICON, stop = LIVE_WORDS.stop, why, title, children }: HoldButtonProps) {
  const { phase, live } = state
  const face = faces[phase]
  const common = {
    type: 'button' as const,
    disabled,
    onPointerDown,
    onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
    'aria-label': why ?? face.label,
    'aria-pressed': phase === 'recording',
  }
  if (small) {
    return (
      <button {...common} className={`psdk-mini ${phase}`} title={why ?? title ?? faces.idle.label}>
        {icons[phase]}
      </button>
    )
  }
  const inside = children ?? <Orb sdk={sdk} state={state} />
  if (live.on) {
    return (
      <button type="button" className={`psdk-hold live ${phase}`} aria-label={stop} title={stop} onClick={() => void sdk.live.stop().catch(() => { /* */ })}>
        {inside}
      </button>
    )
  }
  return <button {...common} className={`psdk-hold ${phase}`}>{inside}</button>
}
