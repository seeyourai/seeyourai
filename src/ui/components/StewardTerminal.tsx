// The Terminal view of a worker's Steward (docs/STEWARD.md#its-terminal): its live session there, over the worker terminal's own
// connection, looking and behaving like an agent's full terminal here. Choosing Terminal is asking for it, so it opens by itself, once;
// leaving the view, or the page, only detaches.

import { useEffect, useRef } from 'react'
import { api } from '../api.ts'
import { TERMINAL_LIMITS } from '../../workers/view.ts'
import { usePoll } from '../hooks.ts'
import { useWorkerTerminal, type WorkerTerminalPhase } from '../useWorkerTerminal.ts'
import { stateRefusal } from '../worker-terminal.ts'
import { Loading } from './basics.tsx'
import { agentSource, FullTerminal, type TerminalSource, TYPING_IDLE_MS } from './FullTerminal.tsx'
import { WorkerTerminalRefusal } from './WorkerTerminalRefusal.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

export function StewardTerminal({ worker, offline }: { worker: string; /** Not heard from now. */ offline: boolean }) {
  const { phase, start, endOther, link } = useWorkerTerminal(worker, 'steward')
  const open = phase.at === 'open'
  const workers = usePoll(api.workers, 15_000, [], !open)
  const row = workers.data?.workers.find(w => w.name === worker)
  const known = stateRefusal(worker, offline ? 'away' : row?.terminal ? row.terminal.steward ?? 'old' : undefined, 'steward')
  const ready = !known && (!!workers.data || !!workers.error)
  const asked = useRef(false)
  useEffect(() => {
    if (!ready || asked.current) return
    asked.current = true
    void start()
  }, [ready])
  const source: TerminalSource = {
    ...agentSource(`steward@${worker}`), ...link,
    lockText: `Keys go straight to the Steward, as if you were at its terminal. It goes back to view only after ${Math.round(TYPING_IDLE_MS / 60_000)} minutes without a key, and closes after ${TERMINAL_LIMITS.idleMs / 60_000}. The Steward keeps running.`,
  }
  return <StewardTerminalScreen worker={worker} phase={phase} known={known} source={source} again={() => void start()} endOther={() => void endOther()} />
}

/** The view, from what is known: drawn the same on the server (tests) as in the browser. */
export function StewardTerminalScreen({ worker, phase, known, source, again, endOther }: {
  worker: string; phase: WorkerTerminalPhase; known: { reason: string; text: string } | null; source: TerminalSource; again: () => void; endOther: () => void
}) {
  const refused = phase.at === 'refused' ? phase : phase.at === 'before' ? known : null
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto" data-testid="steward-terminal">
      {phase.at === 'open' ? <FullTerminal key={phase.session} name={`steward@${worker}`} source={source} />
        : refused ? <WorkerTerminalRefusal worker={worker} text={refused.text} reason={refused.reason} again={again} endOther={endOther} />
        : phase.at === 'before' && phase.ended ? (
          <Card className="max-w-xl gap-3 px-4" data-testid="steward-terminal-ended">
            <p className="small"><strong>{phase.ended}</strong></p>
            <p className="small">Only this view of it: the Steward's own session is not touched.</p>
            <Button className="min-h-11 self-start desk:min-h-9" onClick={again}>Open again</Button>
          </Card>
        ) : <Loading what="Opening the terminal" />}
    </div>
  )
}
