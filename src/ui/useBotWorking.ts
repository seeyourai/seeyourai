// Is this bot on a turn right now? The bot list's own word (GET /api/bots `working`, as the bot's host
// saw it; home-list.ts isWorking), read through the page's shared poll, so the chat adds no second
// detector and no second request while the list is already read. `ask` reads it again now (a message
// was just sent, and the list is only read every 15 s).
//
// undefined = not known: the list is not back yet, or this bot is not in it.
// `up`: the bot is running and, if it is on another computer, that computer answers (chat ticks and the
// working row say "offline" from it).
// `turns`: the chat may draw one block per turn for it (chat-turns.ts canDrawTurns).

import { useCallback } from 'react'
import { api, type BotList } from './api.ts'
import { useChatCaps, useFixedStatus } from './chat-caps.ts'
import { isWorking } from './home-list.ts'
import { canDrawTurns } from './chat-turns.ts'
import { BOTS_MS } from './useBotList.ts'
import { useSharedPoll } from './shared-poll.ts'

/** The read of a page that may not ask for the bot list (chat-caps.ts botStatus off): no request at all. */
const NO_LIST = (): Promise<BotList | null> => Promise.resolve(null)

export function useBotWorking(bot: string): { working: boolean | undefined; up: boolean | undefined; turns: boolean; ask: () => void } {
  const caps = useChatCaps()
  const fixed = useFixedStatus()
  const list = useSharedPoll<BotList | null>(caps.botStatus ? 'bots' : 'bots-off', caps.botStatus ? api.bots : NO_LIST, BOTS_MS)
  const b = list.data?.bots.find(x => x.bot === bot || (x.remote && `${x.remote.bot}@${x.remote.host}` === bot))
  const reload = list.reload
  const ask = useCallback(() => reload(), [reload])
  if (!caps.botStatus) return { working: undefined, up: fixed?.up, turns: false, ask }
  const turns = canDrawTurns(b)
  return { working: b ? isWorking(b) : undefined, up: b ? b.running && (!b.remote || b.remote.reachable) : undefined, turns, ask }
}
