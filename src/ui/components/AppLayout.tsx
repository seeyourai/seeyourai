// The one layout every dashboard page is drawn inside: on a desktop the sidebar, on a phone a header
// (the brand, where you are, the Menu button), then what sits above the page (More's
// crumb, Schedules' List/Week), and the page itself. App.tsx picks the page and hands it
// in as `children`; no page draws navigation of its own. Where things are is nav.ts.
//
// NAMING: the product a human looks at is "See Your AI"; the command, the package and
// the repo are `seeyourai`, so text that tells someone what to RUN says seeyourai.

import type { ReactNode } from 'react'
import type { Route } from '../App.tsx'
import { botTabHref } from '../bot-tabs.ts'
import { DESTS, pageOf, type Dest } from '../nav.ts'
import { Link } from './bot-parts.tsx'
import { NavMenu } from './NavMenu.tsx'
import { OpenInAppBar } from './OpenInApp.tsx'

/** Which of the four places a route is under (lit in the sidebar and the menu). */
const destOf = (route: Route): Dest => pageOf(route.tab).dest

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

// Where the header says you are: the page, or the bot's name on its page.
function currentLabel(route: Route): string {
  if (route.kind === 'new') return 'New bot'
  if (route.kind === 'bot') return route.bot ?? 'Bot'
  if (route.kind === 'task') return route.task ?? 'Card'
  if (route.kind === 'schedule') return route.schedule ?? 'Schedule'
  return pageOf(route.tab).label
}

/** The four places as real links (cmd-click, new tab and Back all work), down the sidebar of a desktop.
 *  A phone has the same places in the Menu (NavMenu.tsx); styles.css shows one of the two. */
function SideLinks({ route }: { route: Route }) {
  const lit = destOf(route)
  return (
    <>
      {DESTS.map(d => (
        <Link key={d.id} className={`nav-i${lit === d.id ? ' on' : ''}`} to={d.href} current={lit === d.id && route.kind === 'tab' && pageOf(route.tab).path === d.href}>
          <span className="ic" aria-hidden>{d.icon}</span>
          <span className="l">{d.label}</span>
        </Link>
      ))}
    </>
  )
}

/** Above a page: More's pages say where they sit; Schedules has List and Week; a schedule says which
 *  bot it is on. (The way back to Bots is the Menu and the wordmark; there is no "all bots" link.) */
function PageHead({ route }: { route: Route }) {
  if (route.kind === 'schedule' && route.bot) {
    return (
      <nav className="page-crumb" aria-label="Breadcrumb">
        <Link to={pageOf('schedules').path}>Schedules</Link>
        <span aria-hidden>›</span>
        <Link to={botTabHref(route.bot, 'schedules')}>{route.bot}</Link>
        <span aria-hidden>›</span>
        <span aria-current="page">{route.schedule}</span>
      </nav>
    )
  }
  if (route.kind === 'bot' || route.kind === 'task' || route.kind === 'new' || route.kind === 'moved') return null
  const page = pageOf(route.tab)
  if (page.dest === 'more' && page.id !== 'more') {
    return (
      <nav className="page-crumb" aria-label="Breadcrumb">
        <Link to={pageOf('more').path}>More</Link>
        <span aria-hidden>›</span>
        <span aria-current="page">{page.label}</span>
      </nav>
    )
  }
  if (page.dest === 'schedules') {
    return (
      <nav className="view-switch" aria-label="Schedules as">
        {(['schedules', 'week'] as const).map(id => (
          <Link key={id} className={route.tab === id ? 'on' : ''} to={pageOf(id).path} current={route.tab === id}>{id === 'week' ? 'Week' : 'List'}</Link>
        ))}
      </nav>
    )
  }
  return null
}

function SignOut({ onSignOut }: { onSignOut: () => void }) {
  return <button className="btn ghost slim nav-signout" onClick={onSignOut} title="Sign out of this shared device">🔒 Sign out</button>
}

/** `signOut` is given on a shared (short sign-in) device. */
export function AppLayout({ route, signOut, embed = false, children }: { route: Route; signOut: (() => void) | null; embed?: boolean; children: ReactNode }) {
  // In the agent canvas's frame (embed.ts): the page, with none of the dashboard's own navigation around it.
  if (embed) return <div className="shell embed"><div className="app">{children}</div></div>
  return (
    <div className={route.tab === 'talk' ? 'shell talk-shell' : 'shell'}>
      <aside className="side">
        <Wordmark />
        <nav className="side-nav" aria-label="Primary">
          <SideLinks route={route} />
        </nav>
        <span className="spacer" />
        {signOut && <SignOut onSignOut={signOut} />}
      </aside>

      <div className="app">
        <header className="topbar">
          <NavMenu tab={route.tab} kind={route.kind} />
          <Wordmark />
          <span className="nav-current">· {currentLabel(route)}</span>
          <span className="spacer" />
          {signOut && <SignOut onSignOut={signOut} />}
        </header>

        {route.tab !== 'talk' && <OpenInAppBar />}

        <PageHead route={route} />

        {children}
      </div>
    </div>
  )
}
