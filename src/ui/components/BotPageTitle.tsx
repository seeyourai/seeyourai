// The top of a bot's page on a wide screen (1024px and up), the same for a bot here and one on
// another computer: its picture, its display name with its ID@host quietly after it, and the Call and Text buttons. Below 1024px the header
// carries all of that (BotTopbar.tsx), so this row is not drawn there and the chat gets the screen.

import { BotPicture, type PictureStatus } from './BotPicture.tsx'
import type { ReactNode } from 'react'
import { ReachButtons } from './ReachButtons.tsx'
import { useBotLabel, useBotUsername } from '../useBotLabel.ts'

export function BotPageTitle({ bot, name, host, picture, emoji, status, reach = true, runs, description, menu }: {
  /** The page's bot (`name@host` for one on another computer): what the picture is looked up by. */
  bot: string
  /** Its ID (the bare name, no `@host`): shown quietly after its display name, and what the buttons use. */
  name: string
  /** Its computer; '…' while not known. A bot on another computer passes it to the buttons too. */
  host: string | null
  picture?: string | null
  emoji?: string | null
  status?: PictureStatus
  /** Show Call (not for a computer that is not answering). */
  reach?: boolean
  /** What it runs on (BotRuns): a small line under the name. */
  runs?: ReactNode
  /** One-line description under the agent's name. */
  description?: string
  /** Top-right menu button (BotPageMenu). */
  menu?: ReactNode
}) {
  const remote = bot.includes('@')
  const shown = useBotLabel(bot, name)
  const handle = useBotUsername(bot, name)
  // A Maintainer's name is its address already (`maintainer@demo-host`): not said again.
  const isAddress = shown.toLowerCase().startsWith(`${handle.toLowerCase()}@`)
  return (
    <div data-testid="bot-title" className="flex items-center gap-3 mb-3 max-lg:hidden">
      <BotPicture bot={bot} picture={picture} emoji={emoji} size="lg" className="size-12" status={status} />
      <div className="min-w-0 flex flex-col">
        <h1 title={isAddress ? name : undefined} className="m-0 min-w-0 flex flex-wrap items-baseline [overflow-wrap:anywhere] text-[22px] leading-tight tracking-[-0.02em]">
          {shown}{!isAddress && <><span className="botname-host text-[16px]" {...(shown !== name ? { 'data-testid': 'bot-id' } : {})}>{shown !== name ? `\u00a0${name}` : ''}@{host ?? '…'}</span>{handle !== name && <span className="botname-host text-[16px]" data-testid="bot-handle">{'\u00a0·\u00a0'}@{handle}</span>}</>}
        </h1>
        {description && <p className="m-0 truncate text-sm text-muted-foreground" data-testid="bot-description">{description}</p>}
        {runs}
      </div>
      <span className="flex-auto" />
      {reach && <ReachButtons bot={name} host={remote && host ? host : undefined} showText={false} />}
      {menu}
    </div>
  )
}
