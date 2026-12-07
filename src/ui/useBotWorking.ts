// Is this bot on a turn right now? The bot list's own word (GET /api/bots `working`, as the bot's host
// saw it; home-list.ts isWorking), read through the page's shared poll, so the chat adds no second
// detector and no second request while the list is already read. `ask` reads it again now (a message
// was just sent, and the list is only read every 15 s).
//
// undefined = not known: the list is not back yet, or this bot is not in it.
// `up`: the bot is running and, if it is on another computer, that computer answers (chat ticks and the
// working row say "offline" from it).

import { useCallback } from 'react'
import { isWorking } from './home-list.ts'
import { useBots } from './useBotList.ts'

export function useBotWorking(bot: string): { working: boolean | undefined; up: boolean | undefined; ask: () => void } {
  const list = useBots()
  const b = list.data?.bots.find(x => x.bot === bot || (x.remote && `${x.remote.bot}@${x.remote.host}` === bot))
  const reload = list.reload
  const ask = useCallback(() => reload(), [reload])
  return { working: b ? isWorking(b) : undefined, up: b ? b.running && (!b.remote || b.remote.reachable) : undefined, ask }
}
