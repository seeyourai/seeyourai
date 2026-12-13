// The dashboard's navigation: the places to go (Bots, Unread, Activity, Schedules), every page and
// the place it sits under, and an "Other" section listing the rest, each at the same level as the places.
// The sidebar (desktop), the menu in the phone's top header and the router all read these tables, so a
// page is added in one place.
// Pure and import-free, so the tests compile it.

/** What a page sits under: one of the three places, or the Other section. */
export type Dest = 'bots' | 'unread' | 'activity' | 'schedules' | 'other'

export const DESTS: readonly { id: Dest; label: string; icon: string; href: string }[] = [
  { id: 'bots', label: 'Agents', icon: '💬', href: '/' },
  { id: 'unread', label: 'Unread', icon: '🔔', href: '/unread' },
  { id: 'activity', label: 'Activity', icon: '🕘', href: '/activity' },
  { id: 'schedules', label: 'Schedules', icon: '⏰', href: '/schedules' },
]

/** Every page with an address of its own (a bot's page and New bot are routed apart), and what
 *  it sits under. An old address is not here: links.ts `movedTo` sends it on. */
export const PAGES = [
  { id: 'home', path: '/', label: 'Agents', dest: 'bots' },
  { id: 'talk', path: '/talk', label: 'Talk', dest: 'bots' },
  { id: 'unread', path: '/unread', label: 'Unread', dest: 'unread' },
  { id: 'activity', path: '/activity', label: 'Activity', dest: 'activity' },
  { id: 'schedules', path: '/schedules', label: 'Schedules', dest: 'schedules' },
  { id: 'notifications', path: '/notifications', label: 'Notifications', dest: 'other' },
  { id: 'machines', path: '/machines', label: 'Computers', dest: 'other' },
  { id: 'usage', path: '/usage', label: 'Usage', dest: 'other' },
  { id: 'access', path: '/access', label: 'Sign-in & devices', dest: 'other' },
  { id: 'about-you', path: '/about-you', label: 'About you', dest: 'other' },
  { id: 'agent-settings', path: '/agent-settings', label: 'Agent settings', dest: 'other' },
  { id: 'boards', path: '/boards', label: 'Boards', dest: 'other' },
  { id: 'links', path: '/links', label: 'Links', dest: 'other' },
  { id: 'terminal', path: '/terminal', label: 'Terminal', dest: 'other' },
  { id: 'appearance', path: '/appearance', label: 'Appearance', dest: 'other' },
  { id: 'setup', path: '/setup', label: 'Set up this computer', dest: 'other' },
] as const satisfies readonly { id: string; path: string; label: string; dest: Dest }[]

export type PageId = (typeof PAGES)[number]['id']

export const pageOf = (id: PageId) => PAGES.find(p => p.id === id)!

/** The page at an address's path (no query), or undefined. */
export function pageAt(path: string): (typeof PAGES)[number] | undefined {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path
  return PAGES.find(x => x.path === p)
}

/** What the Other section lists, in order (a finite set): each page with one plain line on what it is for. */
export const OTHER_ITEMS: readonly { page: PageId; icon: string; blurb: string }[] = [
  { page: 'notifications', icon: '🔔', blurb: 'Message alerts on this device, and which agents notify you' },
  { page: 'boards', icon: '📋', blurb: 'The overview of the work: every board and its cards' },
  { page: 'machines', icon: '🖥️', blurb: 'Every computer and worker: what runs there, and how it is doing' },
  { page: 'usage', icon: '📊', blurb: 'What your agents cost, the workers they run, and your plan limits' },
  { page: 'access', icon: '🔐', blurb: 'Who can open this dashboard, and the devices you let in' },
  { page: 'about-you', icon: '🙋', blurb: 'What your agents should know about you' },
  { page: 'agent-settings', icon: '🤖', blurb: 'Defaults for every agent, their messages, mail and brain folder' },
  { page: 'links', icon: '🔗', blurb: 'What your agents serve, on this computer and the others' },
  { page: 'terminal', icon: '⌨️', blurb: "Type into an agent's live session" },
  { page: 'appearance', icon: '🌗', blurb: 'Light or dark, on this browser' },
  { page: 'setup', icon: '🧰', blurb: 'Step by step: the checks, the Claude login, a first agent' },
]

/** One row of the menu. */
export interface MenuItem {
  /** A place's id (`bots`, `activity`, `schedules`) or an Other page's id. Badges are keyed by it. */
  id: string
  label: string
  icon: string
  href: string
  /** `page`: this is the page shown. `location`: the page shown is under it (a bot's page is under Bots). */
  current: false | 'page' | 'location'
  /** A count to show on the row (0 = none). */
  badge: number
  /** `places`: Bots, Unread, Activity, Schedules. `other`: the rows under the "Other" label. All rows are at one level. */
  group: 'places' | 'other'
}

/** The plain label above the Other rows. */
export const OTHER_LABEL = 'Other'

/**
 * What the menu lists, in order, for the page being shown: Bots, Unread, Activity, Schedules, then every
 * page of the Other section, all at the same level (the label "Other" is drawn by the menu, between
 * the two groups). `badges` are counts by item id; a count given here shows on its row
 * and, summed (menuBadge), on the menu button, so nothing a row carries is hidden behind the closed menu.
 * Takes the route's `kind` and `tab` as App.tsx's parseRoute gives them.
 */
export function menuItems(route: { kind: string; tab: PageId }, badges: Readonly<Record<string, number>> = {}): MenuItem[] {
  const shown = pageOf(route.tab)
  // A route that is a page of its own (not a bot's page, New bot, ...) is exact; Setup's is routed apart for its query.
  const exact = (href: string) => (route.kind === 'tab' || route.kind === 'setup') && shown.path === href
  const places: MenuItem[] = DESTS.map(d => ({
    id: d.id, label: d.label, icon: d.icon, href: d.href, group: 'places', badge: badges[d.id] ?? 0,
    current: exact(d.href) ? 'page' : shown.dest === d.id ? 'location' : false,
  }))
  const other: MenuItem[] = OTHER_ITEMS.map(m => {
    const p = pageOf(m.page)
    return { id: p.id, label: p.label, icon: m.icon, href: p.path, group: 'other', badge: badges[p.id] ?? 0, current: exact(p.path) ? 'page' : false }
  })
  return [...places, ...other]
}

/** What the menu button shows: the counts of every row, together (0 = nothing). */
export const menuBadge = (items: readonly MenuItem[]): number => items.reduce((n, i) => n + i.badge, 0)

/** A count as it is written on a badge: "99+" past 99. */
export const badgeText = (n: number): string => (n > 99 ? '99+' : String(n))
