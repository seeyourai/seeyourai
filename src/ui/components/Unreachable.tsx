// What a page says when the computer cannot be reached (reach.ts): in place of a page that never
// got an answer, and one quiet line over a page that still shows what it read earlier.

import type { ReactNode } from 'react'
import { computerLabel } from '../home-load.ts'
import { computersAction } from '../app-computers.ts'
import { reachedWhen, type ReachState } from '../reach.ts'
import { tryReach, useReach } from '../reach-page.ts'
import { Button } from './ui/button.tsx'

const here = (): string => computerLabel(typeof location === 'undefined' ? undefined : location.host)

export function UnreachableCard({ lastAt, trying, onRetry = tryReach, detail, now = Date.now() }: { lastAt: number | null; trying: boolean; onRetry?: () => void; detail?: string; now?: number }) {
  const switchComputer = typeof window === 'undefined' ? null : computersAction(window)
  return (
    <div className="mx-auto max-w-md px-4 py-8" data-testid="cant-reach" role="status">
      <p className="m-0 mb-1 font-semibold text-fg">Can't reach {here()}</p>
      {lastAt !== null && <p className="m-0 mb-1 text-dim" data-testid="cant-reach-since">It last answered {reachedWhen(lastAt, now)}.</p>}
      <p className="m-0 mb-1 text-dim" title={detail}>Check that:</p>
      <ul className="mt-0 mb-3 pl-5 text-dim">
        <li>the computer is on and awake</li>
        <li>Tailscale, if you use it, is on: on this device and on the computer</li>
      </ul>
      <p className="m-0 mb-3 text-sm text-faint">This page goes on by itself when the computer answers.</p>
      <div className="flex gap-2 flex-wrap">
        <Button type="button" className="min-h-11" data-testid="cant-reach-retry" disabled={trying} onClick={onRetry}>{trying ? 'Trying…' : 'Try again'}</Button>
        {switchComputer && <Button type="button" variant="outline" className="min-h-11" data-testid="cant-reach-switch" onClick={switchComputer}>Switch computer</Button>}
      </div>
    </div>
  )
}

export function UnreachableLine({ lastAt, trying, now = Date.now() }: { lastAt: number | null; trying: boolean; now?: number }) {
  return (
    <p className="m-0 px-3 py-2 text-xs text-muted-foreground" role="status" data-testid="cant-reach-line">
      Can't reach {here()}. This is from earlier{lastAt !== null ? ` (last answered ${reachedWhen(lastAt, now)})` : ''}.{' '}
      {/* A finger's height to press, without making the line any taller. */}
      <button type="button" className="-my-3 cursor-pointer border-0 bg-transparent px-1 py-3 text-xs text-muted-foreground underline" disabled={trying} onClick={tryReach}>{trying ? 'Trying…' : 'Try again'}</button>
    </p>
  )
}

/** A page's content as the reach allows: itself; under one line when it is from earlier; or the card when nothing was ever read. */
export function ReachFrame({ reach, children }: { reach: ReachState; children: ReactNode }) {
  if (reach.down && !reach.seen) return <UnreachableCard lastAt={reach.lastAt} trying={reach.trying} />
  // One shape with and without the line: with the page in another place React would begin it anew, empty, and with the computer away it stays empty.
  return <>{reach.down ? <UnreachableLine lastAt={reach.lastAt} trying={reach.trying} /> : null}{children}</>
}

export function ReachGate({ children }: { children: ReactNode }) {
  return <ReachFrame reach={useReach()}>{children}</ReachFrame>
}
