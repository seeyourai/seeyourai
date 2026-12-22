// A map of bubbles and the lines between them, as an SVG that is laid out the same way every time (layout.ts). The picture is
// for eyes and a pointer; the list of buttons beside it says the same to a screen reader and takes the keyboard, and the
// bubble whose button has the focus is ringed in the picture.

import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { cn } from '@/lib/utils'
import type { Tie } from './groups.ts'
import { layout, type Bubble } from './layout.ts'

/** A phone's map, until the page has measured its own. */
const FIRST_WIDTH = 330

/** The width of an element, kept current. */
export function useWidth(): [RefObject<HTMLDivElement | null>, number] {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(FIRST_WIDTH)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    // 0 while the page is hidden behind an open note: the last width stays.
    const read = (): void => { const w = Math.floor(el.clientWidth); if (w > 0) setWidth(w) }
    read()
    const seen = new ResizeObserver(read)
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  return [box, width]
}

export function BubbleMap({ label, width, bubbles, ties, pull = ties, picked, onPick, tone, face }: {
  /** What the map is of, for a screen reader. */
  label: string
  width: number
  bubbles: readonly Bubble[]
  /** The lines drawn. */
  ties: readonly Tie[]
  /** The links that say where bubbles go, when that is more than the lines drawn: a pick that draws other lines moves nothing. */
  pull?: readonly Tie[]
  picked: string
  onPick: (id: string) => void
  /** A bubble drawn quieter than the rest. */
  tone?: (id: string) => 'quiet' | undefined
  /** A picture over a bubble, instead of its count. */
  face?: (id: string) => ReactNode
}) {
  const [focused, setFocused] = useState('')
  const map = useMemo(() => layout(bubbles, pull, width, face ? [20, 40] : width < 500 ? [14, 32] : [15, 44]), [bubbles, pull, width, !face])
  const at = new Map(map.bubbles.map(b => [b.id, b]))
  const words = (b: Bubble): string => `${b.label}${b.sub ? `, ${b.sub}` : ''}`
  return (
    <div className="relative" data-testid="bubble-map">
      <ul className="sr-only top-0 left-0" aria-label={label}>
        {bubbles.map(b => (
          <li key={b.id}><button type="button" aria-pressed={b.id === picked} onClick={() => onPick(b.id)} onFocus={() => setFocused(b.id)} onBlur={() => setFocused('')}>{words(b)}</button></li>
        ))}
      </ul>
      <svg aria-hidden width={map.width} height={map.height} viewBox={`0 0 ${map.width} ${map.height}`} className="block">
        <g fill="none">
          {/* The picked one's lines last, so they lie over the others; only they say how many notes link. */}
          {[...ties].sort((x, y) => Number(x.a === picked || x.b === picked) - Number(y.a === picked || y.b === picked)).map(t => {
            const a = at.get(t.a), b = at.get(t.b)
            const mine = t.a === picked || t.b === picked
            return a && b && <line key={`${t.a}\0${t.b}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} strokeWidth={mine ? Math.min(3, 1 + Math.log2(t.weight) / 2) : 1} className={mine ? 'stroke-brand' : 'stroke-line-strong opacity-70'} />
          })}
        </g>
        {map.bubbles.map(b => (
          <g key={b.id} className="group cursor-pointer" data-bubble={b.id} data-picked={b.id === picked || undefined} onClick={() => onPick(b.id)}>
            <title>{words(b)}</title>
            <rect x={b.box.left} y={b.box.top} width={b.box.right - b.box.left} height={b.box.bottom - b.box.top} className="fill-transparent" />
            {b.id === focused && <circle cx={b.x} cy={b.y} r={b.r + 4} fill="none" strokeWidth={3} className="stroke-ring" />}
            {/* The page's own colour under it, so no line shows through. */}
            <circle cx={b.x} cy={b.y} r={b.r} className="fill-bg" />
            <circle cx={b.x} cy={b.y} r={b.r} strokeWidth={b.id === picked ? 2 : 1}
              className={cn('group-hover:stroke-fg', b.id === picked ? 'fill-brand/20 stroke-brand' : tone?.(b.id) === 'quiet' ? 'fill-bg stroke-line-strong' : 'fill-raised stroke-line-strong')} />
            {!face && tone === undefined && <text x={b.x} y={b.y} dy="0.35em" textAnchor="middle" className="fill-fg text-xs font-semibold tabular-nums">{b.size}</text>}
            <text x={b.x} y={b.y + b.r + 15} textAnchor="middle" strokeWidth={4} strokeLinejoin="round" className={cn('stroke-bg text-xs [paint-order:stroke]', b.id === picked ? 'fill-fg font-semibold' : 'fill-fg')}>{b.text}</text>
            {b.sub && <text x={b.x} y={b.y + b.r + 31} textAnchor="middle" strokeWidth={4} strokeLinejoin="round" className="fill-dim stroke-bg text-xs [paint-order:stroke]">{b.sub}</text>}
          </g>
        ))}
      </svg>
      {face && map.bubbles.map(b => (
        <span key={b.id} aria-hidden className="pointer-events-none absolute top-(--y) left-(--x) -translate-x-1/2 -translate-y-1/2" style={{ '--x': `${b.x}px`, '--y': `${b.y}px` } as CSSProperties}>{face(b.id)}</span>
      ))}
    </div>
  )
}
