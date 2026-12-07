// The first words of a Live call: the bot speaks first, in one short line, saying who it is and
// inviting the person to talk ("Hey, helperbot here. What's up?"). Pure and DOM-free, so the tests run
// it directly (tests/call-greeting.test.ts); TalkView starts it and the talk SDK's host.greet() speaks it.
//
// WHY it is composed here and not asked of the bot: a model turn takes seconds, and a call that
// answers with silence feels dead. It is only a name, so nothing is read first and it is said at once;
// the bot's session is told afterwards what was said (conversation.ts spokenNote `opened`).
// (It once also read out the bot's work and what waited on the person; callers found that too much,
// since they are already trying to talk.)

import type { CallMic } from './talk-chat.ts'

/** The bot's name as it is spoken: never the `@host` part. */
const nameOf = (bot: string): string => bot.split('@')[0] || bot

/** The sentence: short, plain, no markdown. "Hey, helperbot here. What's up?" */
export function greetingText(bot: string): string {
  return `Hey, ${nameOf(bot)} here. What's up?`
}

export interface GreetStepInput {
  liveOn: boolean
  /** Live's phase (off opening listening hearing busy speaking paused). */
  phase: string
  /** When this call's Live went on (the SDK's `live.startedAt`); null while off. */
  startedAt: number | null
  /** The call already decided about (greeted or skipped): its startedAt. */
  doneFor: number | null
  /** The call screen's microphone: only Open mic (hands-free) is greeted; On the go is hold-to-talk. */
  mode: CallMic
}

/**
 * What to do about the greeting now. Once per call: the call is identified by when its Live went on,
 * so a page that renders again, or a call screen that is left and returned to, never repeats it.
 *   none   not on a call, or this call was already decided
 *   wait   the call is still opening (the microphone is being opened)
 *   greet  it listens for the first time: say it
 *   skip   decided against: hold-to-talk, or the person is already talking / the bot already busy
 */
export function greetStep(i: GreetStepInput): 'none' | 'wait' | 'greet' | 'skip' {
  if (!i.liveOn || i.startedAt === null || i.doneFor === i.startedAt) return 'none'
  if (i.phase === 'off' || i.phase === 'opening') return 'wait'
  if (i.mode !== 'open') return 'skip'
  return i.phase === 'listening' ? 'greet' : 'skip'
}
