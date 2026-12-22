// A computer card's "Send jobs here automatically" switch (worker cards and "Jobs on this computer"): off, only a job that names the
// computer goes there (docs/WORKERS.md "Keep a computer out"). Anyone reads; only the owner's signed-in session changes it.

import { useState } from 'react'
import { api } from '../api.ts'
import { Switch } from '@/components/ui/switch'

export function AutoRouteSwitch({ name, label, on, isOwner, onChanged }: { name: string; label: string; on: boolean | undefined; isOwner: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (on === undefined) return null // an older computer does not have the setting
  const change = async (next: boolean) => {
    setBusy(true); setError(null)
    try { await api.setAutoRoute(name, next); onChanged() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  return (
    <div className="mt-3" data-testid={`auto-route-${name}`}>
      <div className="row between gap-3 max-sm:flex-col max-sm:items-stretch">
        <div className="small muted">
          <b>Send jobs here automatically</b>. Off, only a job that names this computer runs on it.
          {!isOwner && ' Only the owner can change this.'}
        </div>
        <Switch className="max-sm:self-start max-sm:my-2.5 max-sm:after:-inset-y-3.5" checked={on} disabled={busy || !isOwner} aria-label={`Send jobs to ${label} automatically`} data-testid={`auto-route-switch-${name}`}
          onCheckedChange={v => void change(v)} />
      </div>
      {error && <div role="status" className="tiny mt-2 text-err">{error}</div>}
    </div>
  )
}
