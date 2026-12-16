// The dashboard's own addresses that more than one place builds, and the old ones that still
// lead somewhere. Pure, no DOM: the server's PWA manifest builds them too.

import { botTabHref } from './bot-tabs.ts'

/** A bot's Talk page: its conversation, with its buddy small in the header. Where tapping a bot
 *  goes. (An old `?mode=talk|chat` on the address is ignored: there is one view.) */
export const talkHref = (bot: string): string => `/talk?bot=${encodeURIComponent(bot)}`

/** The marker on a Talk address that means "start the call now": Call on Home and on a bot's page
 *  opens Talk on the bot and starts Live in one tap. Talk takes it off the address once it has acted. */
export const CALL_PARAM = 'call'

/** Talk with a bot, and start the call as the page opens. */
export const callHref = (bot: string): string => `${talkHref(bot)}&${CALL_PARAM}=1`

/** Whether an address's query carries the call marker. */
export const wantsCall = (query: string): boolean => new URLSearchParams(query).get(CALL_PARAM) === '1'

/** The address (path and query) without the call marker; the rest of it as it was. */
export function withoutCall(pathAndQuery: string): string {
  const [path, query = ''] = pathAndQuery.split('?')
  const q = new URLSearchParams(query)
  q.delete(CALL_PARAM)
  const rest = q.toString()
  return rest ? `${path}?${rest}` : path!
}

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
    { label: 'Memory & learning', href: botTabHref(bot, 'memory') },
  ]
}

/** A schedule's page: what its prompt says, when it runs and how its runs went. `/schedules/<bot>/<name>`
 *  (one address wherever it is opened from, so Back closes it and a link opens it). */
export const scheduleHref = (bot: string, name: string): string => `/schedules/${encodeURIComponent(bot)}/${encodeURIComponent(name)}`

const MOVED: Record<string, string> = { '/fleet': '/', '/more': '/notifications', '/insights': '/activity' }

/** Where an address that is no longer a page goes now, or null. An installed home-screen shortcut
 *  or a bookmark keeps its address for good, so an old one is sent on, never dropped:
 *  - `/messages?bot=X`, the old shortcuts' "Message X": Talk with X.
 *  - `/fleet`, the old Home: Home.
 *  - `/capacity`: Usage, on its Agents and limits tab.
 *  - `/insights`, the old Tool calls page: Activity, where a failed call now shows.
 *  - `/more`, the old page that held the notification rows: Notifications.
 *  - `/agenda`, the old list: Schedules (its query is kept).
 *  - `/grid` and `/schedules/week`, the old week: Schedules opened on the week. */
export function movedTo(path: string, query: string): string | null {
  if (/^\/messages\/?$/.test(path)) {
    const bot = new URLSearchParams(query).get('bot')
    return bot ? talkHref(bot) : '/talk'
  }
  // /capacity, the old page, is the Agents and limits tab of Usage; its ?window= goes along.
  if (/^\/capacity\/?$/.test(path)) {
    const q = new URLSearchParams(query)
    q.delete('tab')
    return `/usage?${new URLSearchParams({ tab: 'agents', ...Object.fromEntries(q) })}`
  }
  const bare = path.length > 1 ? path.replace(/\/+$/, '') : path
  if (bare === '/agenda') return query ? `/schedules?${query}` : '/schedules'
  if (bare === '/grid' || bare === '/schedules/week') {
    const q = new URLSearchParams(query)
    q.set('view', 'week')
    return `/schedules?${q}`
  }
  const to = MOVED[bare]
  return to ? `${to}${query ? `?${query}` : ''}` : null
}
