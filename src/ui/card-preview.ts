// Which card is open as a preview in the side pane on a wide screen, and whether a pane is there to show it.
// A card link (in chat, or a row of the pane's list) asks `previewCard`: with a pane available for that bot (open, or folded to its rail, which it unfolds) it
// opens the preview and the click stops there; otherwise (a phone, a canvas up, a modified
// click for a new tab) nothing is done and the link goes to the card's page as it always did.

import { useSyncExternalStore } from 'react'

interface State { paneBot: string | null; bot: string | null; id: string | null }
let state: State = { paneBot: null, bot: null, id: null }
const subs = new Set<() => void>()
const set = (s: Partial<State>) => { state = { ...state, ...s }; subs.forEach(f => f()) }

/** The bot whose side pane is showing now (null: none). Set by the pane's own wrapper. */
export const setPaneBot = (bot: string | null): void => { if (state.paneBot !== bot) set(bot === null ? { paneBot: null, bot: null, id: null } : { paneBot: bot }) }
/** What unfolds the pane when it is folded to its rail (null: it is open, or nothing to unfold). A click on a card link calls it before opening the preview. */
let expandPane: (() => void) | null = null
export const setPaneExpand = (f: (() => void) | null): void => { expandPane = f }
export const openPreview = (bot: string, id: string): void => set({ bot, id })
export const closePreview = (): void => { if (state.id !== null) set({ bot: null, id: null }) }
export const previewOf = (bot: string): string | null => (state.bot === bot ? state.id : null)

/** A plain left click, not one meant for a new tab or window. */
export const plainClick = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey?: boolean; button: number }): boolean =>
  !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0

/** A click on a card's link: opens the preview when a pane is showing for `bot`, and says so by stopping the click. */
export function previewCard(e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey?: boolean; button: number; preventDefault: () => void }, bot: string | undefined, id: string): void {
  if (!bot || state.paneBot !== bot || !plainClick(e)) return
  e.preventDefault()
  expandPane?.()
  openPreview(bot, id)
}

/** Pressing on a card's link must not take the cursor out of the message box: with a pane showing, the press leaves focus where it is (the click still happens). */
export function holdFocus(e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey?: boolean; button: number; preventDefault: () => void }, bot: string | undefined): void {
  if (bot && state.paneBot === bot && plainClick(e)) e.preventDefault()
}

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
/** The card open in `bot`'s pane, or null. */
export const usePreview = (bot: string): string | null => useSyncExternalStore(subscribe, () => previewOf(bot), () => null)
