// Which bot the Talk page talks to, before and after the bot list arrives. The page never waits
// for the list to draw: the bot in the address, or the one this device remembers, is talked to
// at once; the list, when it comes, only confirms it or asks for a choice.

export interface TalkBotChoice {
  /** The bot to talk to now; null = none yet. */
  bot: string | null
  /** No bot yet and the list is here: open the bot picker. */
  ask: boolean
}

export function chooseTalkBot(o: {
  /** `?bot=` */
  query: string | null
  /** Remembered on this device. */
  stored: string | null
  /** The bot list; null = not here yet. */
  bots: readonly { bot: string }[] | null
}): TalkBotChoice {
  if (o.query) return { bot: o.query, ask: false }
  if (o.bots === null) return { bot: o.stored || null, ask: false }
  if (o.stored && o.bots.some(b => b.bot === o.stored)) return { bot: o.stored, ask: false }
  // Nothing remembered, or a bot that is gone: one bot is the answer, more is a question.
  if (o.bots.length === 1) return { bot: o.bots[0]!.bot, ask: false }
  return { bot: null, ask: o.bots.length > 1 }
}
