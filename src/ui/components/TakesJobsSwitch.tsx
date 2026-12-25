// The "Takes jobs" switch of a computer (a worker, this computer or a Claude cloud account), on its card and its page. Off, no new
// job and no new clone starts there, also not one that names it (docs/WORKERS.md "Switch a computer off"). Anyone reads; only the
// owner's signed-in session changes it.

import { useState } from 'react'
import { JOBS_OFF_CLONES_WORDS, offWords } from '../../lib/core/local-worker.ts'
import { api, type LocalJobsState } from '../api.ts'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'

export interface TakesJobsProps {
  label: string
  on: boolean
  /** Said under the label while there is something to say: off, and what still runs. */
  words?: string | null
  isOwner: boolean
  set: (on: boolean) => Promise<unknown>
  onChanged: () => void
  /** This computer with jobs off that still starts clones: the way to switch it off in full. */
  canStopClones?: boolean
  testid: string
}

export function TakesJobsSwitch({ label, on, words, isOwner, set, onChanged, canStopClones, testid }: TakesJobsProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = async (next: boolean) => {
    setBusy(true); setError(null)
    try { await set(next); onChanged() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  return (
    <div className="mt-3" data-testid={`${testid}-row`}>
      <div className="row between gap-3">
        <div className="small min-w-0">
          <b>Takes jobs</b>
          {words && <div className="muted" role="status" data-testid={`${testid}-words`}>{words}</div>}
          {!isOwner && <div className="tiny faint">Only the owner can change this.</div>}
        </div>
        <Switch className="max-sm:after:-inset-y-3.5" checked={on} disabled={busy || !isOwner} aria-label={`${label} takes jobs`} data-testid={`${testid}-switch`}
          onCheckedChange={v => void change(v)} />
      </div>
      {canStopClones && isOwner && (
        <Button variant="outline" size="sm" className="mt-2 max-sm:min-h-11" disabled={busy} data-testid={`${testid}-no-clones`} onClick={() => void change(false)}>Stop clones too</Button>
      )}
      {error && <div role="status" className="tiny mt-2 text-err">{error}</div>}
    </div>
  )
}

/** A worker or a Claude cloud account by its name as a computer. `words: false`: its card already says it is off. */
export function ComputerTakesJobs({ name, label, off, running, words = true, isOwner, onChanged }: { name: string; label: string; off: boolean | undefined; running?: number; words?: boolean; isOwner: boolean; onChanged: () => void }) {
  return <TakesJobsSwitch label={label} on={!off} words={off && words ? offWords(running ?? 0) : null} isOwner={isOwner} set={v => api.setTakesJobs(name, v)} onChanged={onChanged} testid={`takes-jobs-${name}`} />
}

/** This computer: on is its "run jobs here" setting. Not on has two meanings, told apart in words: switched off (no jobs, no clones), or jobs never turned on. */
export function LocalTakesJobs({ state: st, onChanged, testid = 'local-jobs' }: { state: LocalJobsState; onChanged: () => void; testid?: string }) {
  return (
    <TakesJobsSwitch label="This computer" on={st.enabled} words={st.off ? offWords(st.stillRunning ?? 0, true) : st.enabled ? null : JOBS_OFF_CLONES_WORDS}
      canStopClones={!st.enabled && !st.off} isOwner={st.isOwner} set={v => api.setLocalJobs({ enabled: v })} onChanged={onChanged} testid={testid} />
  )
}
