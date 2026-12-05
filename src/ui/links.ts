// The dashboard's own addresses that more than one place builds, and the old ones that still
// lead somewhere. Pure, no DOM: the server's PWA manifest builds them too.

/** A bot's chat: the Talk page, in its chat view. */
export const chatHref = (bot: string): string => `/talk?bot=${encodeURIComponent(bot)}&mode=chat`

/** The view a Talk page address asks for (`?mode=`), or null: then the one this device last chose. */
export function talkModeOf(query: string): 'talk' | 'chat' | null {
  const m = new URLSearchParams(query).get('mode')
  return m === 'talk' || m === 'chat' ? m : null
}

const MOVED: Record<string, string> = { '/fleet': '/', '/agenda': '/schedules', '/grid': '/schedules/week' }

/** Where an address that is no longer a page goes now, or null. An installed home-screen shortcut
 *  or a bookmark keeps its address for good, so an old one is sent on, never dropped:
 *  - `/messages?bot=X`, the shortcuts' "Message X": X's chat.
 *  - `/fleet`, the old Home: Home.
 *  - `/agenda` and `/grid`, the old Schedule and Grid tabs: Schedules, as a list or as a week. */
export function movedTo(path: string, query: string): string | null {
  if (/^\/messages\/?$/.test(path)) {
    const bot = new URLSearchParams(query).get('bot')
    return bot ? chatHref(bot) : '/talk?mode=chat'
  }
  const to = MOVED[path.length > 1 ? path.replace(/\/+$/, '') : path]
  return to ? `${to}${query ? `?${query}` : ''}` : null
}
