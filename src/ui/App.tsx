// The See Your AI dashboard shell: wordmark, nav, routing.
//
// NAMING: the product a human looks at is "See Your AI"; the command, the package and
// the repo are `seeyourai`, so text that tells someone what to RUN says seeyourai.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { navigate, usePathname } from './hooks.ts'
import { HomeView } from './views/HomeView.tsx'
import { AgendaView } from './views/AgendaView.tsx'
import { ActivityView } from './views/ActivityView.tsx'
import { UsageView } from './views/UsageView.tsx'
import { MachinesView } from './views/MachinesView.tsx'
import { TerminalView } from './views/TerminalView.tsx'
import { GridView } from './views/GridView.tsx'
import { InsightsView } from './views/InsightsView.tsx'
import { MailView } from './views/MailView.tsx'
import { TalkView } from './views/TalkView.tsx'
import { SetupView } from './views/SetupView.tsx'
import { NewBotView } from './views/NewBotView.tsx'
import { BotPage } from './views/BotPage.tsx'
import { botTabOf, type BotTab } from './bot-tabs.ts'
import { AccessView } from './views/AccessView.tsx'
import { api } from './api.ts'
import { movedTo } from './links.ts'

const TABS = [
  // Home: your bots, as a list of conversations. Its address is `/` (`/fleet` still opens it).
  { id: 'home', label: 'Bots' },
  { id: 'mail', label: 'Bot Mail' },
  { id: 'talk', label: 'Talk' },
  { id: 'insights', label: 'Insights' },
  { id: 'agenda', label: 'Schedule' },
  { id: 'grid', label: 'Grid' },
  { id: 'activity', label: 'Activity' },
  { id: 'usage', label: 'Usage' },
  { id: 'machines', label: 'Machines' },
  { id: 'terminal', label: 'Terminal' },
  { id: 'access', label: 'Access' },
] as const

type TabId = (typeof TABS)[number]['id']

interface Route {
  /** `moved`: an old address, sent on to `to`. */
  kind: 'tab' | 'bot' | 'new' | 'setup' | 'moved'
  tab: TabId
  to?: string
  /** No page has this address: Fleet is shown instead. */
  unknown?: true
  bot?: string
  /** A bot's page: which of its tabs (bot-tabs.ts). */
  botTab?: BotTab
  path?: string
  /** Setup: what was chosen. Whether it is done is read off the machine. */
  on?: string
  model?: string
}

export function parseRoute(pathname: string): Route {
  const [rawPath, rawQuery] = pathname.split('?')
  const p = rawPath || '/'
  const query = new URLSearchParams(rawQuery ?? '')

  const bot = /^\/bot\/([^/]+)(?:\/([^/]+))?\/?$/.exec(p)
  if (bot?.[1]) {
    const path = query.get('path') ?? ''
    return { kind: 'bot', tab: 'home', bot: decodeURIComponent(bot[1]), botTab: botTabOf(bot[2], path), path }
  }
  // `made` = a bot made here a moment ago, whose start is being watched.
  if (/^\/new\/?$/.test(p)) return { kind: 'new', tab: 'home', bot: query.get('made') ?? undefined }
  if (/^\/setup\/?$/.test(p)) return { kind: 'setup', tab: 'home', on: query.get('on') ?? undefined, model: query.get('model') ?? undefined, bot: query.get('bot') ?? undefined }
  const to = movedTo(p, rawQuery ?? '')
  if (to) return { kind: 'moved', tab: 'home', to }
  const raw = p.replace(/^\//, '')
  const tab = raw as TabId
  const known = TABS.some(t => t.id === tab)
  // Anything else, `/fleet` (the old Home) included, is Home. Only an address that was never a
  // page is `unknown` (dashboard-links.test.ts checks no link in the code leads to one).
  if (known) return { kind: 'tab', tab }
  return raw === '' || raw === 'fleet' ? { kind: 'tab', tab: 'home' } : { kind: 'tab', tab: 'home', unknown: true }
}

/** A tab's address: Home is `/`. */
export const tabHref = (id: TabId): string => (id === 'home' ? '/' : `/${id}`)

/** The eye-in-rounded-square motif — the only mark that already existed. */
function Wordmark() {
  return (
    <a className="wordmark" href="/" onClick={e => { e.preventDefault(); navigate('/') }}>
      <span className="mark">
        <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M1.5 12S5 5 12 5s10.5 7 10.5 7-3.5 7-10.5 7S1.5 12 1.5 12Z" />
          <circle cx="12" cy="12" r="3.2" />
        </svg>
      </span>
      <span className="name">See Your AI</span>
      <span className="sub">your bots</span>
    </a>
  )
}

// Where the header says you are — the active tab's label, or the bot's name on a
// detail page. Shown in the collapsed mobile bar so the current view is always
// legible without opening the menu.
function currentLabel(route: Route): string {
  if (route.kind === 'new') return 'New bot'
  if (route.kind === 'setup') return 'Setup'
  if (route.kind === 'bot') return route.bot ?? 'Bot'
  return TABS.find(t => t.id === route.tab)?.label ?? 'See Your AI'
}

// The navigation destinations, as real links so cmd-click / new-tab / the back
// button all keep working. Used by both the desktop bar and the mobile drawer.
function NavLinks({ route, onNavigate, variant, onSignOut }: {
  route: Route
  onNavigate: () => void
  variant: 'bar' | 'drawer'
  /** Set on a short sign-in device: hand it back signed out. */
  onSignOut?: (() => void) | null
}) {
  return (
    <>
      {onSignOut && (
        <button key="signout" className={variant === 'bar' ? 'nav-signout' : 'item nav-signout'} onClick={onSignOut} title="Sign out of this shared device">
          🔒 Sign out
        </button>
      )}
      {TABS.map(t => {
        const active = route.kind === 'tab' && route.tab === t.id
        const href = tabHref(t.id)
        const onClick = (e: MouseEvent) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
          e.preventDefault()
          navigate(href)
          onNavigate()
        }
        return variant === 'bar' ? (
          <button key={t.id} className={active ? 'on' : ''} onClick={onClick}>{t.label}</button>
        ) : (
          <a key={t.id} className={`item ${active ? 'on' : ''}`} href={href} onClick={onClick} aria-current={active ? 'page' : undefined}>
            {t.label}
          </a>
        )
      })}
    </>
  )
}

export function App() {
  const pathname = usePathname()
  const route = useMemo(() => parseRoute(pathname), [pathname])
  const [menuOpen, setMenuOpen] = useState(false)
  const drawerRef = useRef<HTMLDivElement | null>(null)

  // Escape closes the drawer; when it opens, move focus into it (the close
  // button), so keyboard and screen-reader users land inside the menu.
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('keydown', onKey)
    const first = drawerRef.current?.querySelector<HTMLElement>('button, a')
    first?.focus()
    return () => document.removeEventListener('keydown', onKey)
  }, [menuOpen])

  // An old address: replace it (so Back skips it) before anything is drawn.
  useLayoutEffect(() => { if (route.kind === 'moved' && route.to) navigate(route.to, { replace: true }) }, [route])

  // A route change (from anywhere) closes the drawer.
  useEffect(() => { setMenuOpen(false) }, [pathname])

  // On a shared (short sign-in) device, the signed-in person gets a Sign out
  // button: it ends the 2-hour session at once and goes back to /login.
  const [sharedDevice, setSharedDevice] = useState(false)
  useEffect(() => {
    let live = true
    api.authState()
      .then(s => { if (live) setSharedDevice(!!(s && s.shortSignIn && s.authenticated)) })
      .catch(() => { /* no button; nothing else depends on it */ })
    return () => { live = false }
  }, [])
  const signOut = sharedDevice
    ? () => {
      api.logout().catch(() => {}).finally(() => { try { window.location.href = '/login' } catch { /* */ } })
    }
    : null

  return (
    <div className="app">
      <div className="topbar">
        <button
          className="hamburger"
          aria-label="Open navigation"
          aria-expanded={menuOpen}
          aria-controls="nav-drawer"
          onClick={() => setMenuOpen(true)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M3 6h18M3 12h18M3 18h18" />
          </svg>
        </button>
        <Wordmark />
        <span className="nav-current">· {currentLabel(route)}</span>
        <nav className="nav" aria-label="Primary">
          <NavLinks route={route} onNavigate={() => {}} variant="bar" onSignOut={signOut} />
        </nav>
        <span className="spacer" />
      </div>

      {menuOpen && (
        <div className="drawer-scrim" onClick={() => setMenuOpen(false)}>
          <nav
            id="nav-drawer"
            ref={drawerRef}
            className="drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            onClick={e => e.stopPropagation()}
          >
            <div className="drawer-head">
              <span className="wordmark"><span className="name">See Your AI</span></span>
              <button className="close" aria-label="Close navigation" onClick={() => setMenuOpen(false)}>×</button>
            </div>
            <NavLinks route={route} onNavigate={() => setMenuOpen(false)} variant="drawer" onSignOut={signOut} />
          </nav>
        </div>
      )}

      {route.kind === 'bot' && route.bot
        ? <BotPage bot={route.bot} tab={route.botTab ?? 'chat'} initialPath={route.path ?? ''} />
        : route.kind === 'new' ? <NewBotView made={route.bot} />
        : route.kind === 'setup' ? <SetupView on={route.on} model={route.model} bot={route.bot} />
        : route.kind === 'moved' ? null
        : route.tab === 'home' ? <HomeView />
          : route.tab === 'mail' ? <MailView />
          : route.tab === 'talk' ? <TalkView />
          : route.tab === 'insights' ? <InsightsView />
            : route.tab === 'agenda' ? <AgendaView />
            : route.tab === 'grid' ? <GridView />
              : route.tab === 'activity' ? <ActivityView />
              : route.tab === 'machines' ? <MachinesView />
                : route.tab === 'terminal' ? <TerminalView />
                  : route.tab === 'access' ? <AccessView />
                    : <UsageView />}

      <footer>
        See Your AI — a live view of <code>seeyourai</code> on this machine. The page renders
        what the CLI reports; <code>seeyourai schedules</code> shows the same data in a terminal.
      </footer>
    </div>
  )
}
