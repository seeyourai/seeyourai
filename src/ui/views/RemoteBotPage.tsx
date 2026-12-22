// A bot on another computer (`bot@host`), on THIS dashboard: its picture, name@host and the Call
// and Text buttons, then the tabs this computer can fetch from that one (bot-tabs.ts REMOTE_TABS):
// Chat, with the full mixed list and chips, and Board, Activity and Schedules, read-only. Those
// are the local tabs' own components with `readOnly`: no control that changes anything is drawn,
// and a line says where it can be changed. Everything goes through this computer, which the
// person signed in to: the browser never calls the other computer. No inventory and no live
// state are asked for (they are that computer's), so nothing here waits on an answer that cannot
// come. A computer that is not answering gets one plain line instead of the tabs; one that is
// too old for a tab, or will not let this one read it, gets that tab's own plain line.

import type { BotBrief } from '../api.ts'
import { useBots } from '../useBotList.ts'
import { nameSaysMaintainer } from '../../host/view.ts'
import { ActivityView } from './ActivityView.tsx'
import { BotBackToChat, BotChatTab } from '../components/BotTabs.tsx'
import { ConnectedBotPageMenu, useProvideBotMenu, type BotMenuConfig } from '../components/BotPageMenu.tsx'
import { BoardTab } from '../components/BoardTab.tsx'
import { SchedulesPage } from './SchedulesPage.tsx'
import { useChatChannels } from '../components/ChatChannels.tsx'
import { useBotChatSearch } from '../components/ChatSearchBar.tsx'
import { useBotChatShared } from '../components/ChatSharedSheet.tsx'
import { BotRuns } from '../components/BotRuns.tsx'
import { BotPageTitle } from '../components/BotPageTitle.tsx'
import { remoteParts, remoteReachNote, remoteTabNote, type BotTab } from '../../lib/core/bot-tabs.ts'
import { oldVersionFor } from '../../session/view.ts'
import { isEmbed } from '../embed.ts'
import { WorkerStewardChat } from '../components/WorkerStewardChat.tsx'
import { Loading, ReadOnlyNote, RemoteNote } from '../components/basics.tsx'

export function RemoteBotPage({ bot, tab }: { bot: string; tab: BotTab }) {
  // The list this computer already keeps (other computers' bots come from its own calls to them).
  const list = useBots()
  const entry = list.data?.bots.find(b => b.bot === bot)
  const embed = typeof location !== 'undefined' && isEmbed(location.search)
  // A worker's Steward has a chat of its own. Until the list says whether this is one, neither chat is opened.
  if (!list.data && !list.error && nameSaysMaintainer(bot)) return <Loading />
  if (entry?.workerSteward) return <WorkerStewardChat key={bot} entry={entry} embed={embed} />
  return <RemoteBotView bot={bot} tab={tab} listed={!!list.data} entry={entry} embed={embed} />
}

/** The page, from what is known: drawn the same on the server (tests) as in the browser. */
export function RemoteBotView({ bot, tab, listed, entry, embed = false }: {
  bot: string
  tab: BotTab
  /** This computer's bot list has been read (until then nothing is said about the other computer). */
  listed: boolean
  entry?: Pick<BotBrief, 'bot' | 'running' | 'remote' | 'picture' | 'emoji'> & Partial<Pick<BotBrief, 'startedVersion' | 'model' | 'effort' | 'effortSetting' | 'observedModel' | 'observedModelAt' | 'provider'>>
  embed?: boolean
}) {
  const parts = remoteParts(bot)
  // Read only while the Chat tab is open (null reads nothing); `can` turns on once that computer answers.
  const channels = useChatChannels(parts && tab === 'chat' ? bot : null)
  const chatSearch = useBotChatSearch(bot)
  const chatShared = useBotChatShared(bot)
  const down = parts ? remoteReachNote(parts.host, listed, entry) : null
  const menuConfig: BotMenuConfig | null = parts && !embed ? {
    bot,
    tab,
    remote: true,
    disabled: !!down,
    chatSearch,
    chatShared,
    channels,
  } : null
  useProvideBotMenu(menuConfig)
  if (!parts) return null
  const { bot: name, host } = parts
  const elsewhere = remoteTabNote(name, host, tab)
  const status = !entry || down ? 'off' : entry.running ? 'online' : 'off'
  const shown = !down && !elsewhere
  const chat = shown && tab === 'chat'
  // Started on a different version than that computer runs now; quiet, and nothing when either is unknown.
  const oldText = !down && entry ? oldVersionFor(entry, undefined) : null
  return (
    <>
      {!embed && (
        <>
          <BotPageTitle bot={bot} name={name} host={host} picture={entry?.picture} emoji={entry?.emoji}
            status={listed ? status : undefined} reach={!down} runs={!down && entry ? <BotRuns bot={entry} /> : undefined}
            menu={menuConfig ? <ConnectedBotPageMenu {...menuConfig} /> : undefined} />
          {!down && tab !== 'chat' && <BotBackToChat bot={bot} tab={tab} />}
        </>
      )}
      {oldText && <p className="m-0 mb-3 text-xs text-muted-foreground" data-testid="old-version">{oldText}</p>}
      {down ? <RemoteNote>{down}</RemoteNote>
        : elsewhere ? <RemoteNote>{elsewhere}</RemoteNote>
        : chat ? <BotChatTab bot={bot} channels={channels} chatSearch={chatSearch} chatShared={chatShared} filterHere={embed} fill={!embed} />
        : shown ? (
          // Board, Activity and Schedules, read from that computer: said once, above the tab, so it
          // shows while it loads and when that computer cannot answer too.
          <>
            <div className="mb-3"><ReadOnlyNote host={host} /></div>
            {tab === 'board' ? <BoardTab bot={bot} readOnly />
              : tab === 'activity' ? <ActivityView bot={bot} readOnly />
              : tab === 'schedules' ? <SchedulesPage bot={bot} readOnly />
              : null}
          </>
        )
        : null}
    </>
  )
}
