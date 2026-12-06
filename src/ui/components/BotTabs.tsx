// A bot's page: its tab bar, and the two tabs that are new here, Chat and Activity (the Activity
// page's list, components/ActivityFeed.tsx, under the bot's permission log). The other tabs hold the page's existing panels,
// moved (views/BotPage.tsx).

import { useChatThread } from '../useChatThread.ts'
import { stripSuffix, THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { BOT_TABS, botTabHref, type BotTab } from '../bot-tabs.ts'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { ChatThread } from './ChatThread.tsx'
import { ChatFilterChips, useChatChannels } from './ChatChannels.tsx'
import { ActivityFeed } from './ActivityFeed.tsx'
import { CanvasSplit } from '../canvas/CanvasPane.tsx'
import { PermissionLog, PermissionPrompts } from './PermissionPrompts.tsx'
import { SectionStack } from './Section.tsx'

/** The tabs, as links: each is an address (cmd-click, Back). Scrolls sideways on a phone. */
export function BotTabBar({ bot, tab, tabs = BOT_TABS }: { bot: string; tab: BotTab; tabs?: readonly (typeof BOT_TABS)[number][] }) {
  return (
    <nav className="bot-tabs" aria-label={`${bot}'s page`}>
      {tabs.map(t => (
        <Link key={t.id} className={`bot-tab${t.id === tab ? ' on' : ''}`} to={botTabHref(bot, t.id)}>{t.label}</Link>
      ))}
    </nav>
  )
}

/**
 * Chat with the bot: one timeline of everything it received and sent. The operator's messages, on
 * the web "voice" thread (the one the Talk page shows) and on their own Telegram chat, are chat
 * bubbles; mail between bots, schedules and other people's Telegram are slim background rows
 * (components/ChatThread.tsx). The chips choose what shows. Talking out loud is on the Talk page
 * (the link beside the chips); the composer sends on the web thread.
 */
export function BotChatTab({ bot }: { bot: string }) {
  const { lines, live, error, refresh } = useChatThread(bot, THREAD)
  const channels = useChatChannels(bot)
  return (
    <CanvasSplit bot={bot} thread={THREAD}>
      <div className="bot-chat-bar">
        <ChatFilterChips channels={channels} />
        <span className="spacer" />
        <Link className="chip" to={`/talk?bot=${encodeURIComponent(bot)}&mode=talk`}>🎙 Talk</Link>
      </div>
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
        reactions
        links
        // Down to the bottom of the screen, the composer last (and above a phone's keyboard).
        fit
        emptyText={`Nothing in ${bot}'s chat yet. Say hello.`}
        others={channels.others}
        filter={channels.filter}
        youLabel="you"
        // A tool permission prompt waiting for an answer: from its own API only, never from a message.
        composerNote={<PermissionPrompts bot={bot} />}
      />
    </CanvasSplit>
  )
}

/** What the bot did: its chat, Telegram, mail, restarts and problems. The Activity page's list, filtered to it. */
export function BotActivityTab({ bot }: { bot: string }) {
  return (
    <SectionStack>
      <PermissionLog bot={bot} />
      <ActivityFeed bot={bot} />
    </SectionStack>
  )
}
