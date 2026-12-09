// A bot's page: Chat and Activity (the Activity page's list, components/ActivityFeed.tsx, under the
// bot's permission log; read-only for a bot on another computer), plus the Back-to-chat bar on
// sub-views (Board, Activity, Schedules, Memory, About, Settings).

import { ArrowLeftIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { usePageSDK } from '../usePageSDK.ts'
import { stripSuffix, THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { BOT_TABS, botTabHref, type BotTab } from '../bot-tabs.ts'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { ChatThread } from './ChatThread.tsx'
import { useChatVoice } from './ChatVoice.tsx'
import { StopSpeaking } from './talk-parts.tsx'
import { ChatSearchBar, ChatSearchButton, type BotChatSearch } from './ChatSearchBar.tsx'
import { ChatSharedButton, ChatSharedSheet, type BotChatShared } from './ChatSharedSheet.tsx'
import { ChatFilterMenu, type ChatChannels } from './ChatChannels.tsx'
import { ActivityFeed } from './ActivityFeed.tsx'
import { CanvasSplit } from '../canvas/CanvasPane.tsx'
import { PermissionLog, PermissionPrompts } from './PermissionPrompts.tsx'
import { SectionStack } from './Section.tsx'
import { RightNowSplit } from './RightNow.tsx'
import { Button } from './ui/button.tsx'

/** Clear back-to-chat control shown at the top of Board, Activity, Schedules, Memory, About and Settings. */
export function BotBackToChat({ bot, tab }: { bot: string; tab: BotTab }) {
  const label = BOT_TABS.find(t => t.id === tab)?.label
  return (
    <div className="mb-4 flex items-center gap-2" data-testid="bot-subview-bar">
      <Button asChild variant="ghost" size="sm" className="-ml-2 gap-1.5 text-muted-foreground hover:text-foreground">
        <Link to={botTabHref(bot, 'chat')} data-testid="back-to-chat">
          <ArrowLeftIcon className="size-4" aria-hidden="true" />
          Back to chat
        </Link>
      </Button>
      {label && (
        <>
          <span className="text-border" aria-hidden="true">/</span>
          <span className="text-sm font-medium text-foreground">{label}</span>
        </>
      )}
    </div>
  )
}

/**
 * Chat with the bot: one timeline of everything it received and sent. The operator's messages, on
 * the web "voice" thread (the one the Talk page shows) and on their own Telegram chat, are chat
 * bubbles; mail between bots, schedules and other people's Telegram are slim background rows
 * (components/ChatThread.tsx). The filter chooses what shows; it sits in the page's tab row
 * (BotTabBar `end`, from the page that owns `channels`), or above the chat when there is no tab
 * row (`filterHere`: the agent canvas's frame). Calling the bot is the Call button by its name;
 * the composer sends on the web thread. `rightNow` (a bot on this computer): what it is doing, beside
 * the chat on a wide screen and nothing elsewhere (components/RightNow.tsx). `fill`: the page is the window's
 * height (AppLayout), the list is the only thing that scrolls.
 */
export function BotChatTab({ bot, channels, chatSearch, chatShared, filterHere = false, rightNow = false, fill = false, sidePanel }: {
  bot: string; channels: ChatChannels; chatSearch: BotChatSearch; chatShared?: BotChatShared
  filterHere?: boolean; rightNow?: boolean; fill?: boolean; sidePanel?: { collapsed: boolean; onToggle: () => void }
}) {
  const { sdk, state, avail, lines, live, chatHistory, loadUntil, refreshThread, threadError } = usePageSDK({ profile: 'owner', bot })
  const { mic, note } = useChatVoice(sdk, state, avail)
  const { more, loading: loadingEarlier, load: loadEarlier } = chatHistory
  // Search in this chat: the bar, and the message it has stepped to (ChatThread scrolls to it and marks it).
  const { search, open: searching, close: closeSearch } = chatSearch
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null)
  const [reachNote, setReachNote] = useState<string | null>(null)
  const hitId = searching ? search.current?.id : undefined
  useEffect(() => {
    setReachNote(null)
    if (!hitId) { setFocus(null); return }
    let stale = false
    void loadUntil(hitId).then(ok => {
      if (stale) return
      if (ok) setFocus({ id: hitId, n: search.nudge })
      else setReachNote('That message could not be loaded.')
    })
    return () => { stale = true }
  }, [hitId, search.nudge])
  // A quoted reply was tapped: bring the original into view and mark it for a moment.
  const goTo = async (id: string): Promise<boolean> => {
    const ok = await loadUntil(id)
    if (!ok) return false
    const n = Date.now()
    setFocus({ id, n })
    setTimeout(() => setFocus(cur => (cur && cur.id === id && cur.n === n ? null : cur)), 2500)
    return true
  }
  const chat = (
    <CanvasSplit bot={bot} thread={THREAD} full={fill}>
      {/* The search button is in the tab row (BotTabBar `end`); only an open search takes a row. In the canvas frame there is no tab row: it sits here with the filter. */}
      {searching ? <ChatSearchBar search={search} onClose={closeSearch} />
        : filterHere && (
          <div className="bot-chat-bar mb-1.5 flex items-center justify-end gap-1">
            {channels.can && <ChatFilterMenu channels={channels} />}
            {chatShared && <ChatSharedButton bot={bot} shared={chatShared} />}
            <ChatSearchButton bot={bot} chat={chatSearch} />
          </div>
        )}
      {reachNote && <div className="note tiny faint" role="status">{reachNote}</div>}
      {threadError && <ErrorBox error={`voice thread: ${threadError}`} />}
      {channels.error && <div className="note tiny faint" aria-live="polite">Couldn't read Telegram, mail and schedules: {channels.error}</div>}
      {channels.note && <div className="note tiny faint" data-testid="channels-note">{channels.note}</div>}
      <ChatThread
        bot={bot}
        thread={THREAD}
        lines={lines}
        live={live}
        composer
        attach
        formatText={l => stripSuffix(l.text)}
        onSent={refreshThread}
        focus={focus}
        history={chatHistory}
        reactions
        replies
        onJumpTo={goTo}
        links
        // Down to the bottom of the screen, the composer last (and above a phone's keyboard). `fill`: the page is exactly
        // the window (AppLayout's chat shell), so CSS gives the list what is left; `fit` measures it by hand where it is not.
        fit={!fill}
        emptyText={`Nothing in ${bot}'s chat yet. Say hello.`}
        others={channels.others}
        filter={channels.filter}
        showSchedules={channels.showSchedules}
        youLabel="you"
        // A tool permission prompt waiting for an answer: from its own API only, never from a message.
        composerMic={mic}
        composerNote={<><PermissionPrompts bot={bot} /><StopSpeaking sdk={sdk} state={state} />{note()}</>}
      />
      {chatShared && (
        <ChatSharedSheet
          bot={bot}
          lines={lines}
          open={chatShared.open}
          onOpenChange={chatShared.setOpen}
          onJump={id => { chatShared.close(); void goTo(id) }}
          more={more}
          loadingEarlier={loadingEarlier}
          onLoadEarlier={loadEarlier}
        />
      )}
    </CanvasSplit>
  )
  return rightNow ? <RightNowSplit bot={bot} full={fill} collapsed={sidePanel?.collapsed} onToggle={sidePanel?.onToggle}>{chat}</RightNowSplit> : chat
}

/**
 * What the bot did: its chat, Telegram, mail, restarts and problems. The Activity page's list, filtered to it.
 * `readOnly`: a bot on another computer, its list read from there; its permission prompts are
 * answered there, so they are not shown here.
 */
export function BotActivityTab({ bot, readOnly = false }: { bot: string; readOnly?: boolean }) {
  return (
    <SectionStack>
      {!readOnly && <PermissionLog bot={bot} />}
      <ActivityFeed bot={bot} />
    </SectionStack>
  )
}
