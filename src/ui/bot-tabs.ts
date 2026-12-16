// A bot's page has tabs, and the tab is in the address, so each can be linked, bookmarked and
// gone back to: /bot/<name> is Chat, /bot/<name>/<tab> the others. What is open in a tab rides
// along in the query: the file browser's folder as ?path= (Memory). A card has a page of its own,
// /bot/<name>/task/<id> (taskHref); an old `?task=` address on the Board is sent there (App.tsx).
// Pure and import-free, so the tests compile it.

export const BOT_TABS = [
  { id: 'chat', label: 'Chat' },
  { id: 'board', label: 'Board' },
  { id: 'activity', label: 'Activity' },
  { id: 'history', label: 'History' },
  { id: 'schedules', label: 'Schedules' },
  { id: 'memory', label: 'Memory & learning' },
  { id: 'package', label: 'Package' },
  { id: 'about', label: 'About' },
  { id: 'rules', label: 'Rules' },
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

export const botTerminalHref = (bot: string): string => `/terminal?bot=${encodeURIComponent(bot)}`

export type BoardViewId = 'board' | 'timeline'

export function boardViewOf(address: string): BoardViewId {
  const query = address.split('#')[0]?.split('?')[1]
  return new URLSearchParams(query).get('view') === 'timeline' ? 'timeline' : 'board'
}

export function boardViewHref(bot: string, view: BoardViewId): string {
  const base = botTabHref(bot, 'board')
  return view === 'timeline' ? `${base}?view=timeline` : base
}

/** The task an old Board address names (`?task=`, decoded), or '' when it names none. */
export function boardTaskOf(address: string): string {
  const q = address.split('?')[1] ?? ''
  return new URLSearchParams(q.split('#')[0]).get(TASK_PARAM) ?? ''
}

// ---------------------------------------------------------------- a bot on another computer

/**
 * The tabs a bot on another computer (`bot@host`) has on THIS dashboard: the ones whose data
 * this computer can fetch from that one for the browser. Turned on one at a time, as each gets a
 * route through this computer (the browser never calls the other computer itself). The rest are
 * left out of the tab bar; an address that names one gets remoteTabNote's line.
 * Board, Activity and Schedules are read-only here (remote-chat-proxy.ts reads): every change
 * is made on that computer's own dashboard. Memory and Settings stay there.
 */
export const REMOTE_TABS: readonly BotTab[] = ['chat', 'board', 'activity', 'schedules']

/** The tab bar of a bot on another computer. */
export const remoteTabs = (): (typeof BOT_TABS)[number][] => BOT_TABS.filter(t => REMOTE_TABS.includes(t.id))

/** The line a tab that cannot be shown for a bot on another computer gets instead; null when it can. */
export function remoteTabNote(bot: string, host: string, tab: BotTab): string | null {
  return REMOTE_TABS.includes(tab) ? null : `This part of ${bot} lives on ${host}. Showing it here is coming.`
}

/** `bot@host` as its two halves; null for a bot on this computer. */
export function remoteParts(address: string): { bot: string; host: string } | null {
  const at = address.indexOf('@')
  if (at <= 0 || at === address.length - 1) return null
  return { bot: address.slice(0, at), host: address.slice(at + 1) }
}

/**
 * Whether a bot on another computer can be shown at all, from this computer's bot list: `null`
 * while the list is being read or when it can, else the plain line to show instead.
 */
export function remoteReachNote(host: string, listed: boolean, entry: { remote?: { reachable: boolean } } | undefined): string | null {
  if (!listed) return null
  if (!entry) return `This computer does not know ${host}.`
  return entry.remote && entry.remote.reachable === false ? `${host} is not answering.` : null
}
