// Bot groups on the page (lib/bot/bot-groups-shape.ts, GET/PUT /api/bot-groups): which of this computer's bots go
// under which of the owner's sections in the bot list, and the edits (new, rename, delete, collapse, move)
// as pure functions from one list to the next, so they are tested without a browser. Bots of other
// computers are never grouped here; the lead bot is pinned above everything (bot-list.ts pinLead).

import type { BotGroup } from '../lib/bot/bot-groups-shape.ts'
export type { BotGroup }

/** The label over the bots in no group, once there are groups. */
export const OTHER_BOTS = 'Other agents'

/** One section as drawn: a group (with its id) or the ungrouped bots (`group` null). */
export interface GroupSection<B> { group: BotGroup | null; bots: B[] }

/**
 * `bots` (already in list order, lead taken out) split by group: every group in the owner's order (an empty
 * one too, so it can be filled), then the bots in none as the last section when there are any. Keeps the
 * bots' own order inside each. A group naming a bot that is not here just shows without it. With no groups,
 * one ungrouped section: the list as it always was.
 */
export function groupSections<B extends { bot: string }>(bots: readonly B[], groups: readonly BotGroup[]): GroupSection<B>[] {
  const home = new Map<string, string>()
  for (const g of groups) for (const id of g.bots) if (!home.has(id)) home.set(id, g.id)
  const out: GroupSection<B>[] = groups.map(g => ({ group: g, bots: bots.filter(b => home.get(b.bot) === g.id) }))
  const rest = bots.filter(b => !home.has(b.bot))
  if (!groups.length || rest.length) out.push({ group: null, bots: rest })
  return out
}

/** The group a bot is in, or undefined. */
export const groupOf = (groups: readonly BotGroup[], bot: string): BotGroup | undefined => groups.find(g => g.bots.includes(bot))

const newId = (groups: readonly BotGroup[]): string => {
  let n = groups.length + 1
  while (groups.some(g => g.id === `g${n}`)) n++
  return `g${n}`
}

/** A new, empty group at the end. A blank name changes nothing. */
export function addGroup(groups: readonly BotGroup[], name: string): BotGroup[] {
  const n = name.trim()
  return n ? [...groups, { id: newId(groups), name: n, collapsed: false, bots: [] }] : [...groups]
}

export const renameGroup = (groups: readonly BotGroup[], id: string, name: string): BotGroup[] =>
  name.trim() ? groups.map(g => (g.id === id ? { ...g, name: name.trim() } : g)) : [...groups]

/** Its bots go back to ungrouped (the list never deletes a bot). */
export const deleteGroup = (groups: readonly BotGroup[], id: string): BotGroup[] => groups.filter(g => g.id !== id)

export const toggleGroup = (groups: readonly BotGroup[], id: string): BotGroup[] =>
  groups.map(g => (g.id === id ? { ...g, collapsed: !g.collapsed } : g))

/** Put `bot` in group `to` (last), or (null) out of every group. A bot is in at most one. */
export function moveBot(groups: readonly BotGroup[], bot: string, to: string | null): BotGroup[] {
  return groups.map(g => {
    const without = g.bots.filter(b => b !== bot)
    return g.id === to ? { ...g, bots: [...without, bot] } : { ...g, bots: without }
  })
}
