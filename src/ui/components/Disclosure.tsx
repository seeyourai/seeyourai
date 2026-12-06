// A section folded to one line: its title, a count, and a chevron (the same ▸ that "Details (N)" on a
// timeline row and the chat's folds turn into ▾). A real button (44px tall), so a thumb finds it and a
// screen reader says whether it is open. The content is not drawn while closed.
// Open or closed is remembered for the browser session (open-state.ts); a fresh visit starts closed.

import { useState, type ReactNode } from 'react'
import { readOpen, sessionStore, writeOpen, type OpenStore } from '../open-state.ts'

export function Disclosure({ id, title, count, alert = false, row = false, children, store, testid, defaultOpen }: {
  /** Names the section in session storage and in the content's id. */
  id: string
  title: string
  count: number
  /** The count is something for you to do: shown as a pill in the warning colour. */
  alert?: boolean
  /** The last line inside a block (a bot's Queued), not a section of the page: no space above it. */
  row?: boolean
  children: ReactNode
  /** Where the choice is kept; the page's session storage when absent. */
  store?: OpenStore | null
  testid?: string
  /** Open on first draw when nothing was remembered (tests). */
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(() => defaultOpen || readOpen(store === undefined ? sessionStore() : store, id))
  const toggle = () => { writeOpen(store === undefined ? sessionStore() : store, id, !open); setOpen(!open) }
  const body = `disc-${id}`
  return (
    <div data-testid={testid}>
      <button type="button" className={`flex items-center gap-2 w-full min-h-11 ${row ? '' : 'mt-2.5'} px-0.5 border-0 bg-[transparent] cursor-pointer text-left text-[13px] text-dim`} aria-expanded={open} aria-controls={body} onClick={toggle}>
        <span className={`flex-none w-3 text-center text-[11px] leading-none ${open ? 'rotate-90' : ''}`} aria-hidden>▸</span>
        <b className="font-mono font-semibold text-fg">{title}</b>
        <span className={alert ? 'px-2 rounded-full border border-warn text-warn text-[11.5px] leading-[18px]' : 'text-dim'} data-testid="disclosure-count">{count}</span>
      </button>
      <div id={body} hidden={!open}>{open ? children : null}</div>
    </div>
  )
}
