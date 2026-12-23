// A terminal on a worker (/machines/<name>/terminal, docs/WORKERS.md#a-terminal-on-a-worker): one line that says what it is, Open, and
// then the same full terminal as an agent's. The shell is this page's own: leaving the page ends it. Who may open one is asked by
// the computer every time (workers/terminal-door.ts); a refusal is shown with what to do about it.

import { useEffect, useMemo, useState } from 'react'
import { api, ApiError, workerTerminalSocketUrl } from '../api.ts'
import { computerHref, resolveComputer } from '../computer-page.ts'
import { usePoll } from '../hooks.ts'
import { TERMINAL_LEFT, TERMINAL_LIMITS } from '../../workers/view.ts'
import { beforeOpening, refusalAction, stateRefusal } from '../worker-terminal.ts'
import { Link } from '../components/bot-parts.tsx'
import { FullTerminal, type TerminalSource, TYPING_IDLE_MS } from '../components/FullTerminal.tsx'
import { Empty, Loading } from '../components/basics.tsx'
import { SectionStack } from '../components/Section.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

type Phase = { at: 'before'; ended?: string } | { at: 'opening' } | { at: 'open'; session: string; key: string } | { at: 'refused'; text: string; reason?: string }

export function WorkerTerminalPage({ name }: { name: string }) {
  const [phase, setPhase] = useState<Phase>({ at: 'before' })
  const open = phase.at === 'open'
  const workers = usePoll(api.workers, 15_000, [], !open)
  const worker = resolveComputer(name, [], workers.data?.workers ?? [])?.worker
  const user = worker?.terminal?.user
  // The key lives here and nowhere else, so only this page as it is now can come back to the shell: a reload has lost it.
  const { session, key } = phase.at === 'open' ? phase : { session: '', key: '' }
  const source = useMemo<TerminalSource>(() => ({
    url: () => workerTerminalSocketUrl(name, session),
    typingLine: `${name}${user ? ` as ${user}` : ''} · closing this page ends it`,
    watchingLine: `${name}${user ? ` as ${user}` : ''} · view only · closing this page ends it`,
    lockTitle: `Tap to type into the shell on ${name}`,
    lockText: `Keys go straight to ${name}. It goes back to view only after ${Math.round(TYPING_IDLE_MS / 60_000)} minutes without a key, and ends after ${TERMINAL_LIMITS.idleMs / 60_000}.`,
    own: { key, leaveCode: TERMINAL_LEFT, resumeMs: TERMINAL_LIMITS.awayMs, onEnded: why => setPhase({ at: 'before', ended: why }) },
  }), [name, session, key, user])
  // Left while the worker was still answering: what it opened is ended, not left waiting for a page.
  const [gone] = useState(() => ({ left: false }))
  useEffect(() => { gone.left = false; return () => { gone.left = true } }, [gone])

  const start = async () => {
    setPhase({ at: 'opening' })
    try {
      const r = await api.workerTerminal(name)
      if (gone.left) { void api.workerTerminalEnd(name).catch(() => {}); return }
      setPhase({ at: 'open', session: r.session, key: r.key })
    } catch (e) {
      setPhase({ at: 'refused', text: e instanceof Error ? e.message : String(e), ...(e instanceof ApiError && e.reason ? { reason: e.reason } : {}) })
    }
  }

  const known = phase.at === 'before' && !phase.ended ? stateRefusal(name, worker?.terminal ? worker.terminal.state : worker ? 'old' : undefined) : null
  const refused = phase.at === 'refused' ? phase : known
  return (
    <SectionStack>
      <h1 className="page m-0 [overflow-wrap:anywhere]" data-testid="worker-terminal-title">Terminal on <Link to={computerHref(name)} className="underline">{name}</Link></h1>
      {!worker && !open ? (
        workers.data || workers.error ? <Empty>No worker called {name} is known here. <Link to="/machines">All computers</Link></Empty> : <Loading what="Looking for this computer" />
      ) : open ? (
        <FullTerminal key={session} name={name} source={source} />
      ) : refused ? (
        <Refusal worker={name} text={refused.text} reason={refused.reason} again={() => void start()} />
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

function Refusal({ worker, text, reason, again }: { worker: string; text: string; reason?: string; again: () => void }) {
  const a = refusalAction(worker, reason, typeof location === 'undefined' ? '/' : location.pathname)
  const act = async () => {
    if ('act' in a && a.act === 'end') await api.workerTerminalEnd(worker).catch(() => { /* it had ended */ })
    again()
  }
  return (
    <Card className="term-refused max-w-xl gap-3 px-4" data-testid="worker-terminal-refused">
      <p className="small wrap-anywhere"><strong>{text}</strong></p>
      {'href' in a
        ? <Button asChild className="min-h-11 self-start desk:min-h-9"><a href={a.href}>{a.label}</a></Button>
        : <Button className="min-h-11 self-start desk:min-h-9" onClick={() => void act()}>{a.label}</Button>}
    </Card>
  )
}
