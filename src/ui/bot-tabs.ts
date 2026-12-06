// A bot's page has tabs, and the tab is in the address, so each can be linked, bookmarked and
// gone back to: /bot/<name> is Chat, /bot/<name>/<tab> the others. What is open in a tab rides
// along in the query: the file browser's folder as ?path= (Memory), a card's details as ?task=
// (Board). Pure and import-free, so the tests compile it.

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

/** The query parameter that names the card open on a Board. */
export const TASK_PARAM = 'task'

/**
 * The address of a bot's tab. `open` is what is open in it: the file browser's folder on Memory,
 * a task's id on Board (it is encoded, so an id with a dot or a slash survives); other tabs have
 * nothing to open and drop it.
 */
export function botTabHref(bot: string, tab: BotTab, open = ''): string {
  const base = `/bot/${encodeURIComponent(bot)}${tab === 'chat' ? '' : `/${tab}`}`
  if (!open) return base
  if (tab === 'memory') return `${base}?path=${encodeURIComponent(open)}`
  if (tab === 'board') return `${base}?${TASK_PARAM}=${encodeURIComponent(open)}`
  return base
}

/** The task a Board address names (`?task=`, decoded), or '' when it names none. */
export function boardTaskOf(address: string): string {
  const q = address.split('?')[1] ?? ''
  return new URLSearchParams(q.split('#')[0]).get(TASK_PARAM) ?? ''
}
