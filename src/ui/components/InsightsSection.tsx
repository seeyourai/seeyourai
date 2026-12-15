import { api } from '../api.ts'
import { brand } from '../brand.ts'
import { bytes, relative } from '../format.ts'
import { agentRows, diskView, lowDiskLine, specLines } from '../insights-rows.ts'
import { usePoll } from '../hooks.ts'
import type { ComputerInsights } from '../../lib/insights/types.ts'
import { Section } from './Section.tsx'
import { Button } from './ui/button.tsx'
import { Progress } from './ui/progress.tsx'

/** A computer's specs, disk and the room seeyourai takes. `computer` absent = this one (which can measure again). */
export function InsightsSection({ computer, title }: { computer?: string; title?: string }) {
  const poll = usePoll(signal => api.computerInsights(computer, signal), 15_000, [computer])
  const i = poll.data
  const measuring = i?.usage.computing === true
  return (
    <InsightsView insights={i} pending={poll.loading} title={title}
      onRefresh={computer === undefined && i ? () => { void api.refreshInsights().then(() => poll.reload()) } : undefined}
      measuring={measuring} />
  )
}

export function InsightsView({ insights: i, pending, onRefresh, measuring, title }: {
  insights?: ComputerInsights | null
  pending?: boolean
  onRefresh?: () => void
  measuring?: boolean
  title?: string
}) {
  const disk = i ? diskView(i) : null
  const rows = i ? agentRows(i) : []
  const low = i ? lowDiskLine(i, brand().name) : null
  return (
    <Section title={title ?? 'This computer'} className="mt-3" testid="computer-insights">
      {!i ? (
        <div className="text-sm text-dim">{pending ? 'Reading this computer…' : 'Computer details unavailable'}</div>
      ) : (
        <>
          {low && <div className="text-xs text-warn wrap-anywhere" data-testid="low-disk">{low}</div>}
          <ul className="list-none p-0 text-sm" data-testid="computer-specs">
            {specLines(i).map(line => <li key={line} className="wrap-anywhere">{line}</li>)}
          </ul>
          {disk && (
            <div className="grid grid-cols-[minmax(48px,1fr)_minmax(36px,3fr)_4ch] items-center gap-2 text-xs text-dim" data-testid="computer-disk">
              <span>Disk</span>
              <Progress aria-label="Disk used" value={disk.usedPct}
                className={disk.usedPct >= 90 ? '[&_[data-slot=progress-indicator]]:bg-warn' : '[&_[data-slot=progress-indicator]]:bg-ok'} />
              <span className="text-right tabular-nums">{disk.usedPct}%</span>
              <span className="col-span-3">{disk.text}</span>
            </div>
          )}
          <Section title={`Space used by ${brand().name}`} className="mt-2" testid="space-used"
            note={i.usage.measuredAt > 0 ? `${i.usage.partial ? 'at least ' : ''}${bytes(i.usage.totalBytes)}` : undefined}
            action={onRefresh ? <Button variant="outline" size="sm" disabled={measuring} onClick={onRefresh}>{measuring ? 'Measuring…' : 'Refresh'}</Button> : undefined}>
            {i.usage.measuredAt === 0 ? (
              <div className="text-sm text-dim">Measuring… this takes a moment the first time.</div>
            ) : (
              <>
                <ul className="flex list-none flex-col gap-2 p-0" data-testid="space-agents">
                  {rows.map(r => (
                    <li key={r.name} className="text-sm" data-testid={`space-${r.name}`}>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                        <b>{r.name}</b><span className="tabular-nums">{r.total}</span>
                      </div>
                      <div className="text-xs text-dim wrap-anywhere">
                        {r.parts.length ? r.parts.map(p => `${p.label} ${p.size}`).join(' · ') : 'Nothing yet'} · {r.age}
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="text-xs text-dim">Programs, sign-ins and the rest: {bytes(i.usage.sharedBytes)} · as of {relative(new Date(i.usage.measuredAt).toISOString())}</div>
              </>
            )}
          </Section>
        </>
      )}
    </Section>
  )
}
