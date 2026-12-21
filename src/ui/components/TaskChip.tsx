// "TASK-12 · Card title", a small link to the card's page: what a chat message about a card shows in
// place of its first line (lib/channels/task-about.ts). Built from the Badge and our Link.

import { taskHref } from '../../lib/core/bot-tabs.ts'
import { Badge } from '@/components/ui/badge'
import { Link } from './bot-parts.tsx'

export function TaskChip({ bot, id, title }: { bot: string; id: string; title: string }) {
  return (
    <Badge asChild variant="outline" className="max-w-full">
      <Link to={taskHref(bot, id)} data-testid="task-chip" title={`Open ${id}`}>
        <span className="tabular-nums min-w-0 truncate">{id}</span>
        {title && <span className="truncate">· {title}</span>}
      </Link>
    </Badge>
  )
}
