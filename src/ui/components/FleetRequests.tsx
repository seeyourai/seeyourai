// Fleet changes waiting for the owner's OK (commands/fleet-change.ts, fleet-routes.ts): the lead bot asked to
// change the model, effort or restart of other bots, and nothing changes until they approve. One card per
// request, one decision per card. Shown on Home and on the asking bot's page. A device that may not answer
// (no signed-in session, or sign-in off) is told how to answer from the terminal instead.

import { useState } from 'react'
import { ShieldCheckIcon } from 'lucide-react'
import { api, type FleetRequestView } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { useBotNames } from '../useBotLabel.ts'
import { ErrorBox } from './basics.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

/** What the request does, in the owner's words. */
export function requestTitle(r: Pick<FleetRequestView, 'action' | 'value' | 'restart'>): string {
  if (r.action === 'set-model') return `Change the model to ${r.value}${r.restart ? ' and restart' : ''}`
  if (r.action === 'set-effort') return `Change the effort to ${r.value}${r.restart ? ' and restart' : ''}`
  return 'Restart'
}

/** What Approve does, in one line. */
export function approveSays(r: Pick<FleetRequestView, 'action' | 'restart'>): string {
  if (r.action === 'restart' || r.restart) return 'Approve restarts each agent when it is idle.'
  return 'Approve saves it; each agent uses it from its next restart.'
}

export function FleetRequestCards({ from }: { from?: string }) {
  const state = usePoll(() => api.fleetRequests(), 15_000)
  const label = useBotNames()
  const list = (state.data?.requests ?? []).filter(r => !from || r.askedBy === from)
  if (!list.length) return null
  return (
    <div className="mb-3 flex flex-col gap-2.5" data-testid="fleet-requests">
      {list.map(r => <RequestCard key={r.id} r={r} refusal={state.data?.refusal ?? null} label={label} onDone={state.reload} />)}
    </div>
  )
}

function RequestCard({ r, refusal, label, onDone }: { r: FleetRequestView; refusal: string | null; label: (b: string) => string; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const answer = async (approve: boolean) => {
    setBusy(true); setErr(null)
    try { await api.answerFleetRequest(r.id, approve); onDone() } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const asker = r.askedBy === 'unknown' ? 'A command' : label(r.askedBy)
  return (
    <Card className="flex flex-col gap-2 border-warn/50 p-4" data-testid="fleet-request">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <ShieldCheckIcon className="size-4 text-warn" aria-hidden />
        <span>{asker} asks for your OK</span>
      </div>
      <h3 className="m-0 text-base font-semibold">{requestTitle(r)}</h3>
      <p className="m-0 text-sm"><span className="text-muted-foreground">For </span>{r.bots.map(b => label(b)).join(', ')}</p>
      <p className="m-0 text-xs text-muted-foreground">{approveSays(r)}</p>
      {refusal
        ? <p className="m-0 text-sm" data-testid="fleet-request-terminal">
            {refusal === 'sign-in-off' ? 'Sign-in is off on this computer, so answer it in your own terminal:' : 'Sign in to answer it here, or in your own terminal:'}
            <code className="mt-1 block break-all font-mono text-xs">seeyourai fleet approve {r.id}</code>
          </p>
        : <div className="flex flex-wrap gap-2 pt-1">
            <Button type="button" disabled={busy} onClick={() => void answer(true)} data-testid="fleet-request-approve">Approve</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void answer(false)} data-testid="fleet-request-decline">Decline</Button>
          </div>}
      {err && <ErrorBox error={err} />}
    </Card>
  )
}
