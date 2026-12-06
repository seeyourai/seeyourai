// The See Your AI dashboard shell: wordmark, nav, routing. Where things are is nav.ts; a desktop
// gets a sidebar, a phone a bottom tab bar (except on a bot's page and Talk), with the same four places.
//
// NAMING: the product a human looks at is "See Your AI"; the command, the package and
// the repo are `seeyourai`, so text that tells someone what to RUN says seeyourai.

import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { navigate, usePathname } from './hooks.ts'
import { HomeView } from './views/HomeView.tsx'
import { AgendaView } from './views/AgendaView.tsx'
import { ScheduleDetailView } from './views/ScheduleDetailView.tsx'
import { ActivityView } from './views/ActivityView.tsx'
import { UsageView } from './views/UsageView.tsx'
import { CapacityView } from './views/CapacityView.tsx'
import { MachinesView } from './views/MachinesView.tsx'
import { TerminalView } from './views/TerminalView.tsx'
import { GridView } from './views/GridView.tsx'
import { InsightsView } from './views/InsightsView.tsx'
import { MailView } from './views/MailView.tsx'
import { TalkView } from './views/TalkView.tsx'
import { LinksView } from './views/LinksView.tsx'
import { SetupView } from './views/SetupView.tsx'
import { NewBotView } from './views/NewBotView.tsx'
import { MoreView } from './views/MoreView.tsx'
import { BotPage } from './views/BotPage.tsx'
import { AccessView } from './views/AccessView.tsx'
import { Link } from './components/bot-parts.tsx'
import { botTabHref, botTabOf, type BotTab } from './bot-tabs.ts'
import { movedTo } from './links.ts'
import { DESTS, pageAt, pageOf, showsTabbar, type Dest, type PageId } from './nav.ts'
import { api } from './api.ts'
import { isEmbed } from './embed.ts'

interface Route {
  /** `moved`: an old address, sent on to `to`. */
  kind: 'tab' | 'bot' | 'new' | 'setup' | 'moved' | 'schedule'
  /** The page (nav.ts PAGES). A bot's page and New bot are under Home. */
  tab: PageId
  to?: string
  /** No page has this address: Home is shown instead. */
  unknown?: true
  bot?: string
  /** A schedule's page: the schedule's name (its bot is `bot`). */
  schedule?: string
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
  // /schedules/<bot>/<name>: one schedule (links.ts scheduleHref). /schedules/week has one segment, so it stays a page.
  const sched = /^\/schedules\/([^/]+)\/([^/]+)\/?$/.exec(p)
  if (sched) return { kind: 'schedule', tab: 'schedules', bot: decodeURIComponent(sched[1]!), schedule: decodeURIComponent(sched[2]!) }
  // `made` = a bot made here a moment ago, whose start is being watched.
  if (/^\/new\/?$/.test(p)) return { kind: 'new', tab: 'home', bot: query.get('made') ?? undefined }
  if (/^\/setup\/?$/.test(p)) return { kind: 'setup', tab: 'setup', on: query.get('on') ?? undefined, model: query.get('model') ?? undefined, bot: query.get('bot') ?? undefined }
  const to = movedTo(p, rawQuery ?? '')
  if (to) return { kind: 'moved', tab: 'home', to }
  // Anything else is Home, marked `unknown`: dashboard-links.test.ts checks that no link in the
  // code leads to one. (Old pages, `/fleet` among them, were sent on by movedTo above.)
  const page = pageAt(p)
  return page ? { kind: 'tab', tab: page.id } : { kind: 'tab', tab: 'home', unknown: true }
}

/** A page's address: Home is `/`. */
export const tabHref = (id: PageId): string => pageOf(id).path

/** Which of the four places a route is under (lit in the sidebar and the tab bar). */
export const destOf = (route: Route): Dest => pageOf(route.tab).dest

/** The eye-in-rounded-square motif — the only mark that already existed. */
function Wordmark() {
  return (
    <Link className="wordmark" to="/">
      <span className="mark">
        <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M1.5 12S5 5 12 5s10.5 7 10.5 7-3.5 7-10.5 7S1.5 12 1.5 12Z" />
          <circle cx="12" cy="12" r="3.2" />
        </svg>
      </span>
      <span className="name">See Your AI</span>
      <span className="sub">your bots</span>
    </Link>
  )
}

// Where the phone's top bar says you are: the page, or the bot's name on its page.
function currentLabel(route: Route): string {
  if (route.kind === 'new') return 'New bot'
  if (route.kind === 'bot') return route.bot ?? 'Bot'
  if (route.kind === 'schedule') return route.schedule ?? 'Schedule'
  return pageOf(route.tab).label
}

/** The four places, as real links (cmd-click, new tab and Back all work): the sidebar on a
 *  desktop, the bottom tab bar on a phone. One of them shows at a time (styles.css). */
function DestLinks({ route, variant }: { route: Route; variant: 'side' | 'tabbar' }) {
  const lit = destOf(route)
  return (
    <>
      {DESTS.map(d => (
        <Link key={d.id} className={`${variant === 'side' ? 'nav-i' : 'tab-i'}${lit === d.id ? ' on' : ''}`} to={d.href} current={lit === d.id && route.kind === 'tab' && pageOf(route.tab).path === d.href}>
          <span className="ic" aria-hidden>{d.icon}</span>
          <span className="l">{d.label}</span>
        </Link>
      ))}
    </>
  )
}

/** Above a page, the way back to where it sits: More's pages say so; Schedules has List and Week; a schedule says which bot it is on. */
function PageHead({ route }: { route: Route }) {
  if (route.kind === 'schedule' && route.bot) {
    return (
      <nav className="page-crumb" aria-label="Breadcrumb">
        <Link to={tabHref('schedules')}>Schedules</Link>
        <span aria-hidden>›</span>
        <Link to={botTabHref(route.bot, 'schedules')}>{route.bot}</Link>
        <span aria-hidden>›</span>
        <span aria-current="page">{route.schedule}</span>
      </nav>
    )
  }
  if (route.kind === 'bot' || route.kind === 'new' || route.kind === 'moved') return null
  const page = pageOf(route.tab)
  if (page.dest === 'more' && page.id !== 'more') {
    return (
      <nav className="page-crumb" aria-label="Breadcrumb">
        <Link to={tabHref('more')}>More</Link>
        <span aria-hidden>›</span>
        <span aria-current="page">{page.label}</span>
      </nav>
    )
  }
  if (page.dest === 'schedules') {
    return (
      <nav className="view-switch" aria-label="Schedules as">
        {(['schedules', 'week'] as const).map(id => (
          <Link key={id} className={route.tab === id ? 'on' : ''} to={tabHref(id)} current={route.tab === id}>{id === 'week' ? 'Week' : 'List'}</Link>
        ))}
      </nav>
    )
  }
  return null
}

function SignOut({ onSignOut }: { onSignOut: () => void }) {
  return <button className="btn ghost slim nav-signout" onClick={onSignOut} title="Sign out of this shared device">🔒 Sign out</button>
}

export function App() {
  const pathname = usePathname()
  const route = useMemo(() => parseRoute(pathname), [pathname])
  // The canvas's frame (embed.ts): the page, with none of the dashboard's own chrome around it.
  const embed = isEmbed(pathname.split('?')[1] ?? '')

  // An old address: replace it (so Back skips it) before anything is drawn.
  useLayoutEffect(() => { if (route.kind === 'moved' && route.to) navigate(route.to, { replace: true }) }, [route])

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

  // A bot's page and Talk give the chat the whole screen: no bottom bar (nav.ts showsTabbar).
  const tabbar = showsTabbar(route)

  return (
    <div className={['shell', embed ? 'embed' : '', tabbar ? '' : 'no-tabbar'].filter(Boolean).join(' ')}>
      <aside className="side">
        <Wordmark />
        <nav className="side-nav" aria-label="Primary">
          <DestLinks route={route} variant="side" />
        </nav>
        <span className="spacer" />
        {signOut && <SignOut onSignOut={signOut} />}
      </aside>

      <div className="app">
        <div className="topbar">
          <Wordmark />
          <span className="nav-current">· {currentLabel(route)}</span>
          <span className="spacer" />
          {signOut && <SignOut onSignOut={signOut} />}
        </div>

        <PageHead route={route} />

        {route.kind === 'bot' && route.bot
          ? <BotPage bot={route.bot} tab={route.botTab ?? 'chat'} initialPath={route.path ?? ''} />
          : route.kind === 'schedule' && route.bot && route.schedule ? <ScheduleDetailView key={`${route.bot}/${route.schedule}`} bot={route.bot} name={route.schedule} />
          : route.kind === 'new' ? <NewBotView made={route.bot} />
          : route.kind === 'setup' ? <SetupView on={route.on} model={route.model} bot={route.bot} />
          : route.kind === 'moved' ? null
          : <TabView tab={route.tab} />}

        <footer>
          See Your AI — a live view of <code>seeyourai</code> on this machine. The page renders
          what the CLI reports; <code>seeyourai schedules</code> shows the same data in a terminal.
        </footer>
      </div>

      {tabbar && (
        <nav className="tabbar" aria-label="Primary">
          <DestLinks route={route} variant="tabbar" />
        </nav>
      )}
    </div>
  )
}

function TabView({ tab }: { tab: PageId }) {
  switch (tab) {
    case 'talk': return <TalkView />
    case 'activity': return <ActivityView />
    case 'schedules': return <AgendaView />
    case 'week': return <GridView />
    case 'more': return <MoreView />
    case 'machines': return <MachinesView />
    case 'usage': return <UsageView />
    case 'capacity': return <CapacityView />
    case 'access': return <AccessView />
    case 'links': return <LinksView />
    case 'mail': return <MailView />
    case 'insights': return <InsightsView />
    case 'terminal': return <TerminalView />
    case 'setup': return <SetupView />
    case 'home': return <HomeView />
  }
}
