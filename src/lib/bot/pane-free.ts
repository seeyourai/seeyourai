// Is it safe to type into an agent's pane, or to stop it? Shared by idle-clear and sleep.

import { looksBlockedOnPrompt } from './prompt-detect.ts'
import { showsTurn } from '../claude/turn.ts'

/** `busy` = a turn is running (or the pane can't be seen), `blocked` = a numbered prompt is open. */
export function paneFree(pane: string | null): 'free' | 'busy' | 'blocked' {
  if (pane === null) return 'busy' // can't see it → don't touch it
  if (looksBlockedOnPrompt(pane)) return 'blocked'
  if (showsTurn(pane, { spinner: false })) return 'busy'
  return 'free'
}

/**
 * Does the footer say work runs in the background (a background shell or agent the turn left
 * running)? Then the agent is not idle, whatever the spinner says. Wording varies between Claude
 * Code versions, so this matches the shapes seen: "1 background task", "2 shells", "1 bash running".
 */
export function paneShowsBackground(pane: string | null): boolean {
  if (!pane) return false
  const footer = pane.split('\n').slice(-4).join('\n')
  return /\b\d+\s+(?:background\s+(?:tasks?|shells?|bash(?:es)?|agents?)|(?:bash(?:es)?|shells?)(?:\s+running)?|local\s+agents?|agents?\s+running)\b/i.test(footer)
}
