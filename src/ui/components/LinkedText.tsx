// A run of plain chat text, its web addresses as links (chat-links.ts finds
// them) and, when the bot is known, its board card ids as links to the card's
// page (card-ids.ts). DOM-free, so the dashboard's Mail view and the chat
// bubbles share it and the tests render it directly.

import { useMemo, type ReactNode } from 'react'
import { splitLinks } from '../chat-links.ts'
import { splitCardIds, type CardIds } from '../card-ids.ts'
import { taskHref } from '../bot-tabs.ts'
import { Link } from './bot-parts.tsx'
import { useBotBoard } from '../useBotBoard.ts'

function render(text: string, cards: CardIds | undefined, bot: string | undefined): ReactNode[] {
  return splitLinks(text).map((p, i) => {
    if (p.kind === 'link') return <a key={i} className="chat-link" href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a>
    if (!cards || !bot) return p.text
    return splitCardIds(p.text, cards).map((c, j) => c.kind === 'card'
      ? <Link key={`${i}.${j}`} className="chat-link" to={taskHref(bot, c.id)}>{c.text}</Link>
      : c.text)
  })
}

/** The same, reading the bot's board for its prefixes and which cards exist (one poll per bot, shared). */
function WithCards({ text, bot }: { text: string; bot: string }) {
  const { data: board } = useBotBoard(bot)
  const cards = useMemo<CardIds | undefined>(() => board?.exists && board.prefix
    ? { prefix: board.prefix, aliases: board.prefixAliases ?? [], ids: board.tasks.map(t => t.id) }
    : undefined, [board])
  return <>{render(text, cards, bot)}</>
}

/**
 * `text`, with each http(s) address an <a> that opens a new tab when `links`
 * is on; off, exactly the plain text. Built as React elements (never HTML), and
 * the href is the parsed http(s) URL. In a chat bubble a tap on a link is the
 * link's: the double-tap 👍 ignores it (ChatThread's ownGesture). Given the
 * `bot` whose chat it is, a card id of that bot's board is a link too, opening
 * the card's page inside the app.
 */
export function LinkedText({ text, links, bot }: { text: string; links: boolean; bot?: string }) {
  if (!links) return <>{text}</>
  if (bot) return <WithCards text={text} bot={bot} />
  return <>{render(text, undefined, undefined)}</>
}
