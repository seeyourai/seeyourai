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
import { capturePane, paneInMode, pasteBlock, sendEnter, sendKeysLiteral } from '../lib/system/tmux.ts'
import { injectText, type InjectResult, inTranscript, pasteMayStillCome, turnRunning, withInputLock } from './inject.ts'
import { lookAt } from './look.ts'
import { providerStateDir } from './session-notes.ts'
import type { Typed } from './type-and-submit.ts'
import { type SendAgain, sendAgain, type TypedBy, typeRemembered } from './unsent.ts'
import { hasUnsent } from './unsent-record.ts'

/** Runs `fn` while nothing else types into that agent; null when the input was not free within `waitMs`. */
export const holdInput = <T>(seeyouraiHome: string, agent: string, fn: () => Promise<T>, waitMs?: number): Promise<T | null> =>
  withInputLock(providerStateDir(seeyouraiHome, agent), fn, waitMs)

export interface AgentInput {
  /** Pastes `text` at its input box and sends it. Not ok: nothing was sent, and why; `wait`: it is still on an earlier message. Never throws. */
  type(text: string): Promise<InjectResult>
  hold<T>(fn: () => Promise<T>, waitMs?: number): Promise<T | null>
  /** For a caller that holds it: types one text and sees it leave the box. What stays there is remembered, for sendAgain. */
  typeHeld(text: string, by: TypedBy): Promise<Typed>
  /** Presses Enter again on a text of typeHeld that is still in the box, and on nothing else. Null: there is none, or the input was not free. */
  sendAgain(): Promise<SendAgain | null>
  /** An earlier paste of ours has not shown up yet, and still can. */
  pasteMayStillCome(): boolean
  /** Is it on a turn, by the hooks and this screen? Ends one that nobody closed. */
  turnRunning(pane: string): Promise<boolean>
}

export function inputOf(ctx: Pick<BotContext, 'tmuxSession' | 'seeyouraiHome' | 'botName' | 'provider' | 'childEnv'>): AgentInput {
  const dir = providerStateDir(ctx.seeyouraiHome, ctx.botName)
  const screen = () => capturePane(ctx.tmuxSession, { escapes: true })
  return {
    type: text => injectText(ctx.tmuxSession, text, dir, sessionConfigDir(ctx)),
    hold: (fn, waitMs) => withInputLock(dir, fn, waitMs),
    typeHeld: (text, by) => typeRemembered(dir, text, by, {
      // A screen that cannot be read counts as one without a box.
      box: async () => lookAt((await screen()) ?? '').box,
      paste: () => (text.includes('\n') ? pasteBlock(ctx.tmuxSession, text) : sendKeysLiteral(ctx.tmuxSession, text)),
      enter: () => sendEnter(ctx.tmuxSession),
    }),
    sendAgain: async () => (hasUnsent(dir) ? withInputLock(dir, () => sendAgain(dir, {
      screen: async () => ((await paneInMode(ctx.tmuxSession)) === '0' ? screen() : null),
      enter: () => sendEnter(ctx.tmuxSession),
      taken: (text, since) => inTranscript(sessionConfigDir(ctx), text, since),
    })) : null),
    pasteMayStillCome: () => pasteMayStillCome(dir),
    turnRunning: pane => turnRunning(dir, pane),
  }
}

/** The same with a pane and a guard of the caller's own, for a program other than Claude Code (harness/codex/run.ts). */
export { injectText, ownPane } from './inject.ts'
export type { InjectResult } from './inject.ts'
/** At a launch: tells the threads what the last session was on, and forgets it. */
export { dropTurn } from './inject.ts'
export { type SendAgain, UNSENT_ALERT_MS } from './unsent.ts'
export { interruptAgent, type InterruptResult } from './interrupt.ts'
export { decideSend } from './send-command.ts'
export { autoAcceptStartupPrompts, tmuxStartupPane } from './startup-prompts.ts'
export { asksForTool, firstRunScreen, notSetUpScreen, signInScreen } from './first-run.ts'
// Something waits because the box is not there: noted once, and the owner told when it lasts.
export { firstHold, holdOver } from './type-held.ts'
export { checkFleetNoBox, checkNoInputBox, type FleetAgent, noBoxOver, noteNoBox, readNoBox, schedulesHeldForBox } from './no-input-box.ts'
