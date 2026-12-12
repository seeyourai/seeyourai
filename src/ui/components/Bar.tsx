// A thin horizontal bar filled to a share of its width: the ranked rows and meters on Usage and Capacity.
// The fill's width is data, so it comes in as the `--w` custom property; nothing else here is dynamic.

import type { CSSProperties } from 'react'

/** `pct` is 0 to 100; a non-zero share never draws thinner than 1.5% so it stays visible. */
export function Bar({ pct }: { pct: number }) {
  return (
    <div data-slot="bar" className="h-1.5 overflow-hidden rounded-full bg-raised">
      <div className="h-full w-(--w) rounded-full bg-linear-to-r from-accent-from to-accent-to" style={{ '--w': `${Math.max(1.5, Math.min(100, pct))}%` } as CSSProperties} />
    </div>
  )
}
