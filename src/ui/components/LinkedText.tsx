// A run of plain chat text, its web addresses as links (chat-links.ts finds
// them) and, when the bot is known, its board card ids as links to the card's
// page (card-ids.ts). DOM-free, so the dashboard's Mail view and the chat
// bubbles share it and the tests render it directly.

import { useMemo, type ReactNode } from 'react'
import { splitLinks } from '../chat-links.ts'
import { splitInlineCode } from '../chat-code.ts'
import { splitCardIds, type CardIds } from '../card-ids.ts'
import { taskHref } from '../bot-tabs.ts'
import { Link } from './bot-parts.tsx'
import { holdFocus, previewCard } from '../card-preview.ts'
import { useBotBoard } from '../useBotBoard.ts'
import { useWide } from './RightNow.tsx'
import { CardHover } from './CardHover.tsx'

function render(text: string, cards: CardIds | undefined, bot: string | undefined, peek = false): ReactNode[] {
  // `inline code` is set apart first, so an address or card id inside it stays plain code.
  return splitInlineCode(text).flatMap<ReactNode>((c, k) => c.kind === 'code'
    ? [<code key={`c${k}`} className="chat-inline-code">{c.code}</code>]
    : renderLinks(c.text, cards, bot, `${k}.`, peek))
}

function renderLinks(text: string, cards: CardIds | undefined, bot: string | undefined, at: string, peek: boolean): ReactNode[] {
  return splitLinks(text).map((p, i) => {
    if (p.kind === 'link') return <a key={at + i} className="chat-link" href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a>
    if (!cards || !bot) return p.text
    return splitCardIds(p.text, cards).map((c, j) => c.kind === 'card'
      ? (peek
        ? <CardHover key={`${at}${i}.${j}`} bot={bot} id={c.id}><Link className="chat-link" to={taskHref(bot, c.id)} onMouseDown={e => holdFocus(e, bot)} onClick={e => previewCard(e, bot, c.id)}>{c.text}</Link></CardHover>
        : <Link key={`${at}${i}.${j}`} className="chat-link" to={taskHref(bot, c.id)} onMouseDown={e => holdFocus(e, bot)} onClick={e => previewCard(e, bot, c.id)}>{c.text}</Link>)
      : c.text)
  })
}

/** The same, reading the bot's board for its prefixes and which cards exist (one poll per bot, shared). */
function WithCards({ text, bot }: { text: string; bot: string }) {
  const { data: board } = useBotBoard(bot)
  const cards = useMemo<CardIds | undefined>(() => board?.exists && board.prefix
    ? { prefix: board.prefix, aliases: board.prefixAliases ?? [], ids: board.tasks.map(t => t.id) }
    : undefined, [board])
  const wide = useWide()
  return <>{render(text, cards, bot, wide)}</>
}

/**
 * `text`, with `inline code` marked and each http(s) address an <a> that opens a new tab when `links`
 * is on; off, the plain text (its inline code still marked). Built as React elements (never HTML), and
 * the href is the parsed http(s) URL. In a chat bubble a tap on a link is the
 * link's: the double-tap 👍 ignores it (ChatThread's ownGesture). Given the
 * `bot` whose chat it is, a card id of that bot's board is a link too, opening
 * the card's page inside the app.
 */
export function LinkedText({ text, links, bot }: { text: string; links: boolean; bot?: string }) {
  if (!links) return <>{splitInlineCode(text).map((c, i) => (c.kind === 'code' ? <code key={i} className="chat-inline-code">{c.code}</code> : c.text))}</>
  if (bot) return <WithCards text={text} bot={bot} />
  return <>{render(text, undefined, undefined)}</>
}
