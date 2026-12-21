// Where tapping a bot goes: its Talk page. A bot on another computer is chatted with through THIS
// dashboard: its address is `bot@host`, and the chat API passes it on to that host
// (computers/peers), so the chat opens here like any other. A computer that is not
// answering cannot pass a message on, so its bots get a reason instead of a button.

import { talkHref } from '../lib/core/links.ts'

export type BotChat = { href: string; why?: undefined } | { href?: undefined; why: string }

export function botChat(b: {
  bot: string
  /** The computer's short name, the `@host` of a bot's address. */
  host?: string
  /** On this computer. */
  local: boolean
  /** For a bot elsewhere: whether its computer answers. */
  reachable?: boolean
}): BotChat {
  if (b.local) return { href: talkHref(b.bot) }
  if (!b.host) return { why: `It is not known which computer ${b.bot} is on.` }
  if (b.reachable === false) return { why: `${b.host} is not answering, so ${b.bot} can't get messages from here.` }
  return { href: talkHref(`${b.bot}@${b.host}`) }
}
