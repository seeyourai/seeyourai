// "Background running stopped N hours ago: schedules and updates are paused": Home's banner when the
// every-minute background job is not running and the dashboard could not restart it itself. [Fix it]
// asks the owner (fresh sign-in, handled by the api) and runs the same repair; the terminal command
// is the fallback.

import { TriangleAlertIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { api } from '../api.ts'

type Status = { running: boolean; message: string | null; command: string }

export function BackgroundBanner() {
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    const look = () => api.background().then(s => { if (live) setStatus(s) }, () => { /* no banner */ })
    void look()
    const t = setInterval(() => void look(), 60_000)
    return () => { live = false; clearInterval(t) }
  }, [])
  // Also shown while it runs when only the daemon ticks: the background job is the fallback and it is gone.
  if (!status || !status.message) return null
  const fix = async () => {
    setBusy(true); setError(null)
    try {
      const r = await api.fixBackground()
      setStatus(r)
      if (!r.running) setError(r.error ?? 'It did not start. Try the command below.')
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <div className="mb-3 py-1.5 px-3 rounded-card border border-warn/50 bg-surface text-sm" data-testid="background-banner" role="status">
      <div className="flex items-center gap-2 min-h-9">
        <TriangleAlertIcon aria-hidden className="size-4 flex-none text-warn" />
        <span className="flex-1 min-w-0 text-fg [overflow-wrap:anywhere]">{status.message}</span>
        <Button size="sm" className="flex-none" onClick={() => void fix()} disabled={busy} data-testid="background-fix">Fix it</Button>
      </div>
      {error && <p className="text-destructive mt-1" role="alert">{error}</p>}
      <p className="text-muted-foreground mt-1">Or in a terminal on this computer: <code>{status.command}</code></p>
    </div>
  )
}
