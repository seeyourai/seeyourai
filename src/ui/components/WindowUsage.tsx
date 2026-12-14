// The last N hours: what was done, in which categories and what each cost (GET /api/usage/window; design in
// lib/bot/usage-window.ts). Every row has its cost and its share of the window. A card that shared a turn with
// others shows "shared with N", because the even split is an estimate.

import { useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { api, type WindowReport } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { money } from '../format.ts'
import { Panel } from './basics.tsx'

export const WINDOW_CHOICES = [
  { hours: 1, label: '1 h' },
  { hours: 5, label: '5 h' },
  { hours: 24, label: '24 h' },
  { hours: 168, label: '7 d' },
] as const

const Pct = ({ n }: { n: number }) => <span className="ml-2 text-dim">{n}%</span>

export function WindowTables({ report }: { report: WindowReport }) {
  const r = report
  return (
    <div className="grid cols2" data-testid="window-tables">
      <Card><CardContent>
        <div className="mb-2 text-[11px] text-faint uppercase tracking-[.08em]">What started the work · {money(r.totalUsd)}</div>
        {r.byTrigger.length === 0 ? <p className="m-0 text-xs text-dim">Nothing costed in this window.</p> : (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-xs">
            {r.byTrigger.map(t => (
              <li key={t.key}>
                <div className="flex items-baseline gap-x-2"><span className="font-semibold">{t.label}</span><span className="text-dim">{t.turns} turns</span><span className="ml-auto font-mono">{money(t.usd)}<Pct n={t.pct} /></span></div>
                {(t.kind === 'schedule' || t.items.length > 1) && t.items.slice(0, 8).map(i => (
                  <div key={i.key} className="flex items-baseline gap-x-2 pl-3 text-dim"><span className="font-mono">{i.label}</span><span className="ml-auto font-mono">{money(i.usd)}<Pct n={i.pct} /></span></div>
                ))}
              </li>
            ))}
          </ul>
        )}
      </CardContent></Card>
      <Card><CardContent>
        <div className="mb-2 text-[11px] text-faint uppercase tracking-[.08em]">By card</div>
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-xs">
          {r.byCard.slice(0, 15).map(c => (
            <li key={c.card} data-testid="window-card">
              <div className="flex items-baseline gap-x-2">
                <span className="font-mono">{c.card}</span>
                <span className="min-w-0 truncate">{c.title}</span>
                {c.done && <span className="text-dim">done</span>}
                <span className="ml-auto font-mono">{c.approxUsd > 0 ? '≈ ' : ''}{money(c.usd)}<Pct n={c.pct} /></span>
              </div>
              {(c.labels.length > 0 || c.sharedWith > 0) && (
                <div className="pl-3 text-dim">
                  {c.labels.join(', ')}
                  {c.sharedWith > 0 && <span>{c.labels.length ? ' · ' : ''}shared with {c.sharedWith - 1} other card{c.sharedWith === 2 ? '' : 's'}: {money(c.sharedUsd)} is an even split</span>}
                </div>
              )}
            </li>
          ))}
          <li className="flex items-baseline gap-x-2 text-dim"><span>no card</span><span className="ml-auto font-mono">{money(r.noCard.usd)}<Pct n={r.noCard.pct} /></span></li>
        </ul>
      </CardContent></Card>
      <Card><CardContent>
        <div className="mb-2 text-[11px] text-faint uppercase tracking-[.08em]">By agent, session, clone and job</div>
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-xs">
          {r.byWhere.slice(0, 15).map(w => (
            <li key={`${w.agent}${w.kind}${w.id}`} className="flex items-baseline gap-x-2">
              <span className="font-mono">{w.agent}</span><span className="text-dim">{w.kind} {w.id.slice(0, 8)} on {w.host || 'an unrecorded computer'}</span>
              <span className="ml-auto font-mono">{w.approxUsd > 0 ? '≈ ' : ''}{money(w.usd)}<Pct n={w.pct} /></span>
            </li>
          ))}
        </ul>
      </CardContent></Card>
    </div>
  )
}

/** The section: the choice of window and its tables. Its own read, so a failure shows its own error. */
export function WindowUsage() {
  const [hours, setHours] = useState<number>(24)
  const state = usePoll(() => api.usageWindow(hours), 60_000, [hours])
  return (
    <div className="flex flex-col gap-2">
      <div role="group" aria-label="Window" className="flex gap-1.5">
        {WINDOW_CHOICES.map(c => <Button key={c.hours} size="sm" variant={c.hours === hours ? 'default' : 'outline'} aria-pressed={c.hours === hours} onClick={() => setHours(c.hours)}>{c.label}</Button>)}
      </div>
      <Panel state={state} what="Reading the last hours">{r => <WindowTables report={r} />}</Panel>
    </div>
  )
}
