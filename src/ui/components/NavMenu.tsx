// The phone's way around: one Menu button in the header (AppLayout.tsx) that opens the places and
// every page More lists, then Back, Forward and Reload. What is in it, and which row is the current one, is nav.ts menuItems.
// A desktop has the sidebar instead; styles.css shows one of the two.

import { useEffect, useId, useRef, useState, type FocusEvent } from 'react'
import { usePathname } from '../hooks.ts'
import { badgeText, menuBadge, menuItems, type MenuItem, type PageId } from '../nav.ts'
import { Link } from './bot-parts.tsx'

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

/** The rows of the open menu: the places, then More and its pages, then Back, Forward and Reload. Nothing is fetched or remembered here. */
export function MenuPanel({ items, id, onPick, actions }: { items: readonly MenuItem[]; id: string; onPick?: () => void; actions: PageActions }) {
  const controls = [
    { key: 'back', icon: '←', label: 'Back', run: actions.back },
    { key: 'forward', icon: '→', label: 'Forward', run: actions.forward },
    { key: 'reload', icon: '↻', label: 'Reload', run: actions.reload },
  ]
  return (
    <nav className="menu-panel" id={id} aria-label="Menu" onClick={e => { if ((e.target as Element).closest('a')) onPick?.() }}>
      {items.map(i => (
        <Link key={i.id} className={`menu-i${i.level ? ' sub' : ''}${i.id === 'more' ? ' more-head' : ''}${i.current ? ' on' : ''}`} to={i.href} current={i.current === 'location' ? 'location' : i.current === 'page'}>
          <span className="ic" aria-hidden>{i.icon}</span>
          <span className="l">{i.label}</span>
          {i.badge > 0 && <span className="menu-badge" aria-label={`${i.badge} waiting`}>{badgeText(i.badge)}</span>}
        </Link>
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

/** The Menu button, and under it the panel when open. Closes on a pick, a tap outside, Escape, and
 *  any change of page; Escape gives focus back to the button, and opening puts it on the current row. */
export function NavMenu({ tab, kind, badges, actions = pageActions }: { tab: PageId; kind: string; badges?: Readonly<Record<string, number>>; actions?: PageActions }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const button = useRef<HTMLButtonElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const items = menuItems({ kind, tab }, badges)
  const count = menuBadge(items)

  // A page change (a pick, Back, a link in the page) closes it.
  const path = usePathname()
  useEffect(() => { setOpen(false) }, [path])

  useEffect(() => {
    if (!open) return
    const rows = [...(wrap.current?.querySelectorAll<HTMLElement>('.menu-panel a') ?? [])]
    ;(rows.find(r => r.hasAttribute('aria-current')) ?? rows[0])?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  // Tabbing out of the open menu closes it (a tap does not move focus on every browser, so only a move to another element counts).
  const onBlur = (e: FocusEvent) => {
    const to = e.relatedTarget as Node | null
    if (open && to && !wrap.current?.contains(to)) setOpen(false)
  }

  return (
    <div className="menu" ref={wrap} onBlur={onBlur}>
      <button ref={button} type="button" className="menu-btn" aria-label="Menu" aria-expanded={open} aria-controls={panelId}
        onClick={() => setOpen(o => !o)}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
        {count > 0 && <span className="menu-badge on-btn" aria-label={`${count} waiting`}>{badgeText(count)}</span>}
      </button>
      {open && <div className="menu-scrim" onClick={() => setOpen(false)} aria-hidden />}
      {open && <MenuPanel items={items} id={panelId} onPick={() => setOpen(false)} actions={actions} />}
    </div>
  )
}
