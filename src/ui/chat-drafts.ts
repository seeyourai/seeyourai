// Unsent chat text, kept per bot (and per thread) in memory for the life of the page: move to
// another bot, the Board or Activity and back and the box still holds what was typed. Nothing is
// written to storage, so a second browser tab starts empty and a reload clears it.

export interface DraftStore {
  get(bot: string, thread: string): string
  /** Keep `text` for this box; empty (or only spaces) forgets it. */
  set(bot: string, thread: string, text: string): void
  clear(bot: string, thread: string): void
  /** Does any box hold unsent text? (A page that reloads itself must not lose it.) */
  any(): boolean
}

export function createDraftStore(): DraftStore {
  const drafts = new Map<string, string>()
  const key = (bot: string, thread: string) => `${bot}\u0000${thread}`
  return {
    get: (bot, thread) => drafts.get(key(bot, thread)) ?? '',
    set(bot, thread, text) {
      if (text.trim()) drafts.set(key(bot, thread), text)
      else drafts.delete(key(bot, thread))
    },
    clear: (bot, thread) => { drafts.delete(key(bot, thread)) },
    any: () => drafts.size > 0,
  }
}

/** The page-wide store the chat composers share. */
export const chatDrafts: DraftStore = createDraftStore()

/**
 * After a send, should the message box take focus back? Yes when it had focus (Enter was pressed
 * in it), or when the send button was clicked on a computer (fine pointer). On a phone a tap on
 * Send with the keyboard down leaves the keyboard down.
 */
export function shouldRefocusAfterSend(o: { boxHadFocus: boolean; finePointer: boolean }): boolean {
  return o.boxHadFocus || o.finePointer
}
