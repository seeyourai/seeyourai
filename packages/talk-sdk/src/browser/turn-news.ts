// WHAT IS GOING ON, for an avatar: one stream of events for holding to talk, live
// talk, typed questions and anything else that is said aloud. Pure.
//
//   ready          the microphone is open
//   listening      it waits for a voice (live: `reason` = how the turn before this one ended)
//   hearing        there is a voice
//   understanding  what was said is being transcribed and sent
//   thinking       the bot has it
//   speaking       the first sound of the answer is heard now; again, with `envelope`,
//                  for each piece of it whose loudness the host sent along
//   interrupted    it was cut off in the middle
//   paused         live talk is paused (two claps): nothing is heard until two more
//   ended          nothing is going on any more, and why
//
// Never the same one twice in a row (but for `speaking` with an envelope).

import type { LiveChatEnd } from './live-chat.ts'
import type { RecDrop } from './recorder.ts'
import type { SpeechEnvelope } from './speaker.ts'

export type TurnStep = 'ready' | 'listening' | 'hearing' | 'understanding' | 'thinking' | 'speaking' | 'interrupted' | 'paused' | 'ended'
/** `say` = something said aloud that nobody asked for just now (a replay, a sample, a late answer). */
export type TurnMode = 'hold' | 'live' | 'typed' | 'say'
/**
 * A code. `done` = answered (and read aloud, unless muted); `replaced` = something else began
 * first; `not-heard` = no words in it; `failed` = not transcribed or sent; `timeout` = no answer;
 * `tap` = held too short; `not-ready` = let go before the mic was open; `cancelled` = thrown
 * away. The others are live talk's (live.ts).
 */
export type TurnReason = LiveChatEnd | RecDrop | 'done' | 'replaced' | 'not-heard' | 'failed'

export interface TurnNews {
  step: TurnStep
  mode: TurnMode
  reason?: TurnReason
  /** An error's own words, for a log. */
  detail?: string
  envelope?: SpeechEnvelope
  /** With `envelope`, when the player can tell: seconds into that envelope's clip, read from the player (negative = not sounding). Follow it rather than your own timer. */
  clock?: () => number
}

/** Holding: a voice that stopped this long ago is not there any more (longer than any syllable gap). */
export const HEARD_HOLD_MS = 800

export function createTurnNews(emit: (n: TurnNews) => void, now: () => number) {
  let mode: TurnMode = 'say'
  let last: TurnStep | null = null
  /** Something has begun and not ended. */
  let active = false
  let heardAt = 0

  const step = (s: TurnStep, reason?: TurnReason) => {
    if (s === last) return
    last = s
    active = true
    emit({ step: s, mode, ...(reason ? { reason } : {}) })
  }
  return {
    get last() { return last },
    get speaking() { return last === 'speaking' },
    /** What follows is this. (Not `say`, in the middle of something else.) */
    begin(m: TurnMode) {
      if (active) {
        if (m === 'say') return
        this.end('replaced')
        if (active) return // (a listener has just begun something newer)
      }
      mode = m
      active = m !== 'say'
    },
    step,
    /** The mic is open. Also back from the last word of a hold that goes on after all. */
    open() {
      if (last !== 'understanding') step('ready')
      step('listening')
    },
    heard(on: boolean) {
      if (last !== 'listening' && last !== 'hearing') return
      if (on) { heardAt = now(); step('hearing') } else if (now() - heardAt > HEARD_HOLD_MS) step('listening')
    },
    piece(envelope: SpeechEnvelope, clock?: () => number) { if (last === 'speaking') emit({ step: 'speaking', mode, envelope, ...(clock ? { clock } : {}) }) },
    cut() { if (last === 'speaking') step('interrupted') },
    end(reason: TurnReason, detail?: string) {
      if (!active) return
      active = false
      last = 'ended'
      emit({ step: 'ended', mode, reason, ...(detail ? { detail } : {}) })
    },
  }
}
