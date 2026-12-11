// The header's middle on a bot's page, below 1024px (where there is a header): the bot's small
// picture with its status mark, its name (the display name, then the ID@host quietly) on one line (cut with "…", never wrapped) and the Call
// and Text buttons, so the page needs no title row of its own and the chat gets the screen. The
// status mark is the bot list's (bot-list.ts rowMark), from the same shared reads. On a wide screen
// there is no header and the page draws its title (BotPageTitle.tsx).

import { remoteParts, remoteReachNote, type BotTab } from '../bot-tabs.ts'
import { hostMap } from '../bot-identity.ts'
import { rowMark } from '../bot-list.ts'
import { useBotList } from '../useBotList.ts'
import { useBotLabel, useBotUsername } from '../useBotLabel.ts'
import { ConnectedBotPageMenu, useBotMenu } from './BotPageMenu.tsx'
import { BotPicture } from './BotPicture.tsx'
import { BotRuns } from './BotRuns.tsx'
import { ReachButtons } from './ReachButtons.tsx'

export function BotTopbar({ bot, tab = 'chat' }: { bot: string; tab?: BotTab }) {
  const { list, peers, factsOf } = useBotList()
  const brief = list.data?.bots.find(b => b.bot === bot)
  const parts = remoteParts(bot)
  const name = parts ? parts.bot : bot
  const shown = useBotLabel(bot, name)
  const registeredHandle = useBotUsername(bot, name)
  const handle = brief?.username || registeredHandle
  const host = parts ? parts.host : hostMap(peers.data?.peers ?? []).hostOf(bot)
  // A computer that is not answering, or not known, gets no buttons (as on its page).
  const reach = !parts || !remoteReachNote(parts.host, !!list.data, brief)
  const reg = useBotMenu()
  const menu = reg?.bot === bot ? reg : { bot, tab, remote: !!parts, disabled: !reach }
  return (
    <div className="topbar-bot" data-testid="topbar-bot">
      <BotPicture bot={bot} picture={brief?.picture} emoji={brief?.emoji} size="sm" className="size-8" status={brief ? rowMark(factsOf(brief)) : undefined} />
      <div className="topbar-bot-text">
        <h1 className="topbar-bot-name" title={`${shown !== name ? `${shown} · ` : ''}${name}@${host ?? '…'}${handle !== name ? ` · @${handle}` : ''}`}>{shown}<span className="botname-host" {...(shown !== name ? { 'data-testid': 'bot-id' } : {})}>{shown !== name ? `\u00a0${name}` : ''}@{host ?? '…'}</span>{handle !== name && <span className="botname-host" data-testid="topbar-handle">{'\u00a0·\u00a0'}@{handle}</span>}</h1>
        {brief?.description && <span className="truncate text-[11px] text-faint" data-testid="topbar-description">{brief.description}</span>}
        <BotRuns bot={brief} />
      </div>
      {reach && <ReachButtons bot={name} host={parts?.host} showText={false} />}
      <ConnectedBotPageMenu {...menu} />
    </div>
  )
}
