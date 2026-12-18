// One quiet line on Home after the computer was off, asleep or not ticking for a long time: what was skipped
// because of it (lib/system/gap-text.ts says it). A × hides it; it goes by itself after 24 hours. No modal, no sound.
// Hiding it for every device is an Owner device's (lib/access/scope-policy): a device below hides it on itself only.

import { MoonIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { api } from '../api.ts'
import { deviceKV } from '../chat-seen.ts'
import { useAccess } from '../hooks.ts'
import { mayCall } from '../may-call.ts'
import { gapText, type GapRecord } from '../../lib/system/gap-text.ts'

/** The notice this device hid on itself (a device that may not hide it for everyone). */
const HIDDEN_KEY = 'sya:gap-hidden'

export function GapNotice() {
  const access = useAccess()
  const [gap, setGap] = useState<GapRecord | null>(null)
  useEffect(() => {
    let live = true
    const look = () => api.gapNotice().then(r => { if (live) setGap(r.notice) }, () => { /* no notice */ })
    void look()
    const t = setInterval(() => void look(), 5 * 60_000)
    return () => { live = false; clearInterval(t) }
  }, [])
  if (!gap || deviceKV.get(HIDDEN_KEY) === String(gap.id)) return null
  const hide = () => {
    setGap(null)
    if (mayCall(access, 'POST', '/api/gap-notice/dismiss')) void api.dismissGapNotice(gap.id).catch(() => {})
    else deviceKV.set(HIDDEN_KEY, String(gap.id))
  }
  return (
    <div className="flex items-start gap-2 min-h-11 mb-3 py-1.5 pl-3 pr-0.5 rounded-card border border-line-soft bg-surface text-sm" data-testid="gap-notice" role="status">
      <MoonIcon aria-hidden className="size-4 flex-none text-dim mt-2" />
      <span className="flex-1 min-w-0 pt-1.5 text-dim [overflow-wrap:anywhere]">{gapText(gap)}</span>
      <Button type="button" variant="ghost" size="icon-lg" className="flex-none text-base" aria-label="Hide this" title="Hide this" data-testid="gap-notice-hide" onClick={hide}>×</Button>
    </div>
  )
}
