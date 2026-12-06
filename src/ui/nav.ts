// The dashboard's navigation: four places to go (Bots, Activity, Schedules, More), every page and
// the place it sits under, and what More lists. The sidebar (desktop), the bottom tab bar (phone),
// the More page and the router all read these tables, so a page is added in one place.
// Pure and import-free, so the tests compile it.

/** The four places the navigation offers. */
export type Dest = 'bots' | 'activity' | 'schedules' | 'more'

export const DESTS: readonly { id: Dest; label: string; icon: string; href: string }[] = [
  { id: 'bots', label: 'Bots', icon: '💬', href: '/' },
  { id: 'activity', label: 'Activity', icon: '🕘', href: '/activity' },
  { id: 'schedules', label: 'Schedules', icon: '⏰', href: '/schedules' },
  { id: 'more', label: 'More', icon: '⋯', href: '/more' },
]

/** Every page with an address of its own (a bot's page and New bot are routed apart), and which
 *  of the four it sits under. An old address is not here: links.ts `movedTo` sends it on. */
export const PAGES = [
  { id: 'home', path: '/', label: 'Bots', dest: 'bots' },
  { id: 'talk', path: '/talk', label: 'Talk', dest: 'bots' },
  { id: 'activity', path: '/activity', label: 'Activity', dest: 'activity' },
  { id: 'schedules', path: '/schedules', label: 'Schedules', dest: 'schedules' },
  { id: 'week', path: '/schedules/week', label: 'Week', dest: 'schedules' },
  { id: 'more', path: '/more', label: 'More', dest: 'more' },
  { id: 'machines', path: '/machines', label: 'Computers', dest: 'more' },
  { id: 'usage', path: '/usage', label: 'Usage', dest: 'more' },
  { id: 'capacity', path: '/capacity', label: 'Capacity', dest: 'more' },
  { id: 'access', path: '/access', label: 'Sign-in & devices', dest: 'more' },
  { id: 'links', path: '/links', label: 'Links', dest: 'more' },
  { id: 'mail', path: '/mail', label: 'Bot Mail', dest: 'more' },
  { id: 'insights', path: '/insights', label: 'Tool calls', dest: 'more' },
  { id: 'terminal', path: '/terminal', label: 'Terminal', dest: 'more' },
  { id: 'setup', path: '/setup', label: 'Set up this computer', dest: 'more' },
] as const satisfies readonly { id: string; path: string; label: string; dest: Dest }[]

export type PageId = (typeof PAGES)[number]['id']

export const pageOf = (id: PageId) => PAGES.find(p => p.id === id)!

/** The page at an address's path (no query), or undefined. */
export function pageAt(path: string): (typeof PAGES)[number] | undefined {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path
  return PAGES.find(x => x.path === p)
}

/** What More lists, in order: each page with one plain line on what it is for. */
export const MORE_ITEMS: readonly { page: PageId; icon: string; blurb: string }[] = [
  { page: 'machines', icon: '🖥️', blurb: 'This computer and the others on your network, and updates' },
  { page: 'usage', icon: '📊', blurb: 'What your bots cost, by day and by bot' },
  { page: 'capacity', icon: '🧮', blurb: 'Agents and sub-agents by model and depth, beside the plan meter' },
  { page: 'access', icon: '🔐', blurb: 'Who can open this dashboard, and the devices you let in' },
  { page: 'links', icon: '🔗', blurb: 'What your bots serve, on this computer and the others' },
  { page: 'mail', icon: '✉️', blurb: 'Write to a bot, and read what your bots send each other' },
  { page: 'insights', icon: '🔧', blurb: 'Every tool a bot used, for when something went wrong' },
  { page: 'terminal', icon: '⌨️', blurb: "Type into a bot's live session" },
  { page: 'setup', icon: '🧰', blurb: 'Step by step: the checks, the Claude login, a first bot' },
]

/** Whether the phone's bottom tab bar is drawn on a route. A bot's own page (every tab of it) and
 *  the Talk page give the chat the whole screen: they have their own way out ("← all bots"), so
 *  the bar steps aside. Every other page keeps it. Takes the route's `kind` and `tab` as
 *  App.tsx's parseRoute gives them. */
export function showsTabbar(route: { kind: string; tab: string }): boolean {
  if (route.kind === 'bot') return false
  return !(route.kind === 'tab' && route.tab === 'talk')
}
