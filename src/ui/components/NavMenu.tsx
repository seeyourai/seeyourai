// The phone's way around: one Menu button in the header (AppLayout.tsx). It opens the bot list as a
// sheet (BotSidebar.tsx, shadcn's Sidebar on a narrow screen): Everything, your bots, then the places and
// every page of the Other section, then Back, Forward and Reload (MenuPanel, below). What is in the last part, and
// which row is the current one, is nav.ts menuItems. A wide screen has the list down the left instead.

import { Fragment } from 'react'
import { canSeeNavItem } from '../access-banner.ts'
import { COMPUTERS_HINT, COMPUTERS_LABEL } from '../app-computers.ts'
import { badgeText, OTHER_LABEL, type MenuItem } from '../nav.ts'
import { Link } from './bot-parts.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { useSidebar } from './ui/sidebar.tsx'

/** What the last rows of the menu do to the page: step back or forward through where this window has been,
 *  or load the page again. A thin app around the dashboard (a WebView) has no browser buttons of its own, so the
 *  menu has them. A function of its own so a test can pass its own and count the calls. */
export interface PageActions { back(): void; forward(): void; reload(): void; /** Only inside the Android app that has it (app-computers.ts): open its computer switcher. */ computers?: (() => void) | null }

/** The real ones, NavMenu's default. */
export const pageActions: PageActions = {
  back: () => { history.back() },
  forward: () => { history.forward() },
  reload: () => { location.reload() },
}

/** The pages part of the open menu: the places, the "Other" label and its pages (all at one level), then Back, Forward and Reload. Nothing is fetched or remembered here. */
/** A row of the menu: 44px, the icon and the label, the current page marked by a brand edge. */
const ROW = 'menu-i h-11 w-full justify-start gap-3 rounded-lg px-3 text-[15px] hover:bg-muted data-[on=true]:bg-muted data-[on=true]:text-foreground data-[on=true]:shadow-[inset_2px_0_0_var(--brand)]'

export function MenuPanel({ items, id, onPick, actions, scope = 'owner' }: { items: readonly MenuItem[]; id: string; onPick?: () => void; actions: PageActions; scope?: 'owner' | 'full' | 'no-terminal' | 'chat' }) {
  const visible = items.filter(i => canSeeNavItem(i.id, scope))
  const controls = [
    { key: 'back', icon: '←', label: 'Back', run: actions.back },
    { key: 'forward', icon: '→', label: 'Forward', run: actions.forward },
    { key: 'reload', icon: '↻', label: 'Reload', run: actions.reload },
  ]
  return (
    <nav className="menu-panel flex flex-col" id={id} aria-label="Menu" onClick={e => { if ((e.target as Element).closest('a')) onPick?.() }}>
      {visible.map((i, n) => (
        <Fragment key={i.id}>
          {i.group === 'other' && visible[n - 1]?.group !== 'other' && <div className="menu-label mt-1.5 border-t border-border/50 px-3 pt-3 pb-1 text-[11px] tracking-[0.08em] text-faint uppercase" role="presentation">{OTHER_LABEL}</div>}
          <Button asChild variant="ghost" className={`${ROW}${i.current ? ' on' : ''}`} data-on={!!i.current}>
            <Link to={i.href} current={i.current === 'location' ? 'location' : i.current === 'page'}>
              <span className="ic w-[22px] flex-none text-center" aria-hidden>{i.icon}</span>
              <span className="l min-w-0 flex-1 text-left">{i.label}</span>
              {i.badge > 0 && <Badge variant="count" className="menu-badge" aria-label={`${i.badge} waiting`}>{badgeText(i.badge)}</Badge>}
            </Link>
          </Button>
        </Fragment>
      ))}
      {actions.computers && <div className="mt-1.5 border-t border-border/50" role="presentation" />}
      {actions.computers && (
        <Button type="button" variant="ghost" className={`${ROW} ctl computers h-auto min-h-11 py-2`} onClick={() => { onPick?.(); actions.computers?.() }}>
          <span className="ic w-[22px] flex-none text-center" aria-hidden>🔀</span>
          <span className="l min-w-0 flex-1 text-left"><span className="block">{COMPUTERS_LABEL}</span><span className="block text-xs font-normal text-faint">{COMPUTERS_HINT}</span></span>
        </Button>
      )}
      {controls.map((c, n) => (
        <Button key={c.key} type="button" variant="ghost" className={`${ROW} ctl ${c.key}${n === 0 && !actions.computers ? ' first mt-1.5 rounded-t-none border-t border-border/50' : ''}`} onClick={() => { onPick?.(); c.run() }}>
          <span className="ic w-[22px] flex-none text-center" aria-hidden>{c.icon}</span>
          <span className="l min-w-0 flex-1 text-left">{c.label}</span>
        </Button>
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
    <div className="menu flex-none">
      <Button type="button" variant="ghost" size="icon-lg" className="menu-btn relative -ml-2.5 rounded-[10px] text-foreground" aria-label="Menu" aria-expanded={openMobile} aria-haspopup="dialog"
        onClick={() => setOpenMobile(!openMobile)}>
        <svg viewBox="0 0 24 24" width="22" height="22" className="size-[22px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          {openMobile ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
        {count > 0 && <Badge variant="count" className="menu-badge on-btn absolute top-1 right-0.5 h-[18px] min-w-[18px] px-[5px] text-[11px]" aria-label={`${count} need${count === 1 ? 's' : ''} you`}>{badgeText(count)}</Badge>}
      </Button>
    </div>
  )
}
