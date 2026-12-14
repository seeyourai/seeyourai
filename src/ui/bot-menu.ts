// What the menu on a bot's row in the sidebar offers (components/BotRowMenu.tsx). Only actions that already
// exist elsewhere in the dashboard: the tabs, Restart (Settings, with its question),
// Notifications (More), Move to group. A bot on another computer can only be opened and copied: its pages,
// restart and settings are that computer's. Making (or stopping) the lead is deliberately not here: it is an owner action in Settings, behind a question. Pure and import-free, so the tests compile it.

export type BotMenuItem = 'open-new-tab' | 'copy-name' | 'start-clone' | 'board' | 'memory' | 'settings' | 'notify' | 'move' | 'sleep' | 'wake' | 'restart' | 'disable' | 'enable'

export interface BotMenuFacts { remote: boolean; running: boolean; lead: boolean; /** groups exist to move it between (and it is not the pinned lead) */ canMove: boolean
  /** Its sleep state (BotBrief.sleep): absent = awake. */
  sleep?: string
  /** Disabled (BotBrief.disabled): the menu offers Enable, not Sleep or Restart. */
  disabled?: boolean }

/** The items, top to bottom, as the menu draws them (a separator falls between the three runs). */
export function botMenuItems(f: BotMenuFacts): BotMenuItem[][] {
  const open: BotMenuItem[] = ['open-new-tab', 'copy-name']
  if (f.remote) return [open]
  if (f.disabled) return [open, ['board', 'memory', 'settings'], ['notify', ...(f.canMove ? ['move' as const] : []), 'enable']]
  return [
    open,
    ['start-clone', 'board', 'memory', 'settings'],
    ['notify', ...(f.canMove ? ['move' as const] : []), ...(f.running && !f.sleep ? ['sleep' as const] : []), ...(f.running && f.sleep === 'asleep' ? ['wake' as const] : []), ...(f.running ? ['restart' as const] : []), 'disable' as const],
  ]
}

export const disableQuestion = (name: string): string => `What ${name} is doing is interrupted, and nothing starts it again, not a message, mail or a schedule, until you enable it. Its settings, folder and history stay.`

/** Disable and Enable, with what Disable does in a few words (the item shows it under its name). */
export const DISABLE_LABEL = 'Disable'
export const DISABLE_HINT = 'Stops it and keeps it off, even for a message'
export const ENABLE_LABEL = 'Enable'
export const ENABLE_HINT = 'Lets it start again'

/** The label of Put to sleep, and the hint when it is refused: the reason (sleep-rules.ts) shows as the hint, the item stays. */
export const SLEEP_LABEL = 'Put to sleep'
export const WAKE_LABEL = 'Wake'

/** The refusal in a few words, shown under the greyed item: a phone has no hover, so a title alone never shows. */
export function sleepReasonShort(refusal: string): string {
  if (/^Sleep is off for an agent with Claude Code's Telegram plugin/.test(refusal)) return 'Off with the Telegram plugin: use the built-in channel'
  if (/only for agents that run Claude Code/.test(refusal)) return 'Only Claude Code agents can sleep'
  return refusal.length > 60 ? `${refusal.slice(0, 57).trimEnd()}…` : refusal
}

/** The question before a restart: the same words as the Restart button in Settings. */
export const restartQuestion = (name: string): string => `Restart ${name}? What it is doing is interrupted.`
