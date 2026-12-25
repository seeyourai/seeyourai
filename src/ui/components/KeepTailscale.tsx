// "Keep Tailscale connected" (src/keep-tailscale): one choice for this computer, or for a worker from here.
// Not shown for a computer without Tailscale, nor for a worker on an older release, which does not report it.

import { useState } from 'react'
import { api, type WorkerInstance } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { runWorkerCommand } from '../worker-command-wait.ts'
import { KEEP_HINT, KEEP_LABEL, KEEP_TAILSCALE, KEEP_TITLE, KEEP_UNDECIDED, type KeepTailscale } from '../../keep-tailscale/view.ts'
import { Item, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ErrorBox } from './basics.tsx'

export function KeepTailscaleChoice({ value, disabled, note, error, onChoose }: { value: KeepTailscale | null; disabled: boolean; note?: string | null; error?: string | null; onChoose: (keep: KeepTailscale) => void }) {
  return (
    <div data-testid="keep-tailscale" data-value={value ?? ''}>
      <Item variant="outline" className="min-h-11">
        <ItemContent className="min-w-0 basis-60 gap-0.5">
          <ItemTitle className="text-sm font-medium">{KEEP_TITLE}</ItemTitle>
          <ItemDescription className="line-clamp-none text-sm">{value ? KEEP_HINT[value] : KEEP_UNDECIDED}</ItemDescription>
          {note && <ItemDescription role="status" className="line-clamp-none text-xs">{note}</ItemDescription>}
        </ItemContent>
        <Select value={value ?? ''} disabled={disabled} onValueChange={v => { if (v && v !== value) onChoose(v as KeepTailscale) }}>
          <SelectTrigger aria-label={KEEP_TITLE} className="min-w-36 max-desk:w-full max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11"><SelectValue placeholder="Choose" /></SelectTrigger>
          <SelectContent position="popper" align="end">
            {KEEP_TAILSCALE.map(k => <SelectItem key={k} value={k} className="max-desk:min-h-11 pointer-coarse:min-h-11">{KEEP_LABEL[k]}</SelectItem>)}
          </SelectContent>
        </Select>
      </Item>
      {error && <ErrorBox error={error} />}
    </div>
  )
}

const errorOf = (e: unknown): string => e instanceof Error ? e.message : String(e)

/** This computer's. */
export function KeepTailscaleRow() {
  const state = usePoll(api.keepTailscale, 60_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const s = state.data
  if (!s?.here) return null
  const choose = async (keep: KeepTailscale) => {
    setBusy(true); setError(null)
    try { await api.setKeepTailscale(keep) } catch (e) { setError(errorOf(e)) } finally { state.reload(); setBusy(false) }
  }
  return <KeepTailscaleChoice value={s.setting} disabled={busy || !s.isOwner} error={error} onChoose={k => void choose(k)} />
}

/** A worker's, from its last report. */
export function WorkerKeepTailscale({ worker, isOwner, onChanged }: { worker: WorkerInstance; isOwner: boolean; onChanged: () => void }) {
  const [waiting, setWaiting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const keep = worker.info?.keepTailscale
  if (!keep) return null
  const choose = async (to: KeepTailscale) => {
    setWaiting('Changing…'); setError(null)
    try {
      const r = await runWorkerCommand(worker.name, () => api.workerKeepTailscale(worker.name, to), setWaiting)
      if (!r.ok) setError(r.text)
    } catch (e) { setError(errorOf(e)) } finally { setWaiting(null); onChanged() }
  }
  return <KeepTailscaleChoice value={keep.setting} disabled={!isOwner || waiting !== null} note={waiting} error={error} onChoose={k => void choose(k)} />
}
