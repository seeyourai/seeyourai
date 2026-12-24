// A terminal on a worker (/machines/<name>/terminal, docs/WORKERS.md#a-terminal-on-a-worker): one line that says what it is, Open, and
// then the same full terminal as an agent's. The shell is this page's own: leaving the page ends it. Who may open one is asked by
// the computer every time (workers/terminal-door.ts); a refusal is shown with what to do about it.

import { useMemo } from 'react'
import { api } from '../api.ts'
import { computerHref, resolveComputer } from '../computer-page.ts'
import { usePoll } from '../hooks.ts'
import { TERMINAL_LIMITS } from '../../workers/view.ts'
import { useWorkerTerminal } from '../useWorkerTerminal.ts'
import { beforeOpening, stateRefusal } from '../worker-terminal.ts'
import { Link } from '../components/bot-parts.tsx'
import { FullTerminal, type TerminalSource, TYPING_IDLE_MS } from '../components/FullTerminal.tsx'
import { WorkerTerminalRefusal } from '../components/WorkerTerminalRefusal.tsx'
import { Empty, Loading } from '../components/basics.tsx'
import { SectionStack } from '../components/Section.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

export function WorkerTerminalPage({ name }: { name: string }) {
  const { phase, start, endOther, link } = useWorkerTerminal(name, 'shell')
  const open = phase.at === 'open'
  const workers = usePoll(api.workers, 15_000, [], !open)
  const worker = resolveComputer(name, [], workers.data?.workers ?? [])?.worker
  const user = worker?.terminal?.user
  const source = useMemo<TerminalSource>(() => ({
    typingLine: `${name}${user ? ` as ${user}` : ''} · closing this page ends it`,
    watchingLine: `${name}${user ? ` as ${user}` : ''} · view only · closing this page ends it`,
    lockTitle: `Tap to type into the shell on ${name}`,
    lockText: `Keys go straight to ${name}. It goes back to view only after ${Math.round(TYPING_IDLE_MS / 60_000)} minutes without a key, and ends after ${TERMINAL_LIMITS.idleMs / 60_000}.`,
    url: link.url,
    own: { ...link.own, shell: true },
  }), [name, link, user])

  const known = phase.at === 'before' && !phase.ended ? stateRefusal(name, worker?.terminal ? worker.terminal.state : worker ? 'old' : undefined) : null
  const refused = phase.at === 'refused' ? phase : known
  return (
    <SectionStack>
      <h1 className="page m-0 [overflow-wrap:anywhere]" data-testid="worker-terminal-title">Terminal on <Link to={computerHref(name)} className="underline">{name}</Link></h1>
      {!worker && !open ? (
        workers.data || workers.error ? <Empty>No worker called {name} is known here. <Link to="/machines">All computers</Link></Empty> : <Loading what="Looking for this computer" />
      ) : open ? (
        <FullTerminal key={phase.session} name={name} source={source} />
      ) : refused ? (
        <WorkerTerminalRefusal worker={name} text={refused.text} reason={refused.reason} again={() => void start()} endOther={() => void endOther()} />
      ) : (
        <Card className="max-w-xl gap-3 px-4" data-testid="worker-terminal-before">
          {phase.at === 'before' && phase.ended && <p className="small"><strong>{phase.ended}</strong></p>}
          <p className="small">{beforeOpening(name, user)}</p>
          <Button className="min-h-11 self-start desk:min-h-9" disabled={phase.at === 'opening'} onClick={() => void start()}>{phase.at === 'opening' ? 'Opening…' : 'Open terminal'}</Button>
        </Card>
      )}
    </SectionStack>
  )
}
