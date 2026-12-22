import { ArrowLeftIcon } from 'lucide-react'
import type { FoundMessage } from '../chat-search.ts'
import { useEffect, useState } from 'react'
import { usePageSDK } from '../usePageSDK.ts'
import { stripSuffix, THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { BOT_TABS, botTabHref, type BotTab } from '../../lib/core/bot-tabs.ts'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { ChatThread } from './ChatThread.tsx'
import { useChatVoice } from './ChatVoice.tsx'
import { useLiveCallBot } from '../CallSession.tsx'
import { ChatSearchBar, ChatSearchButton, type BotChatSearch } from './ChatSearchBar.tsx'
import { ChatSharedButton, ChatSharedSheet, type BotChatShared } from './ChatSharedSheet.tsx'
import { ChatFilterMenu, type ChatChannels } from './ChatChannels.tsx'
import { CanvasSplit } from '../canvas/CanvasPane.tsx'
import { PermissionPrompts } from './PermissionPrompts.tsx'
import { DeviceApprovals } from './DeviceApprovals.tsx'
import { canGoBackToChat, canvasViewLabel, useCanvasNavigation } from '../canvas/navigation.ts'
import type { CanvasView } from '../../canvas/index.ts'
import { botLabel } from '../bot-identity.ts'
import { navigate } from '../hooks.ts'
import { RightNowSplit } from './RightNow.tsx'
import { Button } from './ui/button.tsx'
import { useChatThread } from '../useChatThread.ts'
import { useJumpTo } from '../useJumpTo.ts'
import { useBotLabel } from '../useBotLabel.ts'

/** The agent's chat reads the bot list's busy word for its turn blocks. */
const TURNS_FROM_LIST = {}

/** Clear back-to-chat control shown at the top of Board, Activity, Schedules, Memory, About and Settings. */
export function BotBackToChat({ bot, tab, openedView }: { bot: string; tab: BotTab; openedView?: CanvasView }) {
  if (openedView) {
    return (
      <div className="mb-4">
        <Button variant="outline" size="sm" className="max-w-full rounded-full" onClick={() => (canGoBackToChat() ? history.back() : navigate(botTabHref(bot, 'chat')))}>
          <span className="truncate">{botLabel(bot)} opened {canvasViewLabel(openedView)}</span>
          <span aria-hidden="true">·</span> Back
        </Button>
      </div>
    )
  }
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

/** A search hit in another thread of the agent: that thread, read only, scrolled to the message. */
function ThreadPeek({ bot, thread, hitId, nudge }: { bot: string; thread: string; hitId: string; nudge: number }) {
  const t = useChatThread(bot, thread, false, { viewing: false })
  const { focus, goTo } = useJumpTo(t.loadUntil)
  // Not before the thread's first lines are in: until then there is nothing to reach the message from.
  const ready = t.lines.length > 0
  useEffect(() => { if (ready) void goTo(hitId) }, [hitId, nudge, thread, goTo, ready])
  return (
    <ChatThread bot={bot} thread={thread} lines={t.lines} readOnly links fit youLabel="you"
      history={{ more: t.more, loading: t.loadingEarlier, failed: t.earlierFailed, load: t.loadEarlier, seenAt: undefined }}
      focus={focus} emptyText="Nothing in this thread." />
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
export function BotChatTab({ bot, channels, chatSearch, chatShared, filterHere = false, rightNow = false, fill = false, sidePanel, found, shown = true }: {
  bot: string; channels: ChatChannels; chatSearch: BotChatSearch; chatShared?: BotChatShared
  /** A message the search on Home found: shown when the chat opens. */
  found?: FoundMessage
  /** False while the agent's Terminal shows in its place: what arrives then is not read yet. */
  shown?: boolean
  filterHere?: boolean; rightNow?: boolean; fill?: boolean; sidePanel?: { collapsed: boolean; onToggle: () => void }
}) {
  useCanvasNavigation(bot)
  const { sdk, state, avail, lines, live, chatHistory, loadUntil, refreshThread, threadError } = usePageSDK({ profile: 'owner', bot, viewing: shown })
  const label = useBotLabel(bot)
  const inCall = useLiveCallBot() !== null
  const { mic, note } = useChatVoice(sdk, state, avail)
  const { more, loading: loadingEarlier, load: loadEarlier } = chatHistory
  // Search in this chat: the bar, and the message it has stepped to (ChatThread scrolls to it and marks it).
  const { search, open: searching, close: closeSearch } = chatSearch
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null)
  const [reachNote, setReachNote] = useState<string | null>(null)
  // A message found on Home, in another thread than this one: that thread, read only, until the reader comes back.
  const foundElsewhere = !searching && found && found.thread !== THREAD ? found : null
  const elsewhere = searching && search.scope === 'all' && search.current?.thread && search.current.thread !== THREAD ? { thread: search.current.thread, id: search.current.id } : foundElsewhere
  const hitId = searching && !elsewhere ? search.current?.id : undefined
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
  // A message found on Home, in this thread: scrolled to once the thread's first lines are in.
  const ready = lines.length > 0
  useEffect(() => {
    if (!found || found.thread !== THREAD || !ready) return
    void goTo(found.id).then(ok => { if (!ok) setReachNote('That message could not be loaded.') })
  }, [found?.id, found?.thread, ready])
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
      {foundElsewhere && (
        <div className="mb-1.5 flex items-center gap-2 text-xs text-muted-foreground" data-testid="found-elsewhere">
          <span>Another thread, read only.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => navigate(botTabHref(bot, 'chat'), { replace: true })}>Back to chat</Button>
        </div>
      )}
      {elsewhere && <ThreadPeek bot={bot} thread={elsewhere.thread} hitId={elsewhere.id} nudge={search.nudge} />}
      {threadError && <ErrorBox error={`voice thread: ${threadError}`} />}
      {channels.error && <div className="note tiny faint" aria-live="polite">Couldn't read Telegram, mail and schedules: {channels.error}</div>}
      {channels.note && <div className="note tiny faint" data-testid="channels-note">{channels.note}</div>}
      <div className={elsewhere ? 'hidden' : 'contents'}>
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
        emptyText={`Nothing in ${label}'s chat yet. Say hello.`}
        others={channels.others}
        filter={channels.filter}
        // One block per turn: each answer carries its state and what it made (chat-turns.ts).
        turns={TURNS_FROM_LIST}
        showSchedules={channels.showSchedules}
        youLabel="you"
        // A tool permission prompt waiting for an answer: from its own API only, never from a message.
        // While a call is live the microphone is the call's: no second mic here (Send stays; the call
        // float leads back to the call).
        composerMic={inCall ? null : mic}
        composerNote={<><PermissionPrompts bot={bot} /><DeviceApprovals bot={bot} />{note()}</>}
      />
      </div>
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
