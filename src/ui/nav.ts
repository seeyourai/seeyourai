// The dashboard's navigation: four places to go (Bots, Activity, Schedules, More), every page and
// the place it sits under, and what More lists. The sidebar (desktop), the menu in the phone's top
// header, the More page and the router all read these tables, so a page is added in one place.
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

/** The way back from a page that sits under Home: a bot's page, Talk and New bot. The layout draws
 *  it above the page, so those pages do not each carry a copy. Null where there is none.
 *  Takes the route's `kind` and `tab` as App.tsx's parseRoute gives them. */
export function backLink(route: { kind: string; tab: string }): { label: string; to: string } | null {
  const under = route.kind === 'bot' || route.kind === 'new' || (route.kind === 'tab' && route.tab === 'talk')
  return under ? { label: '← all bots', to: '/' } : null
}

/** One row of the phone's menu. */
export interface MenuItem {
  /** A place's id (`bots`, `activity`, `schedules`, `more`) or, under More, a page's id. Badges are keyed by it. */
  id: string
  label: string
  icon: string
  href: string
  /** `page`: this is the page shown. `location`: the page shown is under it (a bot's page is under Bots). */
  current: false | 'page' | 'location'
  /** A count to show on the row (0 = none). */
  badge: number
  /** 0: one of the places. 1: a page listed under More. */
  level: 0 | 1
}

/**
 * What the menu in the phone's header lists, in order, for the page being shown: Bots, Activity,
 * Schedules, then More and every page More lists. `badges` are counts by item id; there are none
 * today (the bottom bar the menu replaced showed none), and a count given here shows on its row
 * and, summed (menuBadge), on the menu button, so nothing a row carries is hidden behind the closed menu.
 * Takes the route's `kind` and `tab` as App.tsx's parseRoute gives them.
 */
export function menuItems(route: { kind: string; tab: PageId }, badges: Readonly<Record<string, number>> = {}): MenuItem[] {
  const shown = pageOf(route.tab)
  // A route that is a page of its own (not a bot's page, New bot, ...) is exactly that page; Setup's is routed apart for its query.
  const exact = (href: string) => (route.kind === 'tab' || route.kind === 'setup') && shown.path === href
  const place = (d: (typeof DESTS)[number]): MenuItem => ({
    id: d.id, label: d.label, icon: d.icon, href: d.href, level: 0, badge: badges[d.id] ?? 0,
    current: exact(d.href) ? 'page' : shown.dest === d.id ? 'location' : false,
  })
  const [bots, activity, schedules, more] = DESTS.map(place) as [MenuItem, MenuItem, MenuItem, MenuItem]
  const listed: MenuItem[] = MORE_ITEMS.map(m => {
    const p = pageOf(m.page)
    return { id: p.id, label: p.label, icon: m.icon, href: p.path, level: 1, badge: badges[p.id] ?? 0, current: exact(p.path) ? 'page' : false }
  })
  return [bots, activity, schedules, more, ...listed]
}

/** What the menu button shows: the counts of every row, together (0 = nothing). */
export const menuBadge = (items: readonly MenuItem[]): number => items.reduce((n, i) => n + i.badge, 0)

/** A count as it is written on a badge: "99+" past 99. */
export const badgeText = (n: number): string => (n > 99 ? '99+' : String(n))
