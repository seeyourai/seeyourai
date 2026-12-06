// The Chat tab's other channels: what the bot did on Telegram, mail and schedules (read from the
// host, refreshed while the page is in view), and the chip row that chooses what the timeline
// shows. The chip is remembered per bot on this device. Not for a bot on another host: its
// transcripts are there. (The Talk page does not use this: it is just that conversation.)

import { useEffect, useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { safeKV } from '../../../packages/talk-sdk/src/browser/prefs.ts'
import type { ChannelItem } from '../chat-activity.ts'
import { DEFAULT_FILTER, FILTERS, readFilter, saveFilter, type ChatFilter } from '../chat-timeline.ts'

const kv = safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage))

export interface ChatChannels {
  filter: ChatFilter
  setFilter: (f: ChatFilter) => void
  /** This bot can have them (it is on this host). */
  can: boolean
  /** The other channels' items, for ChatThread's `others`; undefined until they are read, or when they cannot be. */
  others: readonly ChannelItem[] | undefined
  error: string | null
}

export function useChatChannels(bot: string | null): ChatChannels {
  const [filter, setFilterState] = useState<ChatFilter>(() => (bot ? readFilter(kv, bot) : DEFAULT_FILTER))
  // The page may move from one bot to another without starting over.
  useEffect(() => { setFilterState(bot ? readFilter(kv, bot) : DEFAULT_FILTER) }, [bot])
  const setFilter = (f: ChatFilter) => { setFilterState(f); if (bot) saveFilter(kv, bot, f) }
  const can = !!bot && !bot.includes('@')
  const activity = usePoll(() => (can && bot ? api.botActivity(bot) : Promise.resolve(null)), can ? 10_000 : 0, [can, bot])
  const others = can && activity.data?.bot === bot ? activity.data.items : undefined
  return { filter, setFilter, can, others, error: activity.error }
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
