// A line of text handed from one screen to an agent's chat box, once, inside the app.
// It lives only in memory: it is never in a URL, a query parameter, router state or storage, so no
// outside link can put words in someone's message box. The chat takes it once (take); after that it
// is gone, so going back, reloading or opening the chat later does not fill the box again.

import { chatDrafts, type DraftStore } from './chat-drafts.ts'

const waiting = new Map<string, string>()
const key = (bot: string, thread: string) => `${bot}\u0000${thread}`

/** Leave `text` for this agent's chat box. A newer hand-off replaces an older one. */
export function handOffMessage(bot: string, thread: string, text: string): void {
  if (text.trim()) waiting.set(key(bot, thread), text)
}

/**
 * Take what was left for this box (and forget it, whether or not it is used). It is used only when
 * the box holds no draft: a person's own unsent text is never overwritten. Returns the text to show,
 * or null when nothing was left or a draft is there.
 */
export function takeHandOff(bot: string, thread: string, drafts: DraftStore = chatDrafts): string | null {
  const k = key(bot, thread)
  const text = waiting.get(k)
  if (text === undefined) return null
  waiting.delete(k)
  if (drafts.get(bot, thread).trim()) return null
  drafts.set(bot, thread, text)
  return text
}
