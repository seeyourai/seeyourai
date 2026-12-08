// What the menu on a bot's row in the sidebar offers (components/BotRowMenu.tsx). Only actions that already
// exist elsewhere in the dashboard: Make lead (Settings), the tabs, Restart (Settings, with its question),
// Notifications (More), Move to group. A bot on another computer can only be opened and copied: its pages,
// restart and settings are that computer's. Pure and import-free, so the tests compile it.

export type BotMenuItem = 'make-lead' | 'stop-lead' | 'open-new-tab' | 'copy-name' | 'board' | 'memory' | 'settings' | 'notify' | 'move' | 'restart'

export interface BotMenuFacts { remote: boolean; running: boolean; lead: boolean; /** groups exist to move it between (and it is not the pinned lead) */ canMove: boolean }

/** The items, top to bottom, as the menu draws them (a separator falls between the three runs). */
export function botMenuItems(f: BotMenuFacts): BotMenuItem[][] {
  const open: BotMenuItem[] = ['open-new-tab', 'copy-name']
  if (f.remote) return [open]
  return [
    [f.lead ? 'stop-lead' : 'make-lead', ...open],
    ['board', 'memory', 'settings'],
    ['notify', ...(f.canMove ? ['move' as const] : []), ...(f.running ? ['restart' as const] : [])],
  ]
}

/** The question before a restart: the same words as the Restart button in Settings. */
export const restartQuestion = (name: string): string => `Restart ${name}? What it is doing is interrupted.`
