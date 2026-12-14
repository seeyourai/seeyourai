// Who a message in the Chat timeline is between, by name. A Telegram chat is known to the host
// only by a number unless someone wrote in it, so a number is never shown: where no name is
// known the page says "Telegram user". The operator is called by the chat's own "you" label,
// whichever channel they are on. Pure and import-free (chat-timeline.ts, the tests).

import type { ChannelItem } from './chat-activity.ts'

const NUMBER = /^-?\d+$/

/** The label for someone on Telegram: the name when it is one, else a neutral label (never the number). */
export function telegramPerson(name: string | undefined): string {
  const n = name?.trim()
  if (!n) return 'Telegram user'
  if (!NUMBER.test(n)) return n
  return n.startsWith('-') ? 'Telegram group' : 'Telegram user'
}

/** The label for someone on Buzz: the name Buzz gave, else a neutral label. */
export const buzzPerson = (name: string | undefined): string => name?.trim() || 'Buzz user'

export interface Parties { from: string; to: string }

/**
 * Who `item` is from and to. `bot` is the bot the chat is with; `you` is what the chat calls the
 * operator (their messages on Telegram included).
 */
export function partiesOf(item: ChannelItem, bot: string, you: string): Parties {
  const inbound = item.direction === 'in'
  if (item.source === 'telegram') {
    const person = item.operator ? you : telegramPerson(inbound ? item.from : item.to)
    return inbound ? { from: person, to: bot } : { from: bot, to: person }
  }
  if (item.source === 'buzz') {
    const person = item.operator ? you : buzzPerson(inbound ? item.from : item.to)
    return inbound ? { from: person, to: bot } : { from: bot, to: person }
  }
  if (item.source === 'mail') {
    return inbound ? { from: item.from?.trim() || 'an agent', to: bot } : { from: bot, to: item.to?.trim() || 'an agent' }
  }
  return { from: item.from?.trim() || 'a schedule', to: bot }
}

/** The short line for a background row: who sent it, or `to` whom it went. */
export function whoOf(item: ChannelItem, bot: string, you: string): string {
  const p = partiesOf(item, bot, you)
  return item.direction === 'in' ? p.from : `to ${p.to}`
}
