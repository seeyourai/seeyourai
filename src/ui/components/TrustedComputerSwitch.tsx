// A computer card's "Trusted" switch (worker cards and this computer's "Jobs on this computer"): the owner marks a computer
// they own once, and its jobs get normal network (workers/trusted-computers.ts, docs/WORKERS.md "Trusted computers").
// Anyone reads; only the owner's signed-in session changes it (the server refuses anyone else).

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { withTrust } from '../trusted-computers.ts'
import { LOCAL_WORKER } from '../../lib/core/local-worker.ts'
import { Switch } from '@/components/ui/switch'

export function TrustedComputerSwitch({ name, label, isOwner, onChanged }: { name: string; label: string; isOwner: boolean; onChanged?: () => void }) {
  const state = usePoll(api.trustedComputers, 60_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!state.data) return null
  const list = state.data.computers
  const on = list.includes(name)
  const change = async (next: boolean) => {
    setBusy(true); setError(null)
    try { await api.setTrustedComputers(withTrust(list, name, next)); onChanged?.() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { state.reload(); setBusy(false) }
  }
  return (
    <div className="mt-3" data-testid={`trusted-computer-${name}`}>
      <div className="row between gap-3 max-sm:flex-col max-sm:items-stretch" data-testid={`trusted-computer-row-${name}`}>
        <div className="small muted">
          <b>Trusted</b>: {label}'s jobs get normal network (setup with no allow lists, the agent any public host over HTTPS), and may look things up in the memory of the agent they work for, except its private notes. Their files stay limited as before.{name !== LOCAL_WORKER && ' You can open a terminal on it from here, unless it is turned off there.'} Mark only a computer you own: an agent with network can be steered by what it reads into sending code out.
          {!isOwner && ' Only the owner can change this.'}
        </div>
        <Switch className="max-sm:self-start max-sm:my-2.5 max-sm:after:-inset-y-3.5" checked={on} disabled={busy || !isOwner} aria-label={`Trust ${label}`} data-testid={`trusted-computer-switch-${name}`}
          onCheckedChange={v => void change(v)} />
      </div>
      {error && <div role="status" className="tiny mt-2 text-err">{error}</div>}
    </div>
  )
}
