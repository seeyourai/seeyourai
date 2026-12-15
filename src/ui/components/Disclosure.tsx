// A section folded to one line: its title, a count, and a chevron (the same ▸ that "Details (N)" on a
// timeline row and the chat's folds turn into ▾). A real button (44px tall), so a thumb finds it and a
// screen reader says whether it is open. The content is not drawn while closed.
// Open or closed is remembered for the browser session (open-state.ts); a fresh visit starts closed.

import { useState, type ReactNode } from 'react'
import { ChevronRightIcon } from 'lucide-react'
import { Button } from './ui/button.tsx'
import { Badge } from './ui/badge.tsx'
import { cn } from '@/lib/utils'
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
      <Button type="button" variant="ghost" className={cn('h-11 w-full justify-start gap-2 px-0.5 text-sm hover:bg-transparent', !row && 'mt-2.5')} aria-expanded={open} aria-controls={body} onClick={toggle}>
        <ChevronRightIcon aria-hidden className={cn('size-3.5 flex-none text-dim transition-transform', open && 'rotate-90')} />
        <b className="font-semibold text-fg">{title}</b>
        {alert
          ? <Badge variant="warn" data-testid="disclosure-count">{count}</Badge>
          : <span className="text-muted-foreground" data-testid="disclosure-count">{count}</span>}
      </Button>
      <div id={body} hidden={!open}>{open ? children : null}</div>
    </div>
  )
}
