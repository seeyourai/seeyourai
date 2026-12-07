// REPLY TO A MESSAGE in the web chat (a quote). Pure: the host, the remote proxy, the web channel
// server and the React app all use THIS code.
//
// A reply is an ordinary message line with one more field, `replyTo: "<id of the message it answers>"`.
// Nothing else is stored: the quote is drawn from the target when the thread is read. A reader that
// does not know the field shows the message as it always did.

import { isMessageId } from './chat-reactions.ts'

/** How much of the target the bot is told. */
export const REPLY_NOTE_CHARS = 120
/** How much of it a bubble's header or the composer's strip holds (CSS clips it to one line). */
export const REPLY_SNIPPET_CHARS = 120

/** The shape of a message id we will store as `replyTo`. */
export const isReplyTo = (id: unknown): id is string => isMessageId(id)

/** What a snippet needs of a message. */
export interface Quotable {
  id?: string
  direction: 'in' | 'out'
  text: string
}

/**
 * The first ~`max` characters of a message on ONE line. A shared file or picture shows as
 * `[picture]` / `[file]`, never as its path.
 */
export function replySnippet(text: unknown, max = REPLY_SNIPPET_CHARS): string {
  const t = String(text ?? '')
    .replace(/\[attached image: [^\]\n]*\]/g, '[picture]')
    .replace(/\[attached file: [^\]\n]*\]/g, '[file]')
    .replace(/\s+/g, ' ')
    .trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/**
 * `id` if it has the shape of a message id AND names a message in `messages` (a line without a
 * direction, such as a reaction, does not count); else undefined: the field is dropped, never
 * stored and never an error.
 */
export function validReplyTo(id: unknown, messages: readonly Quotable[]): string | undefined {
  if (!isReplyTo(id)) return undefined
  return messages.some(m => m && m.id === id && (m.direction === 'in' || m.direction === 'out')) ? id : undefined
}

/** The line that tells the bot which message a person's message answers. */
export function replyNote(target: Pick<Quotable, 'direction' | 'text'>): string {
  const whose = target.direction === 'out' ? 'your earlier message' : 'their own earlier message'
  // A straight quote would end the quoted text early.
  const quote = replySnippet(target.text, REPLY_NOTE_CHARS).replace(/"/g, "'")
  return `[replying to ${whose}: "${quote}"]`
}

/**
 * The line to put before a person's message for the bot, or '' when the message is not a reply
 * or its target is not in `records` (parsed thread lines). One lookup here, so the bot needs none.
 */
export function replyNoteFor(records: readonly unknown[], rec: { replyTo?: unknown }): string {
  const id = validReplyTo(rec.replyTo, records as readonly Quotable[])
  if (!id) return ''
  const target = (records as readonly Quotable[]).find(m => m && m.id === id && (m.direction === 'in' || m.direction === 'out'))
  return target ? `${replyNote(target)}\n` : ''
}
