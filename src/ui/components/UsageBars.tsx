// How much of each plan window is used, one bar a window: the AI setup list and the Claude accounts card.

import type { UsageRow } from '../ai-setup-rows.ts'
import { Progress } from './ui/progress.tsx'

export function UsageBars({ name, usage }: { name: string; usage: readonly UsageRow[] }) {
  return usage.map((window, index) => (
    <div key={index} className="grid grid-cols-[minmax(min-content,1fr)_minmax(36px,3fr)_4ch] items-center gap-2 text-xs text-dim">
      <span className="wrap-break-word">{window.label}</span>
      <Progress aria-label={`${name} ${window.label} used`} value={window.pct}
        className={window.pct >= 70 ? '[&_[data-slot=progress-indicator]]:bg-warn' : '[&_[data-slot=progress-indicator]]:bg-ok'} />
      <span className="text-right tabular-nums">{window.percent}</span>
    </div>
  ))
}
