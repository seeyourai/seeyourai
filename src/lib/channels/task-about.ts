// The first line of a chat message sent from a card's page ("Message <bot> about this"): which card
// the person is talking about. `[about TASK-12 "Card title"]`, a blank line, then what they wrote.
// One module builds it and reads it back, so the page that sends it, the chat that draws it as a
// chip and the tests agree. Nothing here touches the card: the line only travels in the message.
//
// A title cannot break or forge the line: `"`, `[` and `]` are swapped for `'`, `(` and `)`, control
// characters and line breaks become spaces, runs of spaces collapse, and it is cut at TITLE_MAX.
// An id that is not plain (letters, digits, `.`, `_`, `-`) is refused, not repaired.

export const TITLE_MAX = 80
const ID_RE = /^[A-Za-z0-9._-]{1,40}$/
// At the very start only. The title holds no `"`, `[`, `]` or line break, so this never over-reads.
const MARKER_RE = /^\[about ([A-Za-z0-9._-]{1,40}) "([^"[\]\r\n]*)"\](?:\r?\n\r?\n?|$)/

/** A title safe to put between the quotes. */
export function cleanTitle(raw: string): string {
  const t = raw
    .replace(/"/g, "'").replace(/\[/g, '(').replace(/\]/g, ')')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ').trim()
  return t.length <= TITLE_MAX ? t : `${t.slice(0, TITLE_MAX - 1).trimEnd()}…`
}

/** The marker line for a card, or null when the id is not a plain card id. */
export function aboutLine(id: string, title: string): string | null {
  return ID_RE.test(id) ? `[about ${id} "${cleanTitle(title)}"]` : null
}

/** The message to send: the marker line, a blank line, the person's text. Null when the id is not plain. */
export function aboutMessage(id: string, title: string, text: string): string | null {
  const line = aboutLine(id, title)
  return line === null ? null : `${line}\n\n${text}`
}

export interface About { id: string; title: string; rest: string }

/** The card a message is about and the rest of it, or null when it does not start with the marker. */
export function parseAbout(text: string): About | null {
  const m = MARKER_RE.exec(text)
  return m ? { id: m[1]!, title: m[2]!, rest: text.slice(m[0].length) } : null
}

/** The shape of a chat line this module needs. */
export interface AboutLine { direction: 'in' | 'out'; text: string }

/**
 * The conversation about one card: each of the person's messages that begins with this card's marker,
 * and the bot's lines after it until the person's next message. The newest `cap` lines.
 */
export function conversationAbout<L extends AboutLine>(lines: readonly L[], id: string, cap = 10): L[] {
  const out: L[] = []
  let on = false
  for (const l of lines) {
    if (l.direction === 'in') on = parseAbout(l.text)?.id.toLowerCase() === id.toLowerCase()
    if (on) out.push(l)
  }
  return out.slice(-cap)
}
