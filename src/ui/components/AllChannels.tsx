// Chat's "All channels": what the bot does on Telegram, mail and schedules, among its web thread,
// read-only (the composer still sends on web). Remembered per device, shared by every chat view
// (the Talk page's and a bot page's Chat tab). Not for a bot on another host: its transcripts
// are there.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { safeKV } from '../../../packages/talk-sdk/src/browser/prefs.ts'
import type { ChannelItem } from '../chat-activity.ts'

const kv = safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage))
const KEY = 'sya:talk-all-channels'

export interface AllChannels {
  /** The chip is on (remembered). */
  on: boolean
  toggle: () => void
  /** This bot can have them (it is on this host). */
  can: boolean
  /** Being shown now: on, possible, and the view is a chat. */
  showing: boolean
  /** The other channels' items, for ChatThread's `others`; undefined when not shown. */
  others: readonly ChannelItem[] | undefined
  error: string | null
}

/** `inChat`: the view showing the thread is a chat (the Talk page in its talk view is not). */
export function useAllChannels(bot: string | null, inChat = true): AllChannels {
  const [on, setOn] = useState(() => kv.get(KEY) === '1')
  const toggle = () => { const next = !on; setOn(next); kv.set(KEY, next ? '1' : '0') }
  const can = !!bot && !bot.includes('@')
  const showing = on && can && inChat
  const activity = usePoll(() => (showing && bot ? api.botActivity(bot) : Promise.resolve(null)), showing ? 10_000 : 0, [showing, bot])
  const others = showing && activity.data?.bot === bot ? activity.data.items : undefined
  return { on, toggle, can, showing, others, error: activity.error }
}

/** The chip, and while it is on, what it shows. Nothing for a bot that cannot have it. */
export function AllChannelsChip({ all }: { all: AllChannels }) {
  if (!all.can) return null
  return (
    <div className="chat-channels">
      <button type="button" className={`chip ${all.on ? 'on' : ''}`} aria-pressed={all.on} onClick={all.toggle}
        title="Also show Telegram, mail and schedules (read-only)">{all.on ? '✓ ' : ''}All channels</button>
      {all.showing && (
        <span className="note tiny faint" aria-live="polite">
          {all.error ? `Couldn't read them: ${all.error}` : 'Telegram, mail and schedules · read-only'}
        </span>
      )}
    </div>
  )
}
