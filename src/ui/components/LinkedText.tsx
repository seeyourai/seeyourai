// A run of plain chat text, its web addresses as links (chat-links.ts finds
// them) and, when the bot is known, its board card ids as links to the card's
// page (card-ids.ts). DOM-free, so the dashboard's Mail view and the chat
// bubbles share it and the tests render it directly.

import { useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { splitLinks } from '../chat-links.ts'
import { splitInlineCode } from '../chat-code.ts'
import { splitCardIds, type CardIds } from '../card-ids.ts'
import { splitMentions } from '../chat-mentions.ts'
import { botTabHref, taskHref } from '../../lib/core/bot-tabs.ts'
import { namesVersion, registeredBotNames, subscribeNames } from '../bot-identity.ts'
import type { BotNames } from '../../agents/view.ts'
import { Link } from './bot-parts.tsx'
import { holdFocus, previewCard } from '../card-preview.ts'
import { useBotBoard } from '../useBotBoard.ts'
import { useComputer } from '../use-media.ts'
import { CardHover } from './CardHover.tsx'

function renderMentions(text: string, bots: readonly BotNames[], at: string): ReactNode[] {
  if (bots.length === 0 || !text.includes('@')) return [text]
  return splitMentions(text, bots).map((m, k) => m.kind === 'mention'
    ? (
      <Link
        key={`${at}m${k}`}
        className="chat-mention inline-flex items-center rounded bg-brand/12 px-1 py-0.5 font-medium text-brand hover:underline"
        to={botTabHref(m.bot, 'chat')}
        data-testid="chat-mention"
        data-mention-bot={m.bot}
        title={m.displayName ? `${m.displayName} (@${m.username})` : `@${m.username}`}
      >
        {m.text}
      </Link>
    )
    : m.text)
}

function render(text: string, cards: CardIds | undefined, bot: string | undefined, bots: readonly BotNames[], peek = false, bare = false): ReactNode[] {
  // `inline code` is set apart first, so an address, card id, or @mention inside it stays plain code.
  return splitInlineCode(text).flatMap<ReactNode>((c, k) => c.kind === 'code'
    ? [<code key={`c${k}`} className="chat-inline-code">{c.code}</code>]
    : renderLinks(c.text, cards, bot, bots, `${k}.`, peek, bare))
}

function renderLinks(text: string, cards: CardIds | undefined, bot: string | undefined, bots: readonly BotNames[], at: string, peek: boolean, bare = false): ReactNode[] {
  return splitLinks(text, true, bare).map((p, i) => {
    if (p.kind === 'link') return p.href.startsWith('/')
      ? <Link key={at + i} className="chat-link" to={p.href}>{p.text}</Link>
      : <a key={at + i} className="chat-link" href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a>
    if (!cards || !bot) return renderMentions(p.text, bots, `${at}${i}.`)
    return splitCardIds(p.text, cards).map((c, j) => c.kind === 'card'
      ? (peek
        ? <CardHover key={`${at}${i}.${j}`} bot={bot} id={c.id}><Link className="chat-link" to={taskHref(bot, c.id)} onMouseDown={e => holdFocus(e, bot)} onClick={e => previewCard(e, bot, c.id)}>{c.text}</Link></CardHover>
        : <Link key={`${at}${i}.${j}`} className="chat-link" to={taskHref(bot, c.id)} onMouseDown={e => holdFocus(e, bot)} onClick={e => previewCard(e, bot, c.id)}>{c.text}</Link>)
      : renderMentions(c.text, bots, `${at}${i}.${j}.`))
  })
}

/** The same, reading the bot's board for its prefixes and which cards exist (one poll per bot, shared). */
function WithCards({ text, bot, bots, bare }: { text: string; bot: string; bots: readonly BotNames[]; bare?: boolean }) {
  const { data: board } = useBotBoard(bot)
  const cards = useMemo<CardIds | undefined>(() => board?.exists && board.prefix
    ? { prefix: board.prefix, aliases: board.prefixAliases ?? [], ids: board.tasks.map(t => t.id) }
    : undefined, [board])
  const wide = useComputer()
  return <>{render(text, cards, bot, bots, wide, bare)}</>
}

/** Subscribe to registered bot names only when the text actually contains `@`. */
function WithRegisteredMentions({ text, bot, bare }: { text: string; bot?: string; bare?: boolean }) {
  useSyncExternalStore(subscribeNames, namesVersion, namesVersion)
  const bots = registeredBotNames()
  if (bot) return <WithCards text={text} bot={bot} bots={bots} bare={bare} />
  return <>{render(text, undefined, undefined, bots, false, bare)}</>
}

/**
 * `text`, with `inline code` marked and each http(s) address an <a> that opens a new tab when `links`
 * is on; off, the plain text (its inline code still marked). Built as React elements (never HTML), and
 * the href is the parsed http(s) URL. `bare`: a host name with a known TLD (example.com) links too, to https. In a chat bubble a tap on a link is the
 * link's: the double-tap 👍 ignores it (ChatThread's ownGesture). Given the
 * `bot` whose chat it is, a card id of that bot's board is a link too, opening
 * the card's page inside the app; known `@username` mentions link to that agent's chat.
 */
export function LinkedText({ text, links, bot, bots: givenBots, bare }: { text: string; links: boolean; bot?: string; bots?: readonly BotNames[]; bare?: boolean }) {
  if (!links) return <>{splitInlineCode(text).map((c, i) => (c.kind === 'code' ? <code key={i} className="chat-inline-code">{c.code}</code> : c.text))}</>
  if (givenBots) {
    if (bot) return <WithCards text={text} bot={bot} bots={givenBots} bare={bare} />
    return <>{render(text, undefined, undefined, givenBots, false, bare)}</>
  }
  if (text.includes('@')) return <WithRegisteredMentions text={text} bot={bot} bare={bare} />
  if (bot) return <WithCards text={text} bot={bot} bots={[]} bare={bare} />
  return <>{render(text, undefined, undefined, [], false, bare)}</>
}
