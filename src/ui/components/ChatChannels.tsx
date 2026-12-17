// The Chat tab's other channels: what the bot did on Telegram, Buzz, mail and schedules (read from the
// host, refreshed while the page is in view), and the filter that chooses what the timeline
// shows: one small menu at the right of the bot page's tab row (BotTabs.tsx BotTabBar `end`). The
// choice is remembered per bot on this device. A bot on another computer is read from that host
// through this one (remote-chat-proxy.ts activity()); an older host, or one that does not let this
// one read them, leaves just the web chat (channelsView), and no filter. (The Talk page does not
// use this: it is just that conversation.)

import { useEffect, useState } from 'react'
import { ChevronDownIcon } from 'lucide-react'
import { api, ApiError } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { safeKV } from '../../../packages/talk-sdk/src/browser/prefs.ts'
import type { ChannelItem } from '../chat-activity.ts'
import { channelsView, DEFAULT_FILTER, FILTERS, filterLabel, isRemoteBot, parseFilter, readFilter, readShowSchedules, saveFilter, saveShowSchedules, type ChatFilter, type FailedRead } from '../chat-timeline.ts'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

const kv = safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage))

export interface ChatChannels {
  filter: ChatFilter
  setFilter: (f: ChatFilter) => void
  /** Schedule runs shown in the chat (kept in this browser). */
  showSchedules: boolean
  setShowSchedules: (on: boolean) => void
  /** This bot has them: it is on this computer, or its host has answered for them. */
  can: boolean
  /** The other channels' items, for ChatThread's `others`; undefined until they are read, or when they cannot be. */
  others: readonly ChannelItem[] | undefined
  error: string | null
  /** A bot on another computer showing only its web chat: why, in one plain line. */
  note: string | null
}

/** `bot` null: nothing is read (the page is on another tab). */
export function useChatChannels(bot: string | null): ChatChannels {
  const [filter, setFilterState] = useState<ChatFilter>(() => (bot ? readFilter(kv, bot) : DEFAULT_FILTER))
  // The page may move from one bot to another without starting over.
  useEffect(() => { setFilterState(bot ? readFilter(kv, bot) : DEFAULT_FILTER) }, [bot])
  const setFilter = (f: ChatFilter) => { setFilterState(f); if (bot) saveFilter(kv, bot, f) }
  const [showSchedules, setShowState] = useState(() => readShowSchedules(kv))
  const setShowSchedules = (on: boolean) => { setShowState(on); saveShowSchedules(kv, on) }
  // Another host is asked less often: each read is a call across the network.
  const every = !bot ? 0 : isRemoteBot(bot) ? 20_000 : 10_000
  // Another computer's refusal is kept as data, with its status, so the page can say why in plain words.
  const read = (b: string) => api.botActivity(b).catch((e: unknown): FailedRead => {
    if (isRemoteBot(b) && e instanceof ApiError) return { bot: b, failed: e.status, error: e.message }
    throw e
  })
  // The other channels come from the agent's transcripts, a read of megabytes on its computer: not
  // while the chat is opening. The first read waits until the page is idle (its messages drawn).
  const [settled, setSettled] = useState<string | null>(null)
  useEffect(() => {
    if (!bot) return
    const w = window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(() => setSettled(bot), { timeout: 2000 })
      return () => w.cancelIdleCallback?.(id)
    }
    const t = setTimeout(() => setSettled(bot), 600)
    return () => clearTimeout(t)
  }, [bot])
  const on = bot && settled === bot ? bot : null
  const activity = usePoll(() => (on ? read(on) : Promise.resolve(null)), on ? every : 0, [on])
  const { can, others, error, note } = channelsView(bot, activity.data, activity.error)
  return { filter, setFilter, showSchedules, setShowSchedules, can, others, error, note }
}

/**
 * The filter: a button that says what shows ("All ▾") and opens the choices. Nothing for a
 * bot that cannot have other channels. Keyboard and screen readers get the menu's own roles
 * (a radio group of menu items); the button's name says what it is for.
 */
export function ChatFilterMenu({ channels }: { channels: Pick<ChatChannels, 'can' | 'filter' | 'setFilter' | 'showSchedules' | 'setShowSchedules'> }) {
  if (!channels.can) return null
  const label = filterLabel(channels.filter)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-10 gap-1 rounded-full px-3 text-[13.5px] font-normal text-muted-foreground hover:text-foreground"
          data-testid="chat-filter" aria-label={`Show: ${label}`}>
          {label}<ChevronDownIcon aria-hidden className="size-4 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Show</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={channels.filter} onValueChange={v => channels.setFilter(parseFilter(v))}>
          {FILTERS.map(f => (
            <DropdownMenuRadioItem key={f.id} value={f.id} className="min-h-11 px-3 text-base" data-filter={f.id}>{f.label}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={channels.showSchedules} onCheckedChange={v => channels.setShowSchedules(v === true)}
          className="min-h-11 px-3 text-base" data-testid="chat-show-schedules">Schedule runs</DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
