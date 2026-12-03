// A run of plain chat text, its web addresses as links (chat-links.ts finds
// them). DOM-free, so the dashboard's Mail view and the chat bubbles share
// it and the tests render it directly.

import { splitLinks } from '../chat-links.ts'

/**
 * `text`, with each http(s) address an <a> that opens a new tab when `links`
 * is on; off, exactly the plain text. Built as React elements (never HTML), and
 * the href is the parsed http(s) URL. In a chat bubble a tap on a link is the
 * link's: the double-tap 👍 ignores it (ChatThread's ownGesture).
 */
export function LinkedText({ text, links }: { text: string; links: boolean }) {
  if (!links) return <>{text}</>
  return (
    <>
      {splitLinks(text).map((p, i) => p.kind === 'link'
        ? <a key={i} className="chat-link" href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a>
        : p.text)}
    </>
  )
}
