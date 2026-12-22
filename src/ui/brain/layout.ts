// Where each bubble of a map goes. No random and no animation: the same bubbles and width give the same picture every time.
//
// One after the other, each goes to a free place towards its already placed neighbours (else the middle), looked for ring by
// ring outwards. A bubble's place includes its name, so names never lie over each other or over a bubble. The width is
// fixed; the map grows downwards.

import type { Tie } from './groups.ts'

export interface Bubble { id: string; label: string; /** A second, quieter line under the name. */ sub?: string; /** How big: any number, against the others. */ size: number }
export interface Placed extends Bubble {
  /** The circle's middle, and its radius. */
  x: number; y: number; r: number
  /** The name as it fits. */
  text: string
  /** All it takes up: the circle and the lines under it. */
  box: { left: number; top: number; right: number; bottom: number }
}
export interface Layout { width: number; height: number; bubbles: Placed[] }

const LINE = 16
const GAP = 8
/** A thumb's width. */
const TOUCH = 44
const NAME_MAX = 116

/** About how wide a text is at 12px, on the wide side: a page without a DOM cannot measure it. */
export function textWidth(s: string): number {
  let w = 0
  for (const ch of s) w += /[\u1100-\u11ff\u2e80-\uffdc]/.test(ch) || ch.length > 1 ? 13 : /[mwMW@%]/.test(ch) ? 11 : /[A-Z]/.test(ch) ? 8.8 : /[iljtfr.,:;'!|()[\] ]/.test(ch) ? 4.6 : 7.1
  return Math.ceil(w)
}

/** The text, cut with … to fit. */
export function fitText(s: string, max: number): string {
  if (textWidth(s) <= max) return s
  const chars = Array.from(s)
  while (chars.length > 1 && textWidth(`${chars.join('').trimEnd()}…`) > max) chars.pop()
  return `${chars.join('').trimEnd()}…`
}

/** Bubbles in the order given (the first is in the middle). `radius`: the smallest and the biggest circle. */
export function layout(items: readonly Bubble[], ties: readonly Tie[], width: number, radius: readonly [number, number]): Layout {
  const half = width / 2
  const most = Math.max(1, ...items.map(i => i.size))
  // Looked for wider than tall, so a phone's width is used before the map grows down.
  const stretch = Math.min(1.8, Math.max(1.3, width / 420))
  const near = new Map<string, string[]>()
  for (const t of ties) { near.set(t.a, [...(near.get(t.a) ?? []), t.b]); near.set(t.b, [...(near.get(t.b) ?? []), t.a]) }
  const placed: Placed[] = []
  const at = new Map<string, Placed>()

  for (const item of items) {
    const r = Math.round(radius[0] + (radius[1] - radius[0]) * Math.sqrt(Math.max(0, item.size) / most))
    const text = fitText(item.label, Math.min(NAME_MAX, width - 2 * GAP))
    const w = Math.max(2 * r, TOUCH, textWidth(text), item.sub ? textWidth(item.sub) : 0)
    const below = LINE * (item.sub ? 2 : 1) + 4
    const boxAt = (x: number, y: number) => ({ left: x - w / 2, right: x + w / 2, top: y - r, bottom: y + r + below })
    const free = (x: number, y: number): boolean => {
      const b = boxAt(x, y)
      return b.left >= -half && b.right <= half
        && placed.every(p => b.right + GAP <= p.box.left || p.box.right + GAP <= b.left || b.bottom + GAP <= p.box.top || p.box.bottom + GAP <= b.top)
    }
    const mates = (near.get(item.id) ?? []).flatMap(id => at.get(id) ?? [])
    // Halfway between its neighbours and the middle: right beside them, a chain of links would grow one long tail.
    const cx = mates.length ? mates.reduce((t, m) => t + m.x, 0) / mates.length / 2 : 0
    const cy = mates.length ? mates.reduce((t, m) => t + m.y, 0) / mates.length / 2 : 0
    let spot: [number, number] = [0, 0]
    search: for (let ring = 0; ; ring += 10) {
      const steps = ring === 0 ? 1 : Math.ceil((2 * Math.PI * ring) / 16)
      for (let i = 0; i < steps; i++) {
        // Each bubble starts looking in another direction, so they spread around and do not pile up on one side.
        const angle = (i / steps) * 2 * Math.PI + placed.length * 2.4
        // Kept inside the width, so a far ring still tries the edges.
        const x = Math.round(Math.max(-half + w / 2, Math.min(half - w / 2, cx + Math.cos(angle) * ring * stretch)))
        const y = Math.round(cy + Math.sin(angle) * ring)
        if (free(x, y)) { spot = [x, y]; break search }
      }
    }
    const p: Placed = { ...item, x: spot[0], y: spot[1], r, text, box: boxAt(...spot) }
    placed.push(p)
    at.set(p.id, p)
  }

  const top = Math.min(0, ...placed.map(p => p.box.top)) - GAP
  const bottom = Math.max(0, ...placed.map(p => p.box.bottom)) + GAP
  return {
    width, height: bottom - top,
    bubbles: placed.map(p => ({ ...p, x: p.x + half, y: p.y - top, box: { left: p.box.left + half, right: p.box.right + half, top: p.box.top - top, bottom: p.box.bottom - top } })),
  }
}

/** The bubble that stands for the smallest groups together. A topic's name never starts with a NUL. */
export const REST = '\0rest'
/** How many bubbles a map this wide shows and stays readable. */
export const roomFor = (width: number): number => Math.max(10, Math.min(32, Math.floor(width / 24)))

/** The biggest `room` of a list sorted big to small, the last place taken by the rest together. */
export function withRest<T>(sorted: readonly T[], room: number): { shown: T[]; rest: T[] } {
  return sorted.length <= room ? { shown: [...sorted], rest: [] } : { shown: sorted.slice(0, room - 1), rest: sorted.slice(room - 1) }
}
