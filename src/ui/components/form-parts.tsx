// The parts every form is made of, on the shared components: a labelled field, its error, one choice of a few
// (a native radio, since there is no radio component yet) and an on/off choice (a switch).

import type { ComponentProps, InputHTMLAttributes, ReactNode } from 'react'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

/** A labelled field, the standard space under the one before it. */
export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <div className="mt-4 first:mt-0">
      <Label htmlFor={id} className="mb-1.5 flex-wrap gap-x-1 text-xs leading-snug"><span>{label}</span>{hint && <span className="font-normal text-faint">{hint}</span>}</Label>
      {children}
      {error && <FieldError>{error}</FieldError>}
    </div>
  )
}

export function FieldError({ children }: { children: ReactNode }) {
  return <div className="mt-1.5 text-xs wrap-anywhere text-err-text" role="alert">{children}</div>
}

/** One choice of a few (a native radio, in the brand colour): its words, and under them what it means. */
export function Pick({ children, hint, className, ...input }: { children: ReactNode; hint?: ReactNode; className?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'children'>) {
  return (
    <Label className={cn('min-h-11 cursor-pointer items-start gap-2.5 py-2 text-[13px] leading-snug font-normal has-disabled:cursor-default', className)}>
      <input type="radio" className="mt-0.5 size-4 flex-none accent-brand" {...input} />
      <span className="min-w-0">{children}{hint && <span className="block text-[11px] text-faint">{hint}</span>}</span>
    </Label>
  )
}

/** An on/off choice: its words and what it means at the left, the switch at the right. */
export function Toggle({ children, hint, className, ...switchProps }: { children: ReactNode; hint?: ReactNode; className?: string } & Omit<ComponentProps<typeof Switch>, 'children'>) {
  return (
    <Label className={cn('min-h-11 cursor-pointer items-start justify-between gap-3 py-2 text-[13px] leading-snug font-normal', className)}>
      <span className="min-w-0">{children}{hint && <span className="block text-[11px] text-faint">{hint}</span>}</span>
      <Switch className="mt-0.5" {...switchProps} />
    </Label>
  )
}
