// A bot's page: its tab bar, and the two tabs that are new here, Chat and Activity. The other
// tabs hold the page's existing panels, moved (views/BotPage.tsx).

import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { useChatThread } from '../useChatThread.ts'
import { stripSuffix, THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { BOT_TABS, botTabHref, type BotTab } from '../bot-tabs.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { ChatThread } from './ChatThread.tsx'
import { AllChannelsChip, useAllChannels } from './AllChannels.tsx'

/** The tabs, as links: each is an address (cmd-click, Back). Scrolls sideways on a phone. */
export function BotTabBar({ bot, tab }: { bot: string; tab: BotTab }) {
  return (
    <nav className="bot-tabs" aria-label={`${bot}'s page`}>
      {BOT_TABS.map(t => (
        <Link key={t.id} className={`bot-tab${t.id === tab ? ' on' : ''}`} to={botTabHref(bot, t.id)}>{t.label}</Link>
      ))}
    </nav>
  )
}

/**
 * Chat with the bot: its web "voice" thread, the same one the Talk page's chat view shows, with
 * the All channels chip. Talking out loud is on the Talk page (the link beside the chip).
 */
export function BotChatTab({ bot }: { bot: string }) {
  const { lines, live, error, refresh } = useChatThread(bot, THREAD)
  const all = useAllChannels(bot)
  return (
    <div className="bot-chat">
      <div className="bot-chat-bar">
        <AllChannelsChip all={all} />
        <span className="spacer" />
        <Link className="chip" to={`/talk?bot=${encodeURIComponent(bot)}&mode=talk`}>🎙 Talk</Link>
      </div>
      {error && <ErrorBox error={`voice thread: ${error}`} />}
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
        others={all.others}
      />
    </div>
  )
}

/** What the bot did on Telegram, mail and schedules (GET /api/bot/<name>/activity), read-only. */
export function BotActivityTab({ bot }: { bot: string }) {
  const state = usePoll(() => api.botActivity(bot), 10_000, [bot])
  if (!state.data) return state.error ? <ErrorBox error={state.error} /> : <Loading what="Reading its activity" />
  return (
    <>
      {state.error && <ErrorBox error={state.error} />}
      <div className="tiny faint" style={{ marginBottom: 8 }}>Telegram, mail and schedules · newest at the bottom · read-only</div>
      {/* The same rows as Chat's All channels, with no web thread among them. */}
      <ChatThread bot={bot} thread={THREAD} lines={[]} others={state.data.items} readOnly fit
        emptyText={`Nothing from ${bot} on Telegram, mail or schedules yet.`} />
    </>
  )
}
