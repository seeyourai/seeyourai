// A bot's page: its tab bar, and the two tabs that are new here, Chat and Activity (the Activity
// page's list, components/ActivityFeed.tsx, under the bot's permission log; read-only for a bot
// on another computer). The other tabs hold the page's existing panels,
// moved (views/BotPage.tsx).

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useChatThread } from '../useChatThread.ts'
import { stripSuffix, THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { BOT_TABS, botTabHref, type BotTab } from '../bot-tabs.ts'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { ChatThread } from './ChatThread.tsx'
import { ChatSearchBar, ChatSearchButton, type BotChatSearch } from './ChatSearchBar.tsx'
import { ChatSharedButton, ChatSharedSheet, type BotChatShared } from './ChatSharedSheet.tsx'
import { ChatFilterMenu, type ChatChannels } from './ChatChannels.tsx'
import { ActivityFeed } from './ActivityFeed.tsx'
import { CanvasSplit } from '../canvas/CanvasPane.tsx'
import { PermissionLog, PermissionPrompts } from './PermissionPrompts.tsx'
import { SectionStack } from './Section.tsx'
import { RightNowSplit } from './RightNow.tsx'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs.tsx'

/**
 * The tabs, as links: each is an address (cmd-click, Back), drawn as `Tabs` (the line style) with each trigger the
 * link itself. `end` sits at the right of the same row (the Chat tab's filter) and never moves: on a phone the
 * tabs scroll sideways beside it. `bot-tabs`, `bot-tab` and `on` stay as marker class names the media scenes look for.
 */
export function BotTabBar({ bot, tab, tabs = BOT_TABS, end }: { bot: string; tab: BotTab; tabs?: readonly (typeof BOT_TABS)[number][]; end?: ReactNode }) {
  // On a phone the tabs scroll sideways: the open one is brought into view (only sideways, never the page).
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const on = list.current?.querySelector<HTMLElement>('.bot-tab.on')
    if (on && list.current && list.current.scrollWidth > list.current.clientWidth) list.current.scrollBy({ left: on.getBoundingClientRect().left - list.current.getBoundingClientRect().left - 24 })
  }, [bot, tab])
  const nav = (
    <Tabs value={tab} className="-mb-px min-w-0 flex-1 gap-0">
      <TabsList ref={list} variant="line" aria-label={`${bot}'s page`}
        className="bot-tabs h-auto group-data-horizontal/tabs:h-auto flex-1 items-stretch [mask-image:linear-gradient(to_right,#000_calc(100%-20px),transparent)] w-full min-w-0 justify-start gap-0.5 overflow-x-auto rounded-none p-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map(t => {
          const on = t.id === tab
          return (
            <TabsTrigger key={t.id} value={t.id} asChild
              className="h-auto flex-none items-center last:mr-5 bg-transparent rounded-none px-2.5 py-2.25 text-[13.5px] desk:px-3.25 desk:text-sm text-muted-foreground group-data-horizontal/tabs:after:bottom-0 after:bg-brand data-[state=active]:text-foreground data-[state=active]:after:opacity-100">
              <Link className={`bot-tab${on ? ' on' : ''}`} to={botTabHref(bot, t.id)} current={on}>{t.label}</Link>
            </TabsTrigger>
          )
        })}
      </TabsList>
    </Tabs>
  )
  const line = 'mb-4 max-sm:mb-2 flex min-w-0 items-stretch border-b border-border'
  if (!end) return <div className={line}>{nav}</div>
  return <div className={`bot-tabs-row ${line}`}>{nav}<div className="bot-tabs-end flex flex-none items-center pl-1 max-sm:pl-0.5">{end}</div></div>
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
export function BotChatTab({ bot, channels, chatSearch, chatShared, filterHere = false, rightNow = false, fill = false }: { bot: string; channels: ChatChannels; chatSearch: BotChatSearch; chatShared?: BotChatShared; filterHere?: boolean; rightNow?: boolean; fill?: boolean }) {
  const { lines, live, error, refresh, more, loadingEarlier, earlierFailed, loadEarlier, loadUntil, seenAt } = useChatThread(bot, THREAD)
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
      {error && <ErrorBox error={`voice thread: ${error}`} />}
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
        onSent={refresh}
        focus={focus}
        history={{ more, loading: loadingEarlier, failed: earlierFailed, load: loadEarlier, seenAt }}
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
        composerNote={<PermissionPrompts bot={bot} />}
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
  return rightNow ? <RightNowSplit bot={bot} full={fill}>{chat}</RightNowSplit> : chat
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
