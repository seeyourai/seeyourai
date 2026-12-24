// The one row above an agent's chat on a computer: the Chat and Terminal tabs, what waits on the owner, its clones, and the
// button that opens and closes Right now. A phone keeps them as lines of their own (views/BotPage.tsx).

import type { ReactNode } from 'react'
import { PanelRightIcon } from 'lucide-react'
import { useBotBoard } from '../useBotBoard.ts'
import { rightNowOf } from '../right-now.ts'
import type { RightNowSide } from './RightNow.tsx'
import { BarButton } from './BarButton.tsx'
import { cn } from '@/lib/utils'

/** Opens and closes the panel; pressed while it is open. The count is the cards in progress. */
export function RightNowButton({ bot, side }: { bot: string; side: Pick<RightNowSide, 'open' | 'toggle'> }) {
  const board = useBotBoard(bot)
  const working = rightNowOf(bot, board.data ?? null, 0).working.length
  return (
    <BarButton variant="outline" aria-expanded={side.open} onClick={side.toggle} className={cn(side.open && 'border-line bg-muted')} data-testid="right-now-button" title={side.open ? 'Hide Right now' : 'Show Right now'}>
      <PanelRightIcon aria-hidden="true" /> Right now {working > 0 && <span className="tabular-nums">{working}</span>}
    </BarButton>
  )
}

/** The bar wraps when it must: the buttons go to a line of their own under the tabs. */
export function ChatBar({ tabs, children }: { tabs?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-11 flex-none flex-wrap items-center gap-x-4 border-b border-line px-6" data-testid="chat-bar">
      {tabs && <div className="-ml-3">{tabs}</div>}
      <div className="ml-auto flex min-h-11 flex-wrap items-center justify-end gap-1.5">{children}</div>
    </div>
  )
}
