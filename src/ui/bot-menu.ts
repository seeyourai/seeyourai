// What the menu on a bot's row in the sidebar offers (components/BotRowMenu.tsx). Only actions that already
// exist elsewhere in the dashboard: the tabs, Restart (Settings, with its question),
// Notifications (More), Move to group. A bot on another computer can only be opened and copied: its pages,
// restart and settings are that computer's. Making (or stopping) the lead is deliberately not here: it is an owner action in Settings, behind a question. Pure and import-free, so the tests compile it.

export type BotMenuItem = 'open-new-tab' | 'copy-name' | 'start-clone' | 'board' | 'memory' | 'settings' | 'notify' | 'move' | 'sleep' | 'wake' | 'restart'

export interface BotMenuFacts { remote: boolean; running: boolean; lead: boolean; /** groups exist to move it between (and it is not the pinned lead) */ canMove: boolean
  /** Its sleep state (BotBrief.sleep): absent = awake. */
  sleep?: string }

/** The items, top to bottom, as the menu draws them (a separator falls between the three runs). */
export function botMenuItems(f: BotMenuFacts): BotMenuItem[][] {
  const open: BotMenuItem[] = ['open-new-tab', 'copy-name']
  if (f.remote) return [open]
  return [
    open,
    ['start-clone', 'board', 'memory', 'settings'],
    ['notify', ...(f.canMove ? ['move' as const] : []), ...(f.running && !f.sleep ? ['sleep' as const] : []), ...(f.running && f.sleep === 'asleep' ? ['wake' as const] : []), ...(f.running ? ['restart' as const] : [])],
  ]
}

/** The label of Put to sleep, and the hint when it is refused: the reason (sleep-rules.ts) shows as the hint, the item stays. */
export const SLEEP_LABEL = 'Put to sleep'
export const WAKE_LABEL = 'Wake'

/** The refusal in a few words, shown under the greyed item: a phone has no hover, so a title alone never shows. */
export function sleepReasonShort(refusal: string): string {
  if (/^Sleep is off for an agent with Claude Code's Telegram plugin/.test(refusal)) return 'Off with the Telegram plugin: use the built-in channel'
  if (/^Sleep is off for an agent with Remote Control/.test(refusal)) return 'Off while Remote Control is on'
  if (/only for agents that run Claude Code/.test(refusal)) return 'Only Claude Code agents can sleep'
  return refusal.length > 60 ? `${refusal.slice(0, 57).trimEnd()}…` : refusal
}

/** The question before a restart: the same words as the Restart button in Settings. */
export const restartQuestion = (name: string): string => `Restart ${name}? What it is doing is interrupted.`
