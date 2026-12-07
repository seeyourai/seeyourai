// The phone's way around: one Menu button in the header (AppLayout.tsx). It opens the bot list as a
// sheet (BotSidebar.tsx, shadcn's Sidebar on a narrow screen): Everything, your bots, then the places and
// every page of the Other section, then Back, Forward and Reload (MenuPanel, below). What is in the last part, and
// which row is the current one, is nav.ts menuItems. A wide screen has the list down the left instead.

import { Fragment } from 'react'
import { badgeText, OTHER_LABEL, type MenuItem } from '../nav.ts'
import { Link } from './bot-parts.tsx'
import { useSidebar } from './ui/sidebar.tsx'

/** What the last rows of the menu do to the page: step back or forward through where this window has been,
 *  or load the page again. A thin app around the dashboard (a WebView) has no browser buttons of its own, so the
 *  menu has them. A function of its own so a test can pass its own and count the calls. */
export interface PageActions { back(): void; forward(): void; reload(): void }

/** The real ones, NavMenu's default. */
export const pageActions: PageActions = {
  back: () => { history.back() },
  forward: () => { history.forward() },
  reload: () => { location.reload() },
}

/** The pages part of the open menu: the places, the "Other" label and its pages (all at one level), then Back, Forward and Reload. Nothing is fetched or remembered here. */
export function MenuPanel({ items, id, onPick, actions }: { items: readonly MenuItem[]; id: string; onPick?: () => void; actions: PageActions }) {
  const controls = [
    { key: 'back', icon: '←', label: 'Back', run: actions.back },
    { key: 'forward', icon: '→', label: 'Forward', run: actions.forward },
    { key: 'reload', icon: '↻', label: 'Reload', run: actions.reload },
  ]
  return (
    <nav className="menu-panel" id={id} aria-label="Menu" onClick={e => { if ((e.target as Element).closest('a')) onPick?.() }}>
      {items.map((i, n) => (
        <Fragment key={i.id}>
          {i.group === 'other' && items[n - 1]?.group !== 'other' && <div className="menu-label" role="presentation">{OTHER_LABEL}</div>}
          <Link className={`menu-i${i.current ? ' on' : ''}`} to={i.href} current={i.current === 'location' ? 'location' : i.current === 'page'}>
            <span className="ic" aria-hidden>{i.icon}</span>
            <span className="l">{i.label}</span>
            {i.badge > 0 && <span className="menu-badge" aria-label={`${i.badge} waiting`}>{badgeText(i.badge)}</span>}
          </Link>
        </Fragment>
      ))}
      {controls.map((c, n) => (
        <button key={c.key} type="button" className={`menu-i ctl ${c.key}${n === 0 ? ' first' : ''}`} onClick={() => { onPick?.(); c.run() }}>
          <span className="ic" aria-hidden>{c.icon}</span>
          <span className="l">{c.label}</span>
        </button>
      ))}
    </nav>
  )
}

/** The Menu button. It opens the bot list as a sheet, which closes on a pick, a tap outside, Escape (focus
 *  goes back to the button) and any change of page. `count`: bots that need you, shown on the button so
 *  nothing waits unseen behind the closed menu. */
export function NavMenu({ count = 0 }: { count?: number }) {
  const { openMobile, setOpenMobile } = useSidebar()
  return (
    <div className="menu">
      <button type="button" className="menu-btn" aria-label="Menu" aria-expanded={openMobile} aria-haspopup="dialog"
        onClick={() => setOpenMobile(!openMobile)}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          {openMobile ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
        {count > 0 && <span className="menu-badge on-btn" aria-label={`${count} need${count === 1 ? 's' : ''} you`}>{badgeText(count)}</span>}
      </button>
    </div>
  )
}
