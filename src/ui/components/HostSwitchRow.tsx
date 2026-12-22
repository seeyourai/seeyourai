// Agent settings: the Steward's on/off switch (docs/STEWARD.md). Off: the Steward is turned off (its session ends,
// its memory stays) and none is made. On: it is turned on, or made now (a removed one is made new). Only the
// owner's signed-in session changes it. The switch shows what the computer says, so a refused change
// puts it back and the reason shows under the row.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Item, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
import { Switch } from '@/components/ui/switch'
import { ErrorBox } from './basics.tsx'
import type { HostSwitchState } from '../api.ts'

/** What the row says about the Steward right now, one plain line. */
export function hostSwitchNote(s: Pick<HostSwitchState, 'state' | 'maintainer'>): string {
  if (s.state === 'removed') return 'Removed from this computer. Turn it on to make a new one.'
  if (s.state === 'off') return s.maintainer ? 'Off. Its memory is kept; turn it on to bring it back.' : 'Off.'
  return s.maintainer ? 'On. Turning it off ends its current session.' : 'On: it is made once this computer is set up.'
}

export function HostSwitchCard({ state, busy, error, onSet }: { state: HostSwitchState; busy: boolean; error?: string | null; onSet: (on: boolean) => void }) {
  return (
    <div data-testid="host-switch" data-state={state.state}>
      <Item variant="outline" className="min-h-11 flex-nowrap">
        <ItemContent className="min-w-0 gap-0.5">
          <ItemTitle className="text-sm font-medium">Steward</ItemTitle>
          <ItemDescription className="line-clamp-none text-sm">
            An agent that looks after this computer: it checks what your agents can reach and suggests changes you approve.
          </ItemDescription>
          <span className="text-xs text-muted-foreground" data-testid="host-switch-note">{hostSwitchNote(state)}</span>
          {!state.isOwner && <span className="text-xs text-faint">Only you, signed in as Owner, can turn the Steward on or off.</span>}
        </ItemContent>
        <Switch checked={state.state === 'on'} disabled={busy || !state.isOwner} onCheckedChange={onSet} aria-label="Steward" />
      </Item>
      {error && <ErrorBox error={error} />}
    </div>
  )
}

export function HostSwitchRow() {
  const poll = usePoll(api.hostSwitch, 30_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!poll.data) return poll.error ? <ErrorBox error={poll.error} /> : null
  const set = async (on: boolean) => {
    setBusy(true); setError(null)
    try { setError((await api.setHostSwitch(on)).notStarted ?? null) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { poll.reload(); setBusy(false) }
  }
  return <HostSwitchCard state={poll.data} busy={busy} error={error} onSet={set} />
}
