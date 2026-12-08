// The Boards page's choices, with no DOM: what the "which board" list shows for each bot.
// Pure and import-free of the page, so the tests compile it.

export interface ChoiceSpace { space: string; prefix: string; bots: string[] }
export interface BotChoice { bot: string; /** `default`, a board's name, or `own` for a bot still on its old backlog/ folder. */ value: string }

/** Every bot with the board it works on now, in name order. */
export function botChoices(spaces: readonly ChoiceSpace[], unmoved: readonly string[]): BotChoice[] {
  return [
    ...spaces.flatMap(s => s.bots.map(bot => ({ bot, value: s.space }))),
    ...unmoved.map(bot => ({ bot, value: 'own' })),
  ].sort((a, b) => a.bot.localeCompare(b.bot))
}

export const SHARED = 'default'
/** A board's name as people read it: the shared one says so. */
export const spaceLabel = (space: string, prefix?: string) => (space === SHARED ? 'Shared (default)' : space) + (prefix ? ` · ${prefix}` : '')
/** "4 open · 12 done · 2 ideas", leaving out a zero count of ideas. */
export const countsLine = (s: { open: number; done: number; ideas: number }) => `${s.open} open · ${s.done} done${s.ideas ? ` · ${s.ideas} ${s.ideas === 1 ? 'idea' : 'ideas'}` : ''}`
