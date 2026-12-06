// A bot on another computer (`bot@host`), on THIS dashboard: its picture, name@host and the Call
// and Text buttons, then the tabs this computer can fetch from that one (bot-tabs.ts REMOTE_TABS:
// Chat today, with the full mixed list and chips). Everything goes through this computer, which
// the person signed in to: the browser never calls the other computer. No inventory and no live
// state are asked for (they are that computer's), so nothing here waits on an answer that cannot
// come. A computer that is not answering gets one plain line instead of the tabs.

import type { BotBrief } from '../api.ts'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { BotPicture } from '../components/BotPicture.tsx'
import { ReachButtons } from '../components/ReachButtons.tsx'
import { BotChatTab, BotTabBar } from '../components/BotTabs.tsx'
import { remoteParts, remoteReachNote, remoteTabNote, remoteTabs, type BotTab } from '../bot-tabs.ts'
import { isEmbed } from '../embed.ts'

export function RemoteBotPage({ bot, tab }: { bot: string; tab: BotTab }) {
  // The list this computer already keeps (other computers' bots come from its own calls to them).
  const list = usePoll(() => api.bots(), 30_000, [bot])
  const entry = list.data?.bots.find(b => b.bot === bot)
  const embed = typeof location !== 'undefined' && isEmbed(location.search)
  return <RemoteBotView bot={bot} tab={tab} listed={!!list.data} entry={entry} embed={embed} />
}

/** The page, from what is known: drawn the same on the server (tests) as in the browser. */
export function RemoteBotView({ bot, tab, listed, entry, embed = false }: {
  bot: string
  tab: BotTab
  /** This computer's bot list has been read (until then nothing is said about the other computer). */
  listed: boolean
  entry?: Pick<BotBrief, 'bot' | 'running' | 'remote' | 'picture' | 'emoji'>
  embed?: boolean
}) {
  const parts = remoteParts(bot)
  if (!parts) return null
  const { bot: name, host } = parts
  const down = remoteReachNote(host, listed, entry)
  const elsewhere = remoteTabNote(name, host, tab)
  const status = !entry || down ? 'off' : entry.running ? 'online' : 'off'
  return (
    <>
      {!embed && (
        <>
          <div data-testid="bot-title" className="flex items-center gap-3 mb-3.5">
            <BotPicture bot={bot} picture={entry?.picture} emoji={entry?.emoji} size="lg" status={listed ? status : undefined} />
            <h1 className="m-0 mb-1 text-[26px] tracking-[-0.02em] min-w-0">
              {name}<span className="botname-host text-[18px] max-sm:block max-sm:text-[15px]">@{host}</span>
            </h1>
            <span className="flex-auto" />
            {!down && <ReachButtons bot={name} host={host} />}
          </div>
          {!down && <BotTabBar bot={bot} tab={tab} tabs={remoteTabs()} />}
        </>
      )}
      {down ? <div className="note small muted" data-testid="remote-note">{down}</div>
        : elsewhere ? <div className="note small muted" data-testid="remote-note">{elsewhere}</div>
        : tab === 'chat' ? <BotChatTab bot={bot} />
        : null}
    </>
  )
}
