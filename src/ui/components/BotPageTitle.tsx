// The top of a bot's page on a wide screen (1024px and up), the same for a bot here and one on
// another computer: its picture, name@host and the Call and Text buttons. Below 1024px the header
// carries all of that (BotTopbar.tsx), so this row is not drawn there and the chat gets the screen.

import { BotPicture, type PictureStatus } from './BotPicture.tsx'
import type { ReactNode } from 'react'
import { ReachButtons } from './ReachButtons.tsx'

export function BotPageTitle({ bot, name, host, picture, emoji, status, reach = true, runs }: {
  /** The page's bot (`name@host` for one on another computer): what the picture is looked up by. */
  bot: string
  /** The name shown. */
  name: string
  /** Its computer; '…' while not known. A bot on another computer passes it to the buttons too. */
  host: string | null
  picture?: string | null
  emoji?: string | null
  status?: PictureStatus
  /** Show Call and Text (not for a computer that is not answering). */
  reach?: boolean
  /** What it runs on (BotRuns): a small line under the name. */
  runs?: ReactNode
}) {
  const remote = bot.includes('@')
  return (
    <div data-testid="bot-title" className="flex items-center gap-3 mb-3 max-lg:hidden">
      <BotPicture bot={bot} picture={picture} emoji={emoji} size="lg" className="size-12" status={status} />
      <div className="min-w-0 flex flex-col">
        <h1 className="m-0 min-w-0 flex flex-wrap items-baseline [overflow-wrap:anywhere] text-[22px] leading-tight tracking-[-0.02em]">
          {name}<span className="botname-host text-[16px]">@{host ?? '…'}</span>
        </h1>
        {runs}
      </div>
      <span className="flex-auto" />
      {reach && <ReachButtons bot={name} host={remote && host ? host : undefined} />}
    </div>
  )
}
