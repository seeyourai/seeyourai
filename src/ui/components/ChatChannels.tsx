// The Chat tab's other channels: what the bot did on Telegram, mail and schedules (read from the
// host, refreshed while the page is in view), and the chip row that chooses what the timeline
// shows. The chip is remembered per bot on this device. A bot on another host is read from that
// host through this one (remote-chat-proxy.ts activity()); an older host, or one that does not let
// this one read them, leaves just the web chat (channelsView). (The Talk page does not use this:
// it is just that conversation.)

import { useEffect, useState } from 'react'
import { api, ApiError } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { safeKV } from '../../../packages/talk-sdk/src/browser/prefs.ts'
import type { ChannelItem } from '../chat-activity.ts'
import { channelsView, DEFAULT_FILTER, FILTERS, isRemoteBot, readFilter, saveFilter, type ChatFilter, type FailedRead } from '../chat-timeline.ts'

const kv = safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage))

export interface ChatChannels {
  filter: ChatFilter
  setFilter: (f: ChatFilter) => void
  /** This bot has them: it is on this host, or its host has answered for them. */
  can: boolean
  /** The other channels' items, for ChatThread's `others`; undefined until they are read, or when they cannot be. */
  others: readonly ChannelItem[] | undefined
  error: string | null
  /** A bot on another computer showing only its web chat: why, in one plain line. */
  note: string | null
}

export function useChatChannels(bot: string | null): ChatChannels {
  const [filter, setFilterState] = useState<ChatFilter>(() => (bot ? readFilter(kv, bot) : DEFAULT_FILTER))
  // The page may move from one bot to another without starting over.
  useEffect(() => { setFilterState(bot ? readFilter(kv, bot) : DEFAULT_FILTER) }, [bot])
  const setFilter = (f: ChatFilter) => { setFilterState(f); if (bot) saveFilter(kv, bot, f) }
  // Another host is asked less often: each read is a call across the network.
  const every = !bot ? 0 : isRemoteBot(bot) ? 20_000 : 10_000
  // Another computer's refusal is kept as data, with its status, so the page can say why in plain words.
  const read = (b: string) => api.botActivity(b).catch((e: unknown): FailedRead => {
    if (isRemoteBot(b) && e instanceof ApiError) return { bot: b, failed: e.status, error: e.message }
    throw e
  })
  const activity = usePoll(() => (bot ? read(bot) : Promise.resolve(null)), every, [bot])
  const { can, others, error, note } = channelsView(bot, activity.data, activity.error)
  return { filter, setFilter, can, others, error, note }
}

/** The chips. Nothing for a bot that cannot have other channels. */
export function ChatFilterChips({ channels }: { channels: ChatChannels }) {
  if (!channels.can) return null
  return (
    <div className="chat-channels" role="group" aria-label="Show">
      {FILTERS.map(f => (
        <button key={f.id} type="button" className={`chip ${channels.filter === f.id ? 'on' : ''}`}
          aria-pressed={channels.filter === f.id} onClick={() => channels.setFilter(f.id)}>{f.label}</button>
      ))}
    </div>
  )
}
