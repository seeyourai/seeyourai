// A bot's page has tabs, and the tab is in the address, so each can be linked, bookmarked and
// gone back to: /bot/<name> is Chat, /bot/<name>/<tab> the others. What is open in a tab rides
// along in the query: the file browser's folder as ?path= (Memory). A card has a page of its own,
// /bot/<name>/task/<id> (taskHref); an old `?task=` address on the Board is sent there (App.tsx).
// Pure and import-free, so the tests compile it.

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

/** The query parameter that named the card open on a Board, before a card had a page of its own: only read, to send an old link on. */
export const TASK_PARAM = 'task'

/** The page of one card: where every link to a card goes. The id is encoded, so one with a dot or a slash survives. */
export const taskHref = (bot: string, id: string): string => `/bot/${encodeURIComponent(bot)}/task/${encodeURIComponent(id)}`

/**
 * The address of a bot's tab. `open` is what is open in it: the file browser's folder on Memory;
 * other tabs have nothing to open and drop it (a card is taskHref's).
 */
export function botTabHref(bot: string, tab: BotTab, open = ''): string {
  const base = `/bot/${encodeURIComponent(bot)}${tab === 'chat' ? '' : `/${tab}`}`
  if (!open) return base
  if (tab === 'memory') return `${base}?path=${encodeURIComponent(open)}`
  return base
}

/** The task an old Board address names (`?task=`, decoded), or '' when it names none. */
export function boardTaskOf(address: string): string {
  const q = address.split('?')[1] ?? ''
  return new URLSearchParams(q.split('#')[0]).get(TASK_PARAM) ?? ''
}
