// One plain line about something that needs you: the tone's icon (Lucide), a bold title with a quiet line under it, and
// the button that fixes it, on a card edged in the tone's colour (red for a problem, amber for a warning).
// Home's "Needs you" and "can update", and a bot's "skips all permission checks", all use it. With `to`
// the whole card is the link and the action is its label (a link inside a link is not allowed).

import type { ReactNode } from 'react'
import { CircleAlertIcon, TriangleAlertIcon } from 'lucide-react'
import { Card } from './ui/card.tsx'
import { buttonVariants } from './ui/button.tsx'
import { Link } from './bot-parts.tsx'
import { cn } from '@/lib/utils'

export function AttentionCard({ tone, title, detail, to, action, label, testid, children }: {
  tone: 'err' | 'warn'
  title: ReactNode
  detail: ReactNode
  /** The whole card opens this; `label` is then drawn as the button's text. */
  to?: string
  label?: string
  /** A real button or link at the right end (when the card is not itself a link). */
  action?: ReactNode
  testid?: string
  /** Under the detail (an error). */
  children?: ReactNode
}) {
  const body = (
    <>
      {tone === 'warn' ? <TriangleAlertIcon aria-hidden className="size-5 flex-none text-warn" /> : <CircleAlertIcon aria-hidden className="size-5 flex-none text-err" />}
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <b className="block">{title}</b>
        <span className="block text-xs text-muted-foreground">{detail}</span>
        {children}
      </span>
      {to && label && <span className={cn(buttonVariants({ variant: tone === 'warn' ? 'outline' : 'default', size: 'sm' }), 'flex-none')}>{label}</span>}
      {action}
    </>
  )
  const cls = cn('flex-row items-center gap-3 px-3.5 py-3 ring-0 border', tone === 'warn' ? 'border-(--attn-warn-border) bg-[color-mix(in_srgb,var(--warn)_6%,var(--surface))]' : 'border-(--attn-err-border) bg-[color-mix(in_srgb,var(--err)_7%,var(--surface))]')
  const card = <Card className={cls} data-testid={to ? undefined : testid}>{body}</Card>
  return to ? <Link className="block" to={to} data-testid={testid}>{card}</Link> : card
}
