// "Add a passkey" for the browser in front of you (Settings, Sign-in & devices). AddPasskeyView draws
// each state (a test or a media scene can); AddPasskey connects it. Who may is decided by the server:
// an Owner session with a fresh sign-in, else the sign-in sheet opens first (passkey-add.ts).

import { useEffect, useState } from 'react'
import { KeyRoundIcon } from 'lucide-react'
import { addPasskeyHere, addPasskeyState, defaultPasskeyName, fetchPasskeyEnv, type AddPasskeyState } from '../passkey-add.ts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export interface AddPasskeyViewProps {
  state: AddPasskeyState
  name: string
  busy?: boolean
  error?: string | null
  done?: string | null
  onName?: (v: string) => void
  onAdd?: () => void
}

export function AddPasskeyView({ state, name, busy = false, error, done, onName, onAdd }: AddPasskeyViewProps) {
  if (state.kind === 'blocked') {
    return (
      <div className="flex flex-col gap-1" data-testid="add-passkey-blocked">
        <p className="small muted m-0">{state.why}</p>
        <p className="tiny faint m-0">{state.instead}</p>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2" data-testid="add-passkey">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs text-faint" htmlFor="add-passkey-name">
          Name for this passkey
          <Input id="add-passkey-name" data-testid="add-passkey-name" value={name} maxLength={60} onChange={e => onName?.(e.target.value)} className="h-9" />
        </label>
        <Button type="button" size="sm" disabled={busy} onClick={() => onAdd?.()} data-testid="add-passkey-button">
          <KeyRoundIcon aria-hidden="true" /> {busy ? 'Waiting for the passkey…' : 'Add a passkey'}
        </Button>
      </div>
      <p className="tiny faint m-0">{state.note} If it asks you to confirm it is you, sign in again first: that only counts when it is under 5 minutes old.</p>
      {done && <p role="status" className="small m-0" data-testid="add-passkey-done">{done}</p>}
      {error && <p role="alert" className="small access-err m-0" data-testid="add-passkey-error">{error}</p>}
    </div>
  )
}

export function AddPasskey({ reload }: { reload?: () => void }) {
  const [state, setState] = useState<AddPasskeyState | null>(null)
  const [name, setName] = useState(() => defaultPasskeyName(typeof navigator === 'undefined' ? '' : navigator.userAgent, (navigator as { userAgentData?: { platform?: string } }).userAgentData))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  useEffect(() => { void fetchPasskeyEnv().then(e => setState(addPasskeyState(e))) }, [])
  if (!state) return null
  const add = async () => {
    setBusy(true); setError(null); setDone(null)
    try { const r = await addPasskeyHere(name.trim()); setDone(`Added "${r.label}". You can sign in with it next time.`); reload?.() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return <AddPasskeyView state={state} name={name} busy={busy} error={error} done={done} onName={setName} onAdd={add} />
}
