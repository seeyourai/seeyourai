// The small chips a card carries, one definition each, shared by the Board and the card's page:
// its priority (nothing for none), and who it is with (the person's reads "needs input").
// They are Badges (components/ui/badge.tsx) in the dashboard's tones.

import { useBotNames } from '../useBotLabel.ts'
import { BotPicture } from './BotPicture.tsx'
import { assigneeKind, priorityOf } from '../../lib/bot/board-model.ts'
import { chipLabel } from '../board-view.ts'
import { usageLabel } from '../format.ts'
import type { BoardTask } from '../../lib/bot/board-model.ts'
import { Badge } from '@/components/ui/badge'

/** The badge tone for who a card is with. */
export const WHO_BADGE = { human: 'warn', self: 'info', other: 'outline' } as const

const PRIORITY_BADGE = { high: 'warn', medium: 'outline', low: 'outline' } as const

/** The priority as a small badge; nothing for none. High is in the warning tone. */
export function PriorityChip({ priority }: { priority: string | undefined }) {
  const p = priorityOf(priority)
  return p === 'none' ? null : <Badge variant={PRIORITY_BADGE[p]} data-priority={p} title={`${p} priority`}>{p}</Badge>
}

/** "Needs you": the same badge as the bot list's, for a card that waits on the person. */
export function NeedsYouChip({ className }: { className?: string }) {
  return <Badge variant="attention" className={className} data-testid="needs-you-chip" title="This card is waiting on you">Needs you</Badge>
}

/** One assignee as a badge. */
export function WhoChip({ assignee, bot }: { assignee: string; bot: string }) {
  const kind = assigneeKind(assignee, bot)
  const nameOf = useBotNames()
  const chip = (
    <Badge variant={WHO_BADGE[kind]} data-who={kind} title={kind === 'human' ? 'Assigned to you: it waits for your input' : kind === 'self' ? `Assigned to ${nameOf(bot) !== bot ? `${nameOf(bot)} (${bot})` : bot}` : `Assigned to ${assignee}`}>
      {chipLabel(assignee, bot, nameOf)}
    </Badge>
  )
  // The bot's own picture beside a card that is its; a card for you or for someone else has none.
  return kind === 'self' ? <span className="inline-flex items-center gap-1"><BotPicture bot={bot} size="xs" />{chip}</span> : chip
}

/** What the card cost in LLM use ("$0.42 · 38k tok"); nothing when there is no data. */
export function UsageChip({ usage }: { usage: BoardTask['usage'] }) {
  const where = placesText(usage?.places)
  return usage ? <Badge variant="outline" data-testid="usage-chip" title={`LLM use of this card: equivalent API cost at list prices${where ? `. Worked on in: ${where}` : ''}`}>{usageLabel(usage)}</Badge> : null
}

/** "session on demo-host $1.20 · clone i-3f9a on demo-host $0.40 · job on demo-linux $2.10": the places that worked on a card; '' when none is known. */
export function placesText(places: { label: string; costUsd: number | null }[] | undefined): string {
  return (places ?? []).map(p => `${p.label} ${p.costUsd === null ? 'n/a' : usageLabel({ costUsd: p.costUsd, tokens: 0 }).split(' · ')[0]}`).join(' · ')
}
