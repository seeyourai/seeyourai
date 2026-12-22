// A fold: a thumb-sized line that opens a list (Home's feed and the Memory tab's digest card).

import { useState, type ReactNode } from 'react'
import { ChevronRightIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export function Fold({ label, testid, defaultOpen = false, children }: { label: ReactNode; testid: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid={testid}>
      <button type="button" className="flex min-h-11 min-w-0 items-center gap-2 rounded-lg border border-line bg-card px-3 py-2 text-left font-[inherit] text-sm text-foreground" aria-expanded={open} onClick={() => setOpen(o => !o)} data-testid={`${testid}-toggle`}>
        <span className="min-w-0 flex-1 break-words">{label}</span>
        <ChevronRightIcon aria-hidden className={cn('size-4 shrink-0 text-faint', open && 'rotate-90')} />
      </button>
      {open && children}
    </div>
  )
}
