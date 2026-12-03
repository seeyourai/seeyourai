// What the orb shows, from the turn events (exact: `speaking` is the first sound) and,
// where there is none under way, from the state. Pure.

import type { SdkState } from '../browser/sdk.ts'
import type { TurnStep } from '../browser/turn-news.ts'

export type OrbLook = 'idle' | 'opening' | 'listening' | 'hearing' | 'understanding' | 'thinking' | 'speaking' | 'error'

const BY_STEP: Partial<Record<TurnStep, OrbLook>> = {
  ready: 'listening', listening: 'listening', hearing: 'hearing', understanding: 'understanding', thinking: 'thinking', speaking: 'speaking',
}

/** `step`: the last turn event, null = none seen yet. */
export function orbLook(s: Pick<SdkState, 'phase' | 'live'>, step: TurnStep | null): OrbLook {
  const by = step && BY_STEP[step]
  if (by) return by
  if (s.live.on) {
    switch (s.live.phase) {
      case 'opening': return 'opening'
      case 'listening': case 'hearing': case 'speaking': return s.live.phase
    }
  }
  switch (s.phase) {
    case 'starting': return 'opening'
    case 'recording': return 'listening'
    case 'transcribing': case 'sending': return 'understanding'
    case 'waiting': return 'thinking'
    case 'speaking': case 'error': return s.phase
    default: return 'idle'
  }
}
