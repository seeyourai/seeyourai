// The first words of a Live call: the bot speaks first, in one short sentence, saying who it is, what
// it is working on and whether it needs the person. Pure and DOM-free, so the tests run it directly
// (tests/call-greeting.test.ts); TalkView starts it and the talk SDK's host.greet() speaks it.
//
// WHY it is composed here and not asked of the bot: a model turn takes seconds, and a call that
// answers with silence feels dead. The facts are already on the dashboard (the boards: bot-list.ts
// workFacts, the same read Home's row uses), so the page says them at once, and the bot's session
// is told afterwards what was said (conversation.ts spokenNote `opened`).

import { workFacts, type WaitRef, type WorkRef } from './bot-list.ts'
import type { CallMic } from './talk-chat.ts'

/** What the greeting says about the bot's work; `known` false = no board facts at all (not read in time, or no such bot). */
export interface GreetingFacts {
  known: boolean
  /** The card it is on now (the first, when several). */
  nowTitle: string | null
  /** How many cards are In Progress. */
  nowCount: number
  /** How many are queued (To Do). */
  queued: number
  /** Cards assigned to the person. */
  waiting: number
}

/** The longest card title that is read out; longer ones are cut at a word. */
export const MAX_SPOKEN_TITLE = 80

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const count = (n: number): string => WORDS[n] ?? String(n)

/** A card's title as it is read aloud: no markup or link marks, one line, cut at a word. */
export function spokenTitle(t: string): string {
  const s = t
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[`*_#>[\]()~|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (s.length <= MAX_SPOKEN_TITLE) return s.replace(/[.!?:;,]+$/, '')
  const cut = s.slice(0, MAX_SPOKEN_TITLE)
  const at = cut.lastIndexOf(' ')
  return `${(at > 20 ? cut.slice(0, at) : cut).replace(/[.!?:;,\s]+$/, '')}…`
}

/** The bot's name as it is spoken: never the `@host` part. */
const nameOf = (bot: string): string => bot.split('@')[0] || bot

/**
 * The sentence. Short, plain, no markdown:
 *   "Hi, helperbot here. I am working on: Order new soil sensors. Nothing needed from you."
 *   "Hi, helperbot here. Nothing in progress right now. Two cards are waiting on you."
 *   "Hi, helperbot here."   (nothing is known, or the board is empty)
 */
export function greetingText(bot: string, f: GreetingFacts | null): string {
  const hi = `Hi, ${nameOf(bot)} here.`
  if (!f || !f.known) return hi
  const title = f.nowTitle ? spokenTitle(f.nowTitle) : ''
  // An empty board has nothing to report: do not claim "nothing in progress" about a bot with no board.
  if (!title && f.queued === 0 && f.waiting === 0) return hi
  const more = f.nowCount - 1
  const work = title
    ? `I am working on: ${title}${more > 0 ? `, and ${count(more)} more` : ''}.`
    : 'Nothing in progress right now.'
  const you = f.waiting <= 0 ? 'Nothing needed from you.'
    : f.waiting === 1 ? 'One card is waiting on you.'
    : `${count(f.waiting)[0]!.toUpperCase()}${count(f.waiting).slice(1)} cards are waiting on you.`
  return `${hi} ${work} ${you}`
}

/** How long the boards are waited for before the call opens with just the name. */
export const GREETING_WAIT_MS = 1500

export interface GreetingReads {
  work: () => Promise<readonly WorkRef[] | null | undefined>
  waiting: () => Promise<readonly WaitRef[] | null | undefined>
  /** Resolves after `ms` (injected: tests never sleep). */
  timeout: (ms: number) => Promise<void>
}

/**
 * Read the two board lists and compose the sentence; either read failing, or the time running out,
 * gives what is known (at worst "Hi, helperbot here."). A late read changes nothing.
 */
export async function composeGreeting(bot: string, r: GreetingReads, waitMs = GREETING_WAIT_MS): Promise<string> {
  const got = await Promise.race([
    Promise.all([r.work().catch(() => null), r.waiting().catch(() => null)]).then(([work, waiting]) => ({ work, waiting })),
    r.timeout(waitMs).then(() => null),
  ])
  if (!got?.work) return greetingText(bot, null)
  const { work, waiting } = got
  return greetingText(bot, workFacts(bot, work, waiting))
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
