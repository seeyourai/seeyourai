// Label / value rows in a card: the one way to show an object's properties (a card's status, priority,
// who it is with, its dates). Each row is 44px tall with the label in a fixed column, so values line up.
// A row that can be changed is a button: a tap opens its choices under it (PropertyChoices of
// PropertyOption), the caret turns, and a second tap closes them. Built on the Card and Button of
// components/ui; nothing here sets its own colours or radii.

import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

/** `label` names the list for a screen reader when nothing around it does. */
export function PropertyList({ label, testid, className, children }: { label?: string; testid?: string; className?: string; children: ReactNode }) {
  return (
    <Card data-slot="property-list" role={label ? 'group' : undefined} aria-label={label} data-testid={testid} className={cn('gap-0 divide-y divide-line-soft py-0', className)}>
      {children}
    </Card>
  )
}

const ROW = 'flex min-h-11 w-full items-center gap-2.5 px-3.5 py-1.5 text-left text-base text-foreground'
const LABEL = 'w-24 flex-none text-sm text-muted-foreground'
const VALUE = 'flex min-w-0 flex-auto flex-wrap items-center gap-1.5 [overflow-wrap:anywhere]'

/**
 * One property. With `onToggle` it is a button that opens `children` (its choices) under it; without,
 * a plain row, with `children` (more controls, such as buttons) under it when given.
 */
export function Property({ label, value, open = false, onToggle, name, testid, children }: {
  label: string
  value: ReactNode
  open?: boolean
  onToggle?: () => void
  /** `data-prop` on the row; the label in lower case when absent. */
  name?: string
  testid?: string
  children?: ReactNode
}) {
  const inner = (
    <>
      <span data-slot="property-label" className={LABEL}>{label}</span>
      <span data-slot="property-value" className={VALUE}>{value}</span>
    </>
  )
  return (
    <div data-slot="property" data-prop={name ?? label.toLowerCase()} data-open={onToggle ? open : undefined} data-testid={testid}>
      {onToggle ? (
        <button type="button" data-slot="property-toggle" className={cn(ROW, 'cursor-pointer hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none')} aria-expanded={open} onClick={onToggle}>
          {inner}
          <span aria-hidden className={cn('flex-none text-faint transition-transform', open && 'rotate-180')}>▾</span>
        </button>
      ) : (
        <div data-slot="property-row" className={ROW}>{inner}</div>
      )}
      {onToggle ? (open && children) : children !== undefined && children !== null && children !== false && <div data-slot="property-extra" className="flex flex-wrap gap-1.5 px-3.5 pb-2.5">{children}</div>}
    </div>
  )
}

/** A property's choices, under its row while it is open. */
export function PropertyChoices({ label, children }: { label: string; children: ReactNode }) {
  return <div data-slot="property-choices" role="listbox" aria-label={label} className="flex flex-col border-t border-line-soft bg-muted px-2 pt-1 pb-2">{children}</div>
}

/** One choice; the current one is ticked. */
export function PropertyOption({ on, onPick, children }: { on: boolean; onPick: () => void; children: ReactNode }) {
  return (
    <Button type="button" variant="ghost" role="option" aria-selected={on} data-slot="property-option" className={cn('min-h-11 justify-start px-2 text-base text-foreground hover:bg-card', on && 'font-semibold')} onClick={onPick}>
      <span className="w-4 flex-none text-brand" aria-hidden>{on ? '✓' : ''}</span>
      {children}
    </Button>
  )
}
