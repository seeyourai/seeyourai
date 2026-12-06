// The dashboard's own addresses that more than one place builds, and the old ones that still
// lead somewhere. Pure, no DOM: the server's PWA manifest builds them too.

import { botTabHref } from './bot-tabs.ts'

/** A bot's Talk page: its conversation, with its buddy small in the header. Where tapping a bot
 *  goes. (An old `?mode=talk|chat` on the address is ignored: there is one view.) */
export const talkHref = (bot: string): string => `/talk?bot=${encodeURIComponent(bot)}`

/** Where Talk's bot name leads: the bot's own page, on Settings. A bot on another computer
 *  (`bot@host`) has its page on that computer, not here: null. */
export const detailsHref = (bot: string): string | null => (bot.includes('@') ? null : botTabHref(bot, 'settings'))

/** Talk's ⓘ menu: the rest of what there is about a bot, Settings first, each opening that tab of
 *  its page. Usage is the Usage page (it is by bot; a bot's page has no tab for it). Empty for a
 *  bot on another computer. */
export function detailsMenu(bot: string): { label: string; href: string }[] {
  if (bot.includes('@')) return []
  return [
    { label: 'Settings', href: botTabHref(bot, 'settings') },
    { label: 'Activity', href: botTabHref(bot, 'activity') },
    { label: 'Usage', href: '/usage' },
    { label: 'Schedules', href: botTabHref(bot, 'schedules') },
    { label: 'Memory', href: botTabHref(bot, 'memory') },
  ]
}

/** A schedule's page: what its prompt says, when it runs and how its runs went. `/schedules/<bot>/<name>`
 *  (one address wherever it is opened from, so Back closes it and a link opens it). */
export const scheduleHref = (bot: string, name: string): string => `/schedules/${encodeURIComponent(bot)}/${encodeURIComponent(name)}`

const MOVED: Record<string, string> = { '/fleet': '/', '/agenda': '/schedules', '/grid': '/schedules/week' }

/** Where an address that is no longer a page goes now, or null. An installed home-screen shortcut
 *  or a bookmark keeps its address for good, so an old one is sent on, never dropped:
 *  - `/messages?bot=X`, the old shortcuts' "Message X": Talk with X.
 *  - `/fleet`, the old Home: Home.
 *  - `/agenda` and `/grid`, the old Schedule and Grid tabs: Schedules, as a list or as a week. */
export function movedTo(path: string, query: string): string | null {
  if (/^\/messages\/?$/.test(path)) {
    const bot = new URLSearchParams(query).get('bot')
    return bot ? talkHref(bot) : '/talk'
  }
  const to = MOVED[path.length > 1 ? path.replace(/\/+$/, '') : path]
  return to ? `${to}${query ? `?${query}` : ''}` : null
}
