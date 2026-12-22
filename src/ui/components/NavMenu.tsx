// The phone's way around: one Menu button in the header (AppLayout.tsx). It opens the bot list as a
// sheet (BotSidebar.tsx, shadcn's Sidebar on a narrow screen): Home, your bots, then the places, the folded
// Settings section, then Back and Forward (MenuPanel, below); Reload is a button in the sheet's top row
// (ReloadButton). What is in the list, and which row is the current one, is nav.ts menuItems. A wide screen has the list down the left instead.

import { Fragment, type ReactNode } from 'react'
import { ArrowLeftIcon, ArrowLeftRightIcon, ArrowRightIcon, ChevronRightIcon, MenuIcon, RotateCwIcon, XIcon, type LucideIcon } from 'lucide-react'
import { canSeeNavItem } from '../access-banner.ts'
import { COMPUTERS_LABEL } from '../app-computers.ts'
import { badgeText, foldedBadge, OTHER_LABEL, settingsOpenAt, type MenuItem } from '../../lib/core/nav.ts'
import { NavIcon } from '../nav-icons.tsx'
import { Link } from './bot-parts.tsx'
import { Badge } from './ui/badge.tsx'
import { AccountItem } from './AccountItem.tsx'
import { Button } from './ui/button.tsx'
import { useSidebar } from './ui/sidebar.tsx'

/** What the menu does to the page: step back or forward through where this window has been,
 *  or load the page again. A thin app around the dashboard (a WebView) has no browser buttons of its own, so the
 *  menu has them. A function of its own so a test can pass its own and count the calls. */
export interface PageActions { back(): void; forward(): void; reload(): void; /** Only inside the Android app that has it (app-computers.ts): open its computer switcher. */ computers?: (() => void) | null }

/** The real ones, NavMenu's default. */
export const pageActions: PageActions = {
  back: () => { history.back() },
  forward: () => { history.forward() },
  reload: () => { location.reload() },
}

/** A row of the menu: 44px, the icon and the label, the current page marked by a brand edge. */
const ROW = 'menu-i h-11 w-full justify-start gap-3 rounded-lg px-3 text-base hover:bg-muted data-[on=true]:bg-muted data-[on=true]:text-foreground data-[on=true]:shadow-[inset_2px_0_0_var(--brand)]'

/** The folded Settings section: a native disclosure, so its rows are in the page (and reachable without
 *  script) and it opens by itself when the page shown is one of them. Its rows' counts show on it, closed. */
export function SettingsFold({ items, className = '', labelClassName = '', children }: { items: readonly MenuItem[]; className?: string; labelClassName?: string; children: ReactNode }) {
  const n = foldedBadge(items)
  return (
    <details className={`settings-fold group/fold ${className}`} open={settingsOpenAt(items)} data-testid="settings-fold">
      <summary className={`menu-label flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-lg px-3 text-muted-foreground select-none hover:bg-muted hover:text-foreground [&::-webkit-details-marker]:hidden ${labelClassName}`}>
        <NavIcon name="settings" className="size-4 flex-none" />
        <span className="l min-w-0 flex-1 text-left">{OTHER_LABEL}</span>
        {n > 0 && <Badge variant="count" className="fold-badge group-open/fold:hidden" aria-label={`${n} waiting`}>{badgeText(n)}</Badge>}
        <ChevronRightIcon aria-hidden className="size-4 flex-none transition-transform group-open/fold:rotate-90" />
      </summary>
      {children}
    </details>
  )
}

/** The pages part of the open menu: the places, the folded Settings section, then Back and Forward. Nothing is fetched here. */

export function MenuPanel({ items, id, onPick, actions, scope = 'owner' }: { items: readonly MenuItem[]; id: string; onPick?: () => void; actions: PageActions; scope?: 'owner' | 'full' | 'no-terminal' | 'chat' }) {
  const visible = items.filter(i => canSeeNavItem(i.id, scope))
  const controls: { key: string; icon: LucideIcon; label: string; run: () => void }[] = [
    ...(actions.computers ? [{ key: 'computers', icon: ArrowLeftRightIcon, label: COMPUTERS_LABEL, run: actions.computers }] : []),
    { key: 'back', icon: ArrowLeftIcon, label: 'Back', run: actions.back },
    { key: 'forward', icon: ArrowRightIcon, label: 'Forward', run: actions.forward },
  ]
  const row = (i: MenuItem) => (
    <Fragment key={i.id}>
      <Button asChild variant="ghost" className={`${ROW}${i.current ? ' on' : ''}`} data-on={!!i.current}>
        <Link to={i.href} current={i.current === 'location' ? 'location' : i.current === 'page'}>
          <span className="ic flex w-5 flex-none justify-center"><NavIcon name={i.icon} /></span>
          <span className="l min-w-0 flex-1 text-left">{i.label}</span>
          {i.badge > 0 && <Badge variant="count" className="menu-badge" aria-label={`${i.badge} waiting`}>{badgeText(i.badge)}</Badge>}
        </Link>
      </Button>
      {i.id === 'access' && <AccountItem variant="menu" onPick={onPick} />}
    </Fragment>
  )
  const places = visible.filter(i => i.group === 'places')
  const folded = visible.filter(i => i.group === 'other')
  const account = !visible.some(i => i.id === 'access') && <AccountItem variant="menu" onPick={onPick} />
  return (
    <nav className="menu-panel flex flex-col" id={id} aria-label="Menu" onClick={e => { if ((e.target as Element).closest('a')) onPick?.() }}>
      {places.map(row)}
      {folded.length > 0
        ? <SettingsFold items={visible} className="mt-1.5 border-t border-border/50 pt-1.5" labelClassName="text-base">{folded.map(row)}{account}</SettingsFold>
        : account}
      {controls.map((c, n) => (
        <Fragment key={c.key}>
          {n === 0 && <div className="mt-1.5 border-t border-border/50" role="presentation" />}
          <Button type="button" variant="ghost" className={`${ROW} ctl ${c.key}${n === 0 ? ' first' : ''}`} onClick={() => { onPick?.(); c.run() }}>
            <span className="ic flex w-5 flex-none justify-center"><c.icon aria-hidden className="size-4" /></span>
            <span className="l min-w-0 flex-1 text-left">{c.label}</span>
          </Button>
        </Fragment>
      ))}
    </nav>
  )
}

/** Load the page again: in the top row of the phone's menu sheet, where it is seen without scrolling. */
export function ReloadButton({ onPick, reload = pageActions.reload }: { onPick?: () => void; reload?: () => void }) {
  return (
    <Button type="button" variant="ghost" size="icon-lg" className="menu-reload flex-none text-dim hover:text-fg" aria-label="Reload" title="Reload" onClick={() => { onPick?.(); reload() }}>
      <RotateCwIcon aria-hidden className="size-5" />
    </Button>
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
        {openMobile ? <XIcon aria-hidden className="size-5.5" /> : <MenuIcon aria-hidden className="size-5.5" />}
        {count > 0 && <Badge variant="count" className="menu-badge on-btn absolute top-1 right-0.5 h-4.5 min-w-4.5 px-1 text-xs" aria-label={`${count} need${count === 1 ? 's' : ''} you`}>{badgeText(count)}</Badge>}
      </Button>
    </div>
  )
}
