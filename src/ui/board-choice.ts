// The Boards page's choices, with no DOM: what the "which board" list shows for each bot.
// Pure and import-free of the page, so the tests compile it.

export interface ChoiceSpace { space: string; prefix: string; bots: string[]; agents?: string[] }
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

/** One row of the Boards overview: a board of the install, or a bot still on its own old backlog/ folder (`old`). */
export interface BoardRow { key: string; title: string; prefix: string; /** Every card it has; absent when not known. */ cards?: number; todo: number; doing: number; needsYou: number; later?: number; bots: string[]; /** The agents the board is restricted to; empty: open to every agent. */ agents: string[]; old: boolean; href: string }

/** Every board for the overview, the boards first and the bots not moved yet after them, each as a board of its own. */
export function boardRows(data: { spaces: readonly (ChoiceSpace & { open?: number; done?: number; ideas?: number; todo: number; doing: number; needsYou: number; later?: number })[]; old?: readonly { bot: string; prefix: string; cards?: number; todo: number; doing: number; needsYou: number; later?: number }[] }): BoardRow[] {
  return [
    ...data.spaces.map(s => ({ key: s.space, title: s.space === SHARED ? 'Shared' : s.space, prefix: s.prefix, cards: s.open === undefined ? undefined : s.open + (s.done ?? 0) + (s.ideas ?? 0), todo: s.todo, doing: s.doing, needsYou: s.needsYou, later: s.later, bots: s.bots, agents: s.agents ?? [], old: false, href: `/boards?board=${encodeURIComponent(s.space)}` })),
    ...(data.old ?? []).map(o => ({ key: `bot:${o.bot}`, title: o.bot, prefix: o.prefix, cards: o.cards, todo: o.todo, doing: o.doing, needsYou: o.needsYou, later: o.later, bots: [o.bot], agents: [], old: true, href: `/boards?bot=${encodeURIComponent(o.bot)}` })),
  ]
}

/** The counts as one line: "3 to do · 1 in progress · 2 waiting on you", leaving out what is zero (all zero: "Nothing to do"). */
export function countsText(r: { todo: number; doing: number; needsYou: number; later?: number }): string {
  const parts = [r.todo && `${r.todo} to do`, r.later && `${r.later} later`, r.doing && `${r.doing} in progress`, r.needsYou && `${r.needsYou} waiting on you`].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'Nothing to do'
}

/** Who may use a board, in a line: "Open to every agent" or "Only helperbot, gardenbot". */
export const accessText = (agents: readonly string[] | undefined) => (agents?.length ? `Only ${agents.join(', ')}` : 'Open to every agent')

/** Every agent the page knows of, in name order: the ones on a board and the ones not moved yet. */
export const knownAgents = (spaces: readonly ChoiceSpace[], unmoved: readonly string[]): string[] => botChoices(spaces, unmoved).map(c => c.bot)
