// How a call's avatar follows the talk (Buddy SDK's followTalk). The SDK nods while the person talks
// and plays emotes; neither is wanted when the person asked for reduced motion. The mouth shutting
// when the voice is cut off is the SDK's own (brain.stop()), so nothing here does it.

import type { FollowTalkOptions } from 'buddysdk'

/** Whether the person asked their device for less motion. */
export function prefersReducedMotion(match: ((q: string) => { matches: boolean }) | undefined = typeof matchMedia === 'function' ? matchMedia : undefined): boolean {
  return match?.('(prefers-reduced-motion: reduce)').matches ?? false
}

/** followTalk's options for a call: feelings stay off (the talk page's replies carry none), and no nods under reduced motion. */
export function followOptions(reduced: boolean = prefersReducedMotion()): FollowTalkOptions {
  return { feelingOf: () => null, nods: !reduced }
}
