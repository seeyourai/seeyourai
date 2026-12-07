// Which bots notify the owner, and how loudly: one small file on this computer's own home
// (`notify-settings.json`, { bots: { <bot>: "urgent" | "off" } }; a bot not listed is "on").
//
//   on      every message of the bot (the default)
//   urgent  only a message the bot marked `urgent` (priority, channels/web/server.ts)
//   off     none
//
// The message feed (commands/chat-feed.ts) applies it for every device that reads it, so a muted
// bot is silent in the Android app and in web push alike. Read again for each page the feed
// answers, so a change takes effect at once and nothing is restarted. A missing, unreadable or odd
// file means everything is on.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'

export type NotifyMode = 'on' | 'urgent' | 'off'
export const NOTIFY_MODES: readonly NotifyMode[] = ['on', 'urgent', 'off']

/** How a bot's message ranks: `low` is silent, `urgent` breaks through; absent is normal. */
export type MessagePriority = 'low' | 'urgent'

export const isNotifyMode = (v: unknown): v is NotifyMode => typeof v === 'string' && (NOTIFY_MODES as readonly string[]).includes(v)
/** `low` and `urgent` are kept; anything else is a normal message (undefined). */
export const priorityOf = (v: unknown): MessagePriority | undefined => (v === 'low' || v === 'urgent' ? v : undefined)

export const notifySettingsPath = (home: string) => join(home, 'notify-settings.json')

/** The bots that are not "on". */
export function readNotifyModes(home: string): Record<string, NotifyMode> {
  try {
    const bots = (JSON.parse(readFileSync(notifySettingsPath(home), 'utf8')) as { bots?: unknown }).bots
    if (!bots || typeof bots !== 'object') return {}
    const out: Record<string, NotifyMode> = {}
    for (const [bot, mode] of Object.entries(bots)) if (isNotifyMode(mode) && mode !== 'on') out[bot] = mode
    return out
  } catch {
    return {}
  }
}

export function writeNotifyMode(home: string, bot: string, mode: NotifyMode): void {
  const modes = readNotifyModes(home)
  if (mode === 'on') delete modes[bot]
  else modes[bot] = mode
  writeFileAtomicSync(notifySettingsPath(home), JSON.stringify({ bots: modes }, null, 2) + '\n')
}

/** Does a message of this priority get through a bot's mode? */
export function passesMode(mode: NotifyMode, priority: MessagePriority | undefined): boolean {
  return mode === 'on' || (mode === 'urgent' && priority === 'urgent')
}
