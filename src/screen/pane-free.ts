// Is it safe to type into an agent's pane, or to stop it? Shared by idle-clear, sleep, the
// restarts after an update and the dashboard's slash commands.

import { aboutOf } from '../harness/which.ts'
import { inputBox, looksBlockedOnPrompt } from './prompt-detect.ts'
import { showsTurn } from './turn-lines.ts'

/**
 * `busy` = a turn is running (or the pane can't be seen), `blocked` = a question it KNOWS is open.
 * A question in words it does not know reads `free`: never decide to TYPE on this alone, use
 * paneTypable. Kept for readers that only label a screen (a clone's activity, sleep's first look).
 */
export function paneFree(pane: string | null): 'free' | 'busy' | 'blocked' {
  if (pane === null) return 'busy' // can't see it → don't touch it
  if (looksBlockedOnPrompt(pane)) return 'blocked'
  if (showsTurn(pane, { spinner: false })) return 'busy'
  return 'free'
}

const SGR = /\x1b\[[0-9;:]*m/g

/**
 *   free     Claude Code's input box is on screen and empty, and no turn runs (or `busyOk`)
 *   busy     a turn runs, or the pane could not be read
 *   draft    someone's unsent text is in the box: what we type would join it
 *   blocked  no input box: a question (known or not), a launch screen, or not Claude Code at all
 */
export type Typable = 'free' | 'busy' | 'draft' | 'blocked'

/**
 * May keys be typed into this pane now? The POSITIVE test: the empty input box is there
 * (inputBox). Every question Claude Code asks takes the place of the box, also one in words
 * nobody here knows, and Enter would answer it. The known wordings (paneFree) still refuse as
 * well, so a screen that was refused before is refused still.
 *
 * `pane` must be captured WITH escapes (`capturePane(s, { escapes: true })`). Without them the
 * dim placeholder of an empty box reads as a draft, which refuses: closed, never open.
 * `busyOk`: a turn is no reason to wait (Claude Code queues what is typed during one).
 * `turnOpen`: true = the turn hooks say a turn is open (turn.ts turnOpenNow); it makes an otherwise free
 * or draft box busy, never the other way. Absent = not known, the screen decides as before.
 * `claudeCode: false`: another agent tool runs in the pane (BOT_HARNESS). It draws no such box,
 * so only the known wordings are read, as before (paneFree).
 */
export function paneTypable(pane: string | null, o: { busyOk?: boolean; claudeCode?: boolean; turnOpen?: boolean } = {}): Typable {
  if (pane === null) return 'busy'
  const plain = pane.replace(SGR, '')
  if (o.claudeCode === false) {
    const free = paneFree(plain)
    return free === 'busy' && o.busyOk ? 'free' : free
  }
  const box = inputBox(pane).state
  if (box === 'absent' || looksBlockedOnPrompt(plain)) return 'blocked'
  if (!o.busyOk && showsTurn(plain, { spinner: false })) return 'busy'
  // The turn hooks say a turn is open, whatever the screen's words: busy. Asked after the prompt checks above, so a question or permission prompt still refuses as 'blocked'.
  if (!o.busyOk && o.turnOpen === true) return 'busy'
  return box === 'draft' ? 'draft' : 'free'
}

/** Does the agent's program draw the input box paneTypable looks for (absent BOT_HARNESS = Claude Code, which does)? */
export const drawsInputBox = (c: { harness?: string }): boolean => aboutOf(c.harness)?.drawsInputBox === true

/** Why paneTypable said no, in words for a log or the dashboard. */
export function whyNotTypable(t: Exclude<Typable, 'free'>): string {
  switch (t) {
    case 'busy':
      return 'it is on a turn, or its screen could not be read'
    case 'draft':
      return 'there is unsent text in its input box'
    case 'blocked':
      return 'it is not at its input box (a question is open, maybe one in words seeyourai does not know, or it is still starting)'
  }
}

/**
 * Does the footer say work runs in the background (a background shell or agent the turn left
 * running)? Then the agent is not idle, whatever the spinner says. Wording varies between Claude
 * Code versions, so this matches the shapes seen: "1 background task", "2 shells", "1 bash running".
 */
export function paneShowsBackground(pane: string | null): boolean {
  if (!pane) return false
  const footer = pane.replace(SGR, '').split('\n').slice(-4).join('\n')
  return /\b\d+\s+(?:background\s+(?:tasks?|shells?|bash(?:es)?|agents?)|(?:bash(?:es)?|shells?)(?:\s+running)?|local\s+agents?|agents?\s+running)\b/i.test(footer)
}
