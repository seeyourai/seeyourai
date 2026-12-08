// Each bot's display name (BOT_DISPLAY_NAME, lib/bot/display-name.ts), by the address the page uses
// (`helperbot`, `helperbot@demo-host`), registered from the same lists as the pictures. What a person
// sees for a bot is botLabel(); the ID stays what every link, request and file uses.
const botNames = new Map<string, string>()
const nameListeners = new Set<() => void>()
let nameVersion = 0

/** What the lists report for each bot; a bot that reports none loses an old one (renamed back to its ID). */
export function registerNames(bots: Iterable<{ bot: string; displayName?: string | null }>): void {
  let changed = false
  for (const b of bots) {
    const next = b.displayName?.trim() ?? ''
    if ((botNames.get(b.bot) ?? '') === next) continue
    if (next) botNames.set(b.bot, next)
    else botNames.delete(b.bot)
    changed = true
  }
  if (!changed) return
  nameVersion++
  for (const fn of nameListeners) fn()
}

/** The bare ID of an address: `helperbot@demo-host` → `helperbot`. */
export const botId = (bot: string): string => bot.replace(/@.*$/, '')

/**
 * What a person sees for a bot: its display name when it has one, else `fallback` (default: the
 * address as given). The ONE place a page turns a bot into words; links, requests and files keep the ID.
 */
export const botLabel = (bot: string, fallback: string = bot): string => botNames.get(bot) || fallback

/** The display name only: '' when the bot has none (so a page shows its ID once, not twice). */
export const botDisplayName = (bot: string): string => botNames.get(bot) ?? ''

export const subscribeNames = (fn: () => void): (() => void) => {
  nameListeners.add(fn)
  return () => { nameListeners.delete(fn) }
}
export const namesVersion = (): number => nameVersion
