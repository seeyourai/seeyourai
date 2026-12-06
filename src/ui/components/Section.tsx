// A titled part of a page, the one way to put a heading over some content: the title (small capitals),
// an optional note beside it (a count, a progress) and an optional action at the right end (Edit, Add),
// then the content at the standard gap under it. With an action the title row is 44px tall, so the action
// is a thumb-sized target; without one it is only as tall as the title, since there is nothing to tap. Sections in a column go in a
// SectionStack, which keeps the standard space between them. A page does not set its own margins
// around headings: that is what went wrong before this existed.

import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function Section({ title, note, action, label, testid, className, children }: {
  title: ReactNode
  /** Quiet text right after the title: "1 of 2 done". */
  note?: ReactNode
  /** At the right end of the title row: usually a `<Button variant="outline" size="sm">`. */
  action?: ReactNode
  /** The section's accessible name; the title when it is plain text. */
  label?: string
  testid?: string
  className?: string
  children?: ReactNode
}) {
  return (
    <section data-slot="section" aria-label={label ?? (typeof title === 'string' ? title : undefined)} data-testid={testid} className={cn('flex min-w-0 flex-col gap-2', className)}>
      <div data-slot="section-header" className={cn('flex items-center gap-2.5', action != null && 'min-h-11')}>
        <h2 data-slot="section-title" className="text-[11px] font-semibold tracking-[.09em] text-faint uppercase">{title}</h2>
        {note !== undefined && <span data-slot="section-note" className="text-xs text-muted-foreground">{note}</span>}
        {action !== undefined && <div data-slot="section-action" className="ml-auto flex items-center gap-2">{action}</div>}
      </div>
      {children}
    </section>
  )
}

/** Sections (or cards) one above the other, at the standard space apart. `as` gives the column its landmark (main, aside). */
export function SectionStack({ as: Tag = 'div', className, children, ...rest }: { as?: 'div' | 'main' | 'aside'; className?: string; children: ReactNode } & HTMLAttributes<HTMLElement> & { 'data-testid'?: string }) {
  return <Tag data-slot="section-stack" className={cn('flex min-w-0 flex-col gap-5', className)} {...rest}>{children}</Tag>
}
