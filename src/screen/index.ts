// The screen an agent runs in (a tmux pane): typing into it safely, answering what it asks at the start, and stopping its turn.
//
//   const input = inputOf(ctx)
//   await input.type('Good morning')            typed and sent, or the reason it was not; never over someone's draft or a question
//   await holdInput(home, 'helperbot', fn)      nobody else types into it while fn runs
//   await interruptAgent({ session, ... })      Escape, only when a turn runs
//   lookAt(pane).typable()                      reading it: ./look.ts
//
// Other doors: ./look.ts (reading a pane's text), ./turn.ts (the turn the hooks say is open), ./session-notes.ts (what seeyourai noted
// about the session: its folder, a local model, typed delivery) and ./app.ts (the command the channel servers type with). tmux itself is
// lib/system/tmux.ts. Whether a paste arrived, and whose text is in the box, is settled here and nowhere else.

import { sessionConfigDir } from '../harness/index.ts'
import type { BotContext } from '../agents/index.ts'
import { injectText, type InjectResult, pasteMayStillCome, turnRunning, withInputLock } from './inject.ts'
import { providerStateDir } from './session-notes.ts'

/** Runs `fn` while nothing else types into that agent; null when the input was not free within `waitMs`. */
export const holdInput = <T>(seeyouraiHome: string, agent: string, fn: () => Promise<T>, waitMs?: number): Promise<T | null> =>
  withInputLock(providerStateDir(seeyouraiHome, agent), fn, waitMs)

export interface AgentInput {
  /** Pastes `text` at its input box and sends it. Not ok: nothing was sent, and why; `wait`: it is still on an earlier message. Never throws. */
  type(text: string): Promise<InjectResult>
  hold<T>(fn: () => Promise<T>, waitMs?: number): Promise<T | null>
  /** An earlier paste of ours has not shown up yet, and still can. */
  pasteMayStillCome(): boolean
  /** Is it on a turn, by the hooks and this screen? Ends one that nobody closed. */
  turnRunning(pane: string): Promise<boolean>
}

export function inputOf(ctx: Pick<BotContext, 'tmuxSession' | 'seeyouraiHome' | 'botName' | 'provider' | 'childEnv'>): AgentInput {
  const dir = providerStateDir(ctx.seeyouraiHome, ctx.botName)
  return {
    type: text => injectText(ctx.tmuxSession, text, dir, sessionConfigDir(ctx)),
    hold: (fn, waitMs) => withInputLock(dir, fn, waitMs),
    pasteMayStillCome: () => pasteMayStillCome(dir),
    turnRunning: pane => turnRunning(dir, pane),
  }
}

/** The same with a pane and a guard of the caller's own, for a program other than Claude Code (harness/codex/run.ts). */
export { injectText, ownPane } from './inject.ts'
export type { InjectResult } from './inject.ts'
/** At a launch: tells the threads what the last session was on, and forgets it. */
export { dropTurn } from './inject.ts'
/** Types one text and sees it leave the box, for a caller that holds the input (`hold`). */
export { typeAndSubmit, type Typist } from './type-and-submit.ts'
export { interruptAgent, type InterruptResult } from './interrupt.ts'
export { decideSend } from './send-command.ts'
export { autoAcceptStartupPrompts, tmuxStartupPane } from './startup-prompts.ts'
export { asksForTool, firstRunScreen, notSetUpScreen, signInScreen } from './first-run.ts'
// Something waits because the box is not there: noted once, and the owner told when it lasts.
export { firstHold, holdOver } from './type-held.ts'
export { checkFleetNoBox, checkNoInputBox, type FleetAgent, noBoxOver, noteNoBox, readNoBox, schedulesHeldForBox } from './no-input-box.ts'
