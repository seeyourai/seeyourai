// Taps on canvas Buttons that the bot has not answered yet, as pure rules (no DOM, no clock of their own: `now` is passed in).
//
// A tap locks only what it answered, so the person can answer several things before the bot redraws:
//   GROUP  the Buttons held directly by one container (one Row or Column): the choices for one question.
//          A tap marks its Button as sent and turns its sibling Buttons off. Every other Button stays tappable.
//          A Button directly under the root is a menu item, not a choice among its siblings: its group is itself.
//   CLEARING  a new surface (a new epoch) clears every wait. An in-place update clears a wait when the Button,
//          its container, or anything that container holds was changed or removed by it; the rest keep theirs.
//   TIMEOUT  per tap: after PENDING_MS with no answer its group is free again and the line says so.
// Each tap is its own entry, sent to the bot at once; nothing here queues or merges them.

/** How long the page waits for the bot to answer a tap before it says so and lets the person tap that group again. */
export const PENDING_MS = 60_000

/** One tap that was sent: when, on which canvas, which Button, its words (null when unknown), and the group it locks. */
export interface Pending {
  at: number
  epoch: number
  surfaceId: string
  componentId: string
  label: string | null
  /** The other Buttons of its group: off while this tap waits. */
  siblings: string[]
  /** Components whose change by the bot ends this wait: the Button and its words, its container, and what the container holds. */
  watch: string[]
}

type Comp = Record<string, unknown>
const key = (surfaceId: string, id: string) => `${surfaceId}\u0000${id}`

/** Every component of the stored A2UI messages, by surface and id (a later message of the same id wins). */
function componentsOf(messages: readonly unknown[] | undefined): Map<string, Comp> {
  const out = new Map<string, Comp>()
  for (const m of messages ?? []) {
    const u = (m as { updateComponents?: { surfaceId?: unknown; components?: unknown } } | null)?.updateComponents
    if (!u || typeof u.surfaceId !== 'string' || !Array.isArray(u.components)) continue
    for (const c of u.components) {
      const id = (c as { id?: unknown } | null)?.id
      if (typeof id === 'string') out.set(key(u.surfaceId, id), c as Comp)
    }
  }
  return out
}

/** The ids a container holds directly: a list of children, or one child. */
function held(c: Comp): string[] {
  if (Array.isArray(c.children)) return c.children.filter((x): x is string => typeof x === 'string')
  return typeof c.child === 'string' ? [c.child] : []
}

/**
 * The group of a Button: its container's id and the Buttons that container holds besides it.
 * No container found, or the container is the root: the Button stands alone (no siblings, nothing else to watch).
 */
export function groupOf(messages: readonly unknown[] | undefined, surfaceId: string, componentId: string): { parent: string | null; siblings: string[]; watch: string[] } {
  const all = componentsOf(messages)
  const own = [componentId, ...held(all.get(key(surfaceId, componentId)) ?? {})]
  let parent: string | null = null
  for (const [k, c] of all) {
    if (!k.startsWith(`${surfaceId}\u0000`)) continue
    if (held(c).includes(componentId)) { parent = k.slice(surfaceId.length + 1); break }
  }
  if (parent === null || parent === 'root') return { parent: null, siblings: [], watch: own }
  const kids = held(all.get(key(surfaceId, parent))!)
  const siblings = kids.filter(id => id !== componentId && all.get(key(surfaceId, id))?.component === 'Button')
  return { parent, siblings, watch: [...own, parent, ...kids.filter(id => id !== componentId)] }
}

/** The tap's own entry, started now. */
export function startPending(at: number, epoch: number, surfaceId: string, componentId: string, label: string | null, messages: readonly unknown[] | undefined): Pending {
  const g = groupOf(messages, surfaceId, componentId)
  return { at, epoch, surfaceId, componentId, label, siblings: g.siblings, watch: g.watch }
}

const waiting = (p: Pending, now: number) => now - p.at < PENDING_MS

/** What is true of the Buttons now: sent (shown as chosen), locked (the rest of a sent Button's group), and the taps still waiting. */
export interface PendingView { sent: string[]; locked: string[]; waiting: Pending[]; timedOut: boolean }

export function viewOf(list: readonly Pending[], epoch: number, now: number): PendingView {
  const live = list.filter(p => p.epoch === epoch)
  const w = live.filter(p => waiting(p, now))
  const sent = [...new Set(w.map(p => p.componentId))]
  const locked = [...new Set(w.flatMap(p => p.siblings))].filter(id => !sent.includes(id))
  return { sent, locked, waiting: w, timedOut: live.some(p => !waiting(p, now)) }
}

/** A tap goes through unless this Button was already sent or a sent Button of its group has locked it. */
export function canTap(list: readonly Pending[], epoch: number, componentId: string, now: number): boolean {
  const v = viewOf(list, epoch, now)
  return !v.sent.includes(componentId) && !v.locked.includes(componentId)
}

/** The list with one more tap; an older, timed-out tap of the same Button is replaced, not kept beside it. */
export const addPending = (list: readonly Pending[], p: Pending): Pending[] =>
  [...list.filter(q => !(q.epoch === p.epoch && q.surfaceId === p.surfaceId && q.componentId === p.componentId)), p]

/**
 * The waits that survive the canvas changing from `prev` to `next` messages (the same epoch unless the bot started over):
 * a new epoch clears all; otherwise a wait goes when anything it watches was changed or removed, and the rest stay.
 */
export function settle(list: readonly Pending[], prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined, epoch: number): Pending[] {
  const here = list.filter(p => p.epoch === epoch)
  if (!here.length || prev === next) return here
  const a = componentsOf(prev)
  const b = componentsOf(next)
  const changed = (surfaceId: string, id: string) => {
    const k = key(surfaceId, id)
    const x = a.get(k)
    const y = b.get(k)
    return !y || (x !== undefined && JSON.stringify(x) !== JSON.stringify(y))
  }
  return here.filter(p => !p.watch.some(id => changed(p.surfaceId, id)))
}

/** When the next wait runs out (for a timer), or null when none is waiting. */
export function nextExpiry(list: readonly Pending[], epoch: number, now: number): number | null {
  const w = viewOf(list, epoch, now).waiting
  return w.length ? Math.min(...w.map(p => p.at + PENDING_MS)) : null
}

/** The status line: the Button's own words for one tap, a count for several, never an event's name. Null when there is nothing to say. */
export function pendingLine(v: PendingView, bot: string): string | null {
  if (v.waiting.length > 1) return `${v.waiting.length} answers sent · waiting for ${bot}…`
  if (v.waiting.length === 1) {
    const p = v.waiting[0]!
    return `${p.label ? `Sent: "${p.label}"` : 'Sent your tap'} · waiting for ${bot}…`
  }
  return v.timedOut ? 'No answer yet. You can tap again.' : null
}
