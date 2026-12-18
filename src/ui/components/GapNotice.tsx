// One quiet line on Home after the computer was off, asleep or not ticking for a long time: what was skipped
// because of it (lib/system/gap-text.ts says it). A × hides it; it goes by itself after 24 hours. No modal, no sound.

import { MoonIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { api } from '../api.ts'
import { gapText, type GapRecord } from '../../lib/system/gap-text.ts'

export function GapNotice() {
  const [gap, setGap] = useState<GapRecord | null>(null)
  useEffect(() => {
    let live = true
    const look = () => api.gapNotice().then(r => { if (live) setGap(r.notice) }, () => { /* no notice */ })
    void look()
    const t = setInterval(() => void look(), 5 * 60_000)
    return () => { live = false; clearInterval(t) }
  }, [])
  if (!gap) return null
  const hide = () => { setGap(null); void api.dismissGapNotice(gap.id).catch(() => {}) }
  return (
    <div className="flex items-start gap-2 min-h-11 mb-3 py-1.5 pl-3 pr-0.5 rounded-card border border-line-soft bg-surface text-sm" data-testid="gap-notice" role="status">
      <MoonIcon aria-hidden className="size-4 flex-none text-dim mt-2" />
      <span className="flex-1 min-w-0 pt-1.5 text-dim [overflow-wrap:anywhere]">{gapText(gap)}</span>
      <Button type="button" variant="ghost" size="icon-lg" className="flex-none text-base" aria-label="Hide this" title="Hide this" data-testid="gap-notice-hide" onClick={hide}>×</Button>
    </div>
  )
}
