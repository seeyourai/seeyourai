// Reading an agent's screen: is it working, is a question open, may something be typed. Only reads the text of a pane.
//
//   const screen = lookAt(await capturePane(session, { escapes: true }))
//   screen.typable()        'free', or why not: 'busy', 'draft' (someone's unsent text), 'blocked' (a question)
//   screen.question         a permission question on it, or null
//   screen.box.state        Claude Code's input box: 'ready', 'draft', or 'absent' when a dialog took its place
//
// Null (it could not be read) never counts as free, idle or without a question. Capture WITH escapes for typable, box and question:
// without them the grey hint in an empty box reads as someone's draft.

import { paneFree, paneShowsBackground, paneTypable, type Typable } from './pane-free.ts'
import { noQuestionOpen, type TerminalPrompt, terminalPrompt } from './pane-prompt.ts'
import { analyzePrompt, type InputBox, inputBox, looksBlockedOnPrompt, type PromptInfo } from './prompt-detect.ts'
import { trustDialogHint } from './trust-dialog.ts'
import { readScreen, type Screen, showsTurn } from './turn-lines.ts'

export interface Look {
  /** A label for the screen. Never decide to type on this: a question in words nobody knows reads 'free'. */
  readonly free: 'free' | 'busy' | 'blocked'
  /** May keys be typed into it now? */
  typable(o?: { busyOk?: boolean; claudeCode?: boolean; turnOpen?: boolean }): Typable
  readonly box: InputBox
  /** Does Claude Code say it is on a turn, anywhere on the pane? `spinner: false`: only by "esc to interrupt". */
  turn(o?: { spinner?: boolean }): boolean
  /** The same, read only where Claude Code itself writes, so an answer that quotes it does not count. */
  readonly state: Screen
  /** Does its footer say work runs in the background? */
  readonly background: boolean
  /** The dialog on it, with its options and how risky a yes is. */
  readonly dialog: PromptInfo
  /** Does it look stuck on a dialog whose words are known? */
  readonly blocked: boolean
  /** Does it look like the question whether to trust this folder? */
  readonly asksTrust: boolean
  /** A permission question the dashboard can only point at, in fixed words. */
  readonly question: TerminalPrompt | null
  /** It shows for certain that no question is open. */
  readonly noQuestion: boolean
}

export function lookAt(pane: string | null): Look {
  const text = pane ?? ''
  return {
    get free() { return paneFree(pane) },
    typable: o => paneTypable(pane, o),
    get box() { return inputBox(text) },
    turn: o => showsTurn(text, o),
    get state() { return readScreen(pane) },
    get background() { return paneShowsBackground(pane) },
    get dialog() { return analyzePrompt(text) },
    get blocked() { return looksBlockedOnPrompt(text) },
    get asksTrust() { return trustDialogHint(text) },
    get question() { return terminalPrompt(pane) },
    get noQuestion() { return noQuestionOpen(pane) },
  }
}

export { drawsInputBox, type Typable, whyNotTypable } from './pane-free.ts'
export type { TerminalPrompt } from './pane-prompt.ts'
export type { InputBox, PromptInfo, PromptKind } from './prompt-detect.ts'
export { ON_A_TURN, type Screen } from './turn-lines.ts'
