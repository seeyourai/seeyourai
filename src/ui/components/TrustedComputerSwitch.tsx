// A computer card's "Trusted" switch (worker cards and this computer's "Jobs on this computer"): the owner marks a computer
// they own once, and its jobs get normal network (lib/jobs/trusted-computers.ts, docs/WORKERS.md "Trusted computers").
// Anyone reads; only the owner's signed-in session changes it (the server refuses anyone else).

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { withTrust } from '../trusted-computers.ts'
import { Switch } from '@/components/ui/switch'

export function TrustedComputerSwitch({ name, label, isOwner, onChanged }: { name: string; label: string; isOwner: boolean; onChanged?: () => void }) {
  const state = usePoll(api.trustedComputers, 60_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The list could not be read (the server says 503): the switch stops, since a save built from a stale or empty list could drop
  // other computers' marks, and says why.
  if (state.error) return <div className="mt-3 tiny text-err" role="status" data-testid={`trusted-computer-${name}`}>The trusted list cannot be read, so it cannot be changed: {state.error}</div>
  if (!state.data) return null
  const list = state.data.computers
  const on = list.includes(name)
  const change = async (next: boolean) => {
    setBusy(true); setError(null)
    try {
      // Read again just before the save: the list on the page can be a minute old, and saving it would undo a mark made elsewhere since.
      const r = await api.setTrustedComputers(withTrust((await api.trustedComputers()).computers, name, next))
      // Unmarked, but a copy there that had the network could not be asked to end yet: said, never silent (the daemon tries again).
      if (r.failed?.length) setError(`The mark is removed, but ${r.failed.map(f => `${f.id} (${f.error})`).join(', ')} could not be asked to end yet: it is tried again about every 15 seconds.`)
      onChanged?.()
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { state.reload(); setBusy(false) }
  }
  return (
    <div className="mt-3" data-testid={`trusted-computer-${name}`}>
      <div className="row between gap-3 max-sm:flex-col max-sm:items-stretch" data-testid={`trusted-computer-row-${name}`}>
        <div className="small muted">
          <b>Trusted</b>: {label}'s jobs get normal network (setup with no allow lists, the agent any public host over HTTPS). Their files stay limited as before. Mark only a computer you own: an agent with network can be steered by what it reads into sending code out.
          {!isOwner && ' Only the owner can change this.'}
        </div>
        <Switch className="max-sm:self-start max-sm:my-2.5 max-sm:after:-inset-y-3.5" checked={on} disabled={busy || !isOwner} aria-label={`Trust ${label}`} data-testid={`trusted-computer-switch-${name}`}
          onCheckedChange={v => void change(v)} />
      </div>
      {error && <div role="status" className="tiny mt-2 text-err">{error}</div>}
    </div>
  )
}
