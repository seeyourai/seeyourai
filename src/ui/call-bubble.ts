// When the floating call bubble is drawn, and where it leads. Pure, so tests read it without a page.
// The call itself is CallSession.tsx's (one live call, kept across pages); the bubble only reads it.

import { callClock } from '../../packages/talk-sdk/src/browser/call-clock.ts'

/** The bubble shows on every page except the call's own (Talk), and only while a call is live. */
export function bubbleVisible(o: { liveOn: boolean; talkPage: boolean; embed: boolean; bot: string | null }): boolean {
  return o.liveOn && !o.talkPage && !o.embed && !!o.bot
}

/** The elapsed time on the bubble: `4:05`, `1:02:09`. */
export const bubbleTime = (ms: number | null): string => callClock(ms ?? 0)

/** Back to the call: the Talk page, for the agent being spoken to. */
export const bubbleHref = (bot: string): string => `/talk?bot=${encodeURIComponent(bot)}`
