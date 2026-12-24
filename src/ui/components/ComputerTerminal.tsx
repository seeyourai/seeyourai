// On a computer's page: the way to its terminal, and the owner's terminal on a worker that is open now, with End. On the worker's
// own dashboard the same line says that its primary's owner has one open there.

import { useState } from 'react'
import { SquareTerminal } from 'lucide-react'
import { api, type WorkerInstance } from '../api.ts'
import { computerTerminalHref } from '../computer-page.ts'
import { usePoll } from '../hooks.ts'
import { LOCAL_WORKER } from '../../lib/core/local-worker.ts'
import { sinceWords } from '../worker-terminal.ts'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { Button } from '@/components/ui/button'

/** `worker`: absent = this computer. */
export function ComputerTerminal({ worker, onChanged }: { worker?: WorkerInstance; onChanged: () => void }) {
  const own = usePoll(() => api.workerService().catch(() => null), 15_000, [], !worker)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { since, open } = (worker ? worker.terminal : own.data?.terminal) ?? {}
  const end = async () => {
    setBusy(true); setError(null)
    try {
      if (worker) { await api.workerTerminalEnd(worker.name); onChanged() }
      else { await api.ownTerminalEnd(); own.reload() }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="computer-terminal">
      <Button asChild variant="outline" className="min-h-11 desk:min-h-9">
        <Link to={computerTerminalHref(worker?.name ?? LOCAL_WORKER)}><SquareTerminal aria-hidden />Terminal</Link>
      </Button>
      {since && (
        <span className="small flex flex-wrap items-center gap-2" data-testid="terminal-open">
          <span className="st ok" />
          <span>{open === 'steward' ? "The Steward's terminal" : 'Terminal'} open since {sinceWords(since)}{worker ? '' : `, from ${own.data?.joined ? new URL(own.data.joined.url).hostname : 'its primary'}`}</span>
          <Button size="sm" variant="outline" className="max-desk:min-h-11" disabled={busy} onClick={() => void end()}>End</Button>
        </span>
      )}
      {error && <ErrorBox error={error} />}
    </div>
  )
}
