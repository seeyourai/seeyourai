// When a press on a waiting card counts, and what it does: nothing is answered that was not on the screen for a moment, and
// outside text is asked about twice. Pure: no DOM, the clock is given.

import type { Proposal } from '../../brain-api/owner/types.ts'
import type { AnswerKey } from './place.ts'

/** A press this soon after a card (or a question on it) appeared was meant for what was there before. */
export const SETTLE_MS = 600

/** What is on the screen, and since when. */
export class Settle {
  private what = ''
  private at = 0
  constructor(private readonly clock: () => number) {}
  /** Drawn now; the same thing drawn again changes nothing. */
  show(what: string): void { if (what !== this.what) { this.what = what; this.at = this.clock() } }
  /** It is what is on the screen, and has been for a moment. */
  ready(what: string): boolean { return what !== '' && what === this.what && this.clock() - this.at >= SETTLE_MS }
}

/** One card with the words it shows: other words are another card to look at. */
export const cardId = (p: Pick<Proposal, 'agent' | 'id' | 'version'>): string => `${p.agent}/${p.id}/${p.version}`

/** What the card is asking: its three answers, the owner's own words, what the agent should change, or one more time before a yes or a no. */
export type Stage = 'answers' | 'words' | 'ask' | 'sure' | 'reject'
export type Act = 'yes' | 'no' | 'ask-yes' | 'ask-no' | 'words' | null

/** What one press of Accept, Change or Reject does. Outside text: a yes is asked once more, and so is a no, which deletes it. */
export function actOn(what: AnswerKey, p: Pick<Proposal, 'held' | 'expired' | 'can_change'>, stage: Stage): Act {
  if (stage === 'words' || stage === 'ask' || stage === 'reject') return null
  if (what === 'reject') return p.held ? 'ask-no' : 'no'
  if (p.expired) return null
  if (what === 'change') return p.can_change ? 'words' : null
  return p.held && stage !== 'sure' ? 'ask-yes' : 'yes'
}

/** Where a letter is typed, or picks something: there it answers nothing. */
export const KEYS_TAKEN = 'input, textarea, select, [contenteditable], [role="combobox"], [role="listbox"], [role="menu"], [role="menubar"], [role="dialog"], [role="alertdialog"]'
/** Open over the page. */
export const PAGE_COVERED = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

/** The owner's own words for a card, while they are typed. `ask`: they are for the agent, about the text, and begin empty. */
export interface Draft { ask?: true; key: string; version: string; /** The text it was begun from. */ from: string; text: string }
/** What became of the card the words are for: still as it was, its text changed, or no longer waiting. Null: that too, but nothing was typed. */
export const draftState = (d: Draft, items: readonly Pick<Proposal, 'agent' | 'id' | 'version'>[]): 'same' | 'changed' | 'gone' | null => {
  const p = items.find(x => `${x.agent}/${x.id}` === d.key)
  return !p ? (d.text === d.from ? null : 'gone') : p.version === d.version ? 'same' : 'changed'
}
