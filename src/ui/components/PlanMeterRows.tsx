// The rows of a plan meter, shared by the Usage page's two tabs: each window's name, percent, bar and reset time.

import type { ProviderPlanMeter } from '../api.ts'
import { Bar } from './Bar.tsx'

export interface MeterRow { key: string; label: string; pct: number; resetsAt?: string | null }

/** "45s", "12m", "3h 5m", "2d 4h". */
export function span(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h${m % 60 ? ` ${m % 60}m` : ''}`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

/** How old a reading is: "just now", "3 min ago", "7h 5m ago". */
export const ageText = (ageSeconds: number): string =>
  ageSeconds < 90 ? 'just now' : ageSeconds < 3600 ? `${Math.floor(ageSeconds / 60)} min ago` : `${span(ageSeconds * 1000)} ago`

/** One provider's windows as rows; a group is named only when it is not the provider itself. */
export const providerRows = (name: string, meter: Extract<ProviderPlanMeter, { ok: true }>): MeterRow[] =>
  meter.limits.map(l => ({
    key: `${l.group}-${l.window}`,
    label: l.group && l.group !== name ? `${l.group} · ${l.windowLabel}` : l.windowLabel,
    pct: l.pct,
    resetsAt: l.resetsAt,
  }))

const resetTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function MeterRows({ rows }: { rows: MeterRow[] }) {
  return (
    <div className="flex flex-col">
      {rows.map(r => {
        const reset = r.resetsAt ? Date.parse(r.resetsAt) : NaN
        // A window that has started again since it was read: its old percent is not what is used now.
        const over = reset <= Date.now()
        return (
          <div key={r.key} className="py-[5px]">
            <div className="mb-1 flex items-center justify-between gap-2.5">
              <span className="text-xs">{r.label}</span>
              {over
                ? <span className="text-xs text-faint">reset, not read since</span>
                : <span className={`tabular-nums text-xs ${r.pct >= 90 ? 'text-err' : r.pct >= 70 ? 'text-warn' : ''}`}>{Math.round(r.pct)}%</span>}
            </div>
            {!over && <Bar pct={r.pct} />}
            {!over && Number.isFinite(reset) && <div className="mt-1 text-xs text-faint">Resets {resetTimeFormat.format(new Date(reset))}</div>}
          </div>
        )
      })}
    </div>
  )
}
