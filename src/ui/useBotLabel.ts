// A bot's name as a person sees it (botLabel in bot-identity.ts), kept current: a component that
// draws it is drawn again when a list read brings a new display name (a rename on Settings, or
// with `seeyourai bot rename`).

import { useSyncExternalStore } from 'react'
import { botLabel, botUsername, namesVersion, subscribeNames } from './bot-identity.ts'

/** Subscribe to display names; answers botLabel, current for this render. */
export function useBotNames(): typeof botLabel {
  useSyncExternalStore(subscribeNames, namesVersion, namesVersion)
  return botLabel
}

/** One bot's label: its display name, else `fallback` (default: the address as given). */
export function useBotLabel(bot: string, fallback?: string): string {
  useSyncExternalStore(subscribeNames, namesVersion, namesVersion)
  return botLabel(bot, fallback)
}

/** One bot's @username (without the @), defaulting to its bare ID. */
export function useBotUsername(bot: string, fallback?: string): string {
  useSyncExternalStore(subscribeNames, namesVersion, namesVersion)
  return botUsername(bot, fallback)
}
