// Each bot's display name (BOT_DISPLAY_NAME, agents/display-name.ts) and username (BOT_USERNAME,
// agents/username.ts), by the address the page uses (`helperbot`, `helperbot@demo-host`),
// registered from the same lists as the pictures. What a person sees for a bot is botLabel(); the ID
// stays what every link, request and file uses.
import type { BotNames } from '../agents/view.ts'
import { maintainerLabel } from '../host/view.ts'
import { hostLabel } from '../lib/core/local-worker.ts'

const botNames = new Map<string, string>()
const botUsernames = new Map<string, string>()
/** Bots that are a computer's Steward: the username it goes by, and the computer it is on (its own, for this one). */
const maintainers = new Map<string, { username: string; host: string | null }>()
let thisComputer = ''
const knownLocalBots = new Set<string>()
const nameListeners = new Set<() => void>()
let nameVersion = 0
let cachedBotsVersion = -1
let cachedBots: BotNames[] = []

/** What the lists report for each bot; a bot that reports none loses an old one (renamed back to its ID). `partial`: a list that does not say who is the Steward, so that is left as it was. */
export function registerNames(bots: Iterable<{ bot: string; displayName?: string | null; username?: string | null; maintainer?: boolean; remote?: { host: string; bot: string } }>, o: { partial?: boolean } = {}): void {
  let changed = false
  for (const b of bots) {
    // A Steward is named `<username>@<computer>` when it has no display name (see botLabel).
    const was = maintainers.get(b.bot)
    if (b.maintainer) {
      const next = { username: b.username?.trim() || (b.remote?.bot ?? botId(b.bot)), host: b.remote?.host ?? null }
      if (!was || was.username !== next.username || was.host !== next.host) { maintainers.set(b.bot, next); changed = true }
    } else if (was && !o.partial) { maintainers.delete(b.bot); changed = true }
    if (b.bot && !b.bot.includes('@') && !knownLocalBots.has(b.bot)) {
      knownLocalBots.add(b.bot)
      changed = true
    }
    const next = b.displayName?.trim() ?? ''
    if ((botNames.get(b.bot) ?? '') !== next) {
      if (next) botNames.set(b.bot, next)
      else botNames.delete(b.bot)
      changed = true
    }
    if (b.username !== undefined) {
      const nextUser = b.username?.trim() ?? ''
      if ((botUsernames.get(b.bot) ?? '') !== nextUser) {
        if (nextUser) botUsernames.set(b.bot, nextUser)
        else botUsernames.delete(b.bot)
        changed = true
      }
    }
  }
  if (!changed) return
  nameVersion++
  for (const fn of nameListeners) fn()
}

/** This computer's name as the dashboard shows it (the self entry of the computers list): what its own Steward is `@`. First what the server put in the page (main.tsx), then the list's. An empty one or the placeholder says nothing, so the last known name stays. */
export function registerComputer(name: string | null | undefined): void {
  const next = (name ?? '').trim()
  if (!next || /^this computer$/i.test(next) || next === thisComputer) return
  thisComputer = next
  if (!maintainers.size) return
  nameVersion++
  for (const fn of nameListeners) fn()
}

/** The bare ID of an address: `helperbot@demo-host` → `helperbot`. */
export const botId = (bot: string): string => bot.replace(/@.*$/, '')

/**
 * What a person sees for a bot: its display name when it has one, else `fallback` (default: the
 * address as given). The ONE place a page turns a bot into words; links, requests and files keep the ID.
 */
export const botLabel = (bot: string, fallback: string = bot): string => {
  const shown = botNames.get(bot)
  if (shown) return shown
  // A Steward the owner gave no name to: `maintainer@<computer>`, worked out now, so a computer rename is followed.
  const m = maintainers.get(bot)
  return m ? maintainerLabel(m.username, hostLabel(m.host ?? thisComputer)) : fallback
}

/** The display name only: '' when the bot has none (so a page shows its ID once, not twice). */
export const botDisplayName = (bot: string): string => botNames.get(bot) ?? ''

/** The bot's taggable username (BOT_USERNAME, defaulting to its bare ID at display time). */
export const botUsername = (bot: string, fallback: string = botId(bot)): string => botUsernames.get(bot) || fallback

/** All local bots registered on this page, memoized by nameVersion for @mention autocomplete and resolution. */
export function registeredBotNames(): readonly BotNames[] {
  if (cachedBotsVersion === nameVersion) return cachedBots
  const keys = new Set<string>([...knownLocalBots])
  for (const bot of botUsernames.keys()) if (!bot.includes('@')) keys.add(bot)
  for (const bot of botNames.keys()) if (!bot.includes('@')) keys.add(bot)
  const out: BotNames[] = []
  for (const bot of keys) {
    out.push({
      bot,
      name: bot,
      username: botUsername(bot, bot),
      ...(botNames.get(bot) ? { displayName: botNames.get(bot) } : {}),
    })
  }
  cachedBots = out
  cachedBotsVersion = nameVersion
  return cachedBots
}

export const subscribeNames = (fn: () => void): (() => void) => {
  nameListeners.add(fn)
  return () => { nameListeners.delete(fn) }
}
export const namesVersion = (): number => nameVersion
