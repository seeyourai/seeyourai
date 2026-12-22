// The notes of the map put together the ways Explore shows them: by topic, by agent, by age, and around one note. Pure: the same
// notes always give the same groups in the same order.

import type { BrainMap, NoteLine } from '../../brain-api/owner/types.ts'
import { noteKey } from './place.ts'

export interface Group { id: string; label: string; /** Newest first. */ notes: NoteLine[]; agents: string[] }
/** Two groups (or notes) and how many links are between them. */
export interface Tie { a: string; b: string; weight: number }

const newest = (x: NoteLine, y: NoteLine): number => y.changed.localeCompare(x.changed) || noteKey(x).localeCompare(noteKey(y))
const bySize = (x: Group, y: Group): number => y.notes.length - x.notes.length || x.id.localeCompare(y.id)

function groupBy(notes: readonly NoteLine[], keyOf: (n: NoteLine) => string): Group[] {
  const by = new Map<string, NoteLine[]>()
  for (const n of notes) { const k = keyOf(n); const had = by.get(k); if (had) had.push(n); else by.set(k, [n]) }
  return [...by].map(([id, list]) => ({ id, label: id, notes: list.sort(newest), agents: [...new Set(list.map(n => n.agent))].sort() })).sort(bySize)
}

/** The biggest topic first. Two agents with a topic of one name share it. */
export const topicsOf = (map: BrainMap): Group[] => groupBy(map.nodes, n => n.topic)
export const agentsOf = (map: BrainMap): Group[] => groupBy(map.nodes, n => n.agent)

/** How many links go between each two groups, the strongest first. */
export function tiesOf(map: BrainMap, groups: readonly Group[]): Tie[] {
  const at = new Map<string, string>()
  for (const g of groups) for (const n of g.notes) at.set(noteKey(n), g.id)
  const ties = new Map<string, Tie>()
  for (const l of map.links) {
    const x = at.get(noteKey({ agent: l.agent, id: l.from })), y = at.get(noteKey({ agent: l.agent, id: l.to }))
    if (x === undefined || y === undefined || x === y) continue
    const [a, b] = x < y ? [x, y] : [y, x]
    const k = `${a}\0${b}`
    const had = ties.get(k)
    if (had) had.weight++; else ties.set(k, { a, b, weight: 1 })
  }
  return [...ties.values()].sort((x, y) => y.weight - x.weight || x.a.localeCompare(y.a) || x.b.localeCompare(y.b))
}

/** Each group's `each` strongest lines, and every line of the picked one: all of them at once is a tangle. */
export function mainTies(ties: readonly Tie[], picked: string, each = 2): Tie[] {
  const seen = new Map<string, number>()
  return ties.filter(t => {
    const n = Math.min(seen.get(t.a) ?? 0, seen.get(t.b) ?? 0)
    if (t.a !== picked && t.b !== picked && n >= each) return false
    seen.set(t.a, (seen.get(t.a) ?? 0) + 1); seen.set(t.b, (seen.get(t.b) ?? 0) + 1)
    return true
  })
}

export type Age = 'week' | 'month' | 'older' | 'untouched'
export const AGES: readonly { id: Age; label: string }[] = [
  { id: 'week', label: 'This week' }, { id: 'month', label: 'This month' }, { id: 'older', label: 'Older' }, { id: 'untouched', label: 'Not touched in 90 days' },
]

/** By the day each note last changed; every age is there, an empty one too. */
export function agesOf(map: BrainMap, now: number): Group[] {
  const today = Date.parse(new Date(now).toISOString().slice(0, 10))
  const ageOf = (n: NoteLine): Age => {
    const days = Math.floor((today - Date.parse(n.changed)) / 86_400_000)
    return days < 7 ? 'week' : days < 30 ? 'month' : days < 90 ? 'older' : 'untouched'
  }
  const got = new Map(groupBy(map.nodes, ageOf).map(g => [g.id, g]))
  return AGES.map(a => ({ ...(got.get(a.id) ?? { notes: [], agents: [] }), id: a.id, label: a.label }))
}

export interface Around { centre: NoteLine; /** One link away, then two. */ near: NoteLine[]; far: NoteLine[]; ties: Tie[]; /** Notes this close that are not shown. */ more: number }

/** The notes one and two links from a note, whichever way the links go; the most linked first when there are too many. */
export function around(map: BrainMap, key: string, limit: { near: number; far: number }): Around | null {
  const notes = new Map(map.nodes.map(n => [noteKey(n), n]))
  const centre = notes.get(key)
  if (!centre) return null
  const next = neighbours(map)
  const rank = (keys: Iterable<string>): string[] => [...keys].sort((x, y) => (next.get(y)?.size ?? 0) - (next.get(x)?.size ?? 0) || x.localeCompare(y))
  const oneAway = rank(next.get(key) ?? [])
  const near = oneAway.slice(0, limit.near)
  const first = new Set([key, ...oneAway])
  const twoAway = new Set<string>()
  for (const k of near) for (const m of next.get(k) ?? []) if (!first.has(m)) twoAway.add(m)
  const ranked = rank(twoAway)
  const far = ranked.slice(0, limit.far)
  const on = new Set([key, ...near, ...far])
  const ties = new Map<string, Tie>()
  for (const l of map.links) {
    const x = noteKey({ agent: l.agent, id: l.from }), y = noteKey({ agent: l.agent, id: l.to })
    if (x === y || !on.has(x) || !on.has(y)) continue
    const [a, b] = x < y ? [x, y] : [y, x]
    ties.set(`${a}\0${b}`, { a, b, weight: 1 })
  }
  const line = (k: string): NoteLine => notes.get(k)!
  return { centre, near: near.map(line), far: far.map(line), ties: [...ties.values()], more: oneAway.length - near.length + ranked.length - far.length }
}

function neighbours(map: BrainMap): Map<string, Set<string>> {
  const next = new Map<string, Set<string>>()
  const add = (a: string, b: string): void => { const s = next.get(a); if (s) s.add(b); else next.set(a, new Set([b])) }
  for (const l of map.links) {
    const a = noteKey({ agent: l.agent, id: l.from }), b = noteKey({ agent: l.agent, id: l.to })
    if (a !== b) { add(a, b); add(b, a) }
  }
  return next
}

/** The notes with the most links: where Connections starts, and what it offers. */
export function mostLinked(map: BrainMap, n: number): NoteLine[] {
  const next = neighbours(map)
  const count = (x: NoteLine): number => next.get(noteKey(x))?.size ?? 0
  return map.nodes.filter(x => count(x) > 0).sort((x, y) => count(y) - count(x) || newest(x, y)).slice(0, n)
}
