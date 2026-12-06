// A bot's page has tabs, and the tab is in the address, so each can be linked, bookmarked and
// gone back to: /bot/<name> is Chat, /bot/<name>/<tab> the others. The file browser's folder
// rides along as ?path= (on Memory). Pure and import-free, so the tests compile it.

export const BOT_TABS = [
  { id: 'chat', label: 'Chat' },
  { id: 'board', label: 'Board' },
  { id: 'activity', label: 'Activity' },
  { id: 'schedules', label: 'Schedules' },
  { id: 'memory', label: 'Memory' },
  { id: 'settings', label: 'Settings' },
] as const

export type BotTab = (typeof BOT_TABS)[number]['id']

/**
 * The tab an address names. No tab is Chat, except an old file link (`/bot/<name>?path=…`, from
 * before the tabs), which opens where the files are now. An unknown tab is Chat too.
 */
export function botTabOf(segment: string | undefined, path: string): BotTab {
  const known = BOT_TABS.find(t => t.id === segment)
  if (known) return known.id
  return !segment && path ? 'memory' : 'chat'
}

/** The address of a bot's tab (and, on Memory, the folder open in its file browser). */
export function botTabHref(bot: string, tab: BotTab, path = ''): string {
  const base = `/bot/${encodeURIComponent(bot)}${tab === 'chat' ? '' : `/${tab}`}`
  return tab === 'memory' && path ? `${base}?path=${encodeURIComponent(path)}` : base
}
