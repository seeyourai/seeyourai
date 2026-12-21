// A card link in chat, on a desktop: resting the pointer on it shows a small card (key, title, status, who
// it is with) so a name can be placed without leaving the message. A click still opens the side pane.

import type { ReactNode } from 'react'
import { assigneeKind, findCard, laneName } from '../../lib/core/board-model.ts'
import { assigneeWords, statusTone } from '../task-page.ts'
import { useBotBoard } from '../useBotBoard.ts'
import { Badge } from '@/components/ui/badge'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { STATUS_BADGE } from './TaskPage.tsx'
import { WHO_BADGE } from './board-chips.tsx'

export function CardHover({ bot, id, children }: { bot: string; id: string; children: ReactNode }) {
  const { data: board } = useBotBoard(bot)
  const task = board ? findCard(board.tasks, id, board.prefix, board.prefixAliases) : undefined
  if (!board || !task) return <>{children}</>
  return (
    <HoverCard openDelay={350} closeDelay={80}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent className="flex flex-col gap-1.5" data-testid="card-hover">
        <span className="flex items-center gap-1.5">
          <span className="tabular-nums text-xs text-faint">{task.id}</span>
          <Badge variant={STATUS_BADGE[statusTone(task.status, board.statuses)]}>{laneName(task.status, board.statuses)}</Badge>
          <Badge variant={WHO_BADGE[task.assignee.length ? assigneeKind(task.assignee[0]!, bot) : 'other']} className="ml-auto">{assigneeWords(task, bot)}</Badge>
        </span>
        <span className="text-sm font-semibold leading-snug">{task.title}</span>
      </HoverCardContent>
    </HoverCard>
  )
}
