// A clone's terminal, beside its chat (CloneChat's Terminal tab). "Watch" is its tmux pane as text, refreshed every couple of seconds, read
// only; it follows the bottom until you scroll up to read. "Full terminal" is the agent's own full terminal (FullTerminal) on the clone's
// session: it opens view only, and typing needs "Start typing" and this device allowed to use the terminal (the server's terminal-access
// check, the same as for an agent). A clone on a worker has neither yet: its pane is on that computer.

import { useEffect, useRef } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { ErrorBox } from './basics.tsx'
import { TerminalModes } from './FullTerminal.tsx'

export function CloneTerminal({ id, computer }: { id: string; computer?: string }) {
  if (computer) return <p className="m-0 text-sm text-muted-foreground" role="status" data-testid="clone-terminal-remote">This clone runs on {computer}; its terminal isn&apos;t viewable from here yet.</p>
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="clone-terminal-modes">
      <TerminalModes name={id} linesLabel="Watch">
        <ClonePane id={id} />
      </TerminalModes>
    </div>
  )
}

function ClonePane({ id }: { id: string }) {
  const q = usePoll(() => api.cloneTerminal(id), 2000, [id])
  const box = useRef<HTMLPreElement>(null)
  const stuck = useRef(true)
  const text = q.data?.text ?? ''
  useEffect(() => {
    const el = box.current
    if (el && stuck.current) el.scrollTop = el.scrollHeight
  }, [text])
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1" data-testid="clone-terminal">
      {q.error && !q.data && <ErrorBox error={q.error} />}
      <pre
        ref={box}
        onScroll={e => { const el = e.currentTarget; stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24 }}
        className="m-0 min-h-[60vh] flex-1 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-md border border-line bg-[#0d1017] p-2 font-mono text-[11px] leading-snug text-[#e6e6e6] sm:text-xs"
        tabIndex={0}
        aria-label="Clone terminal (read only)"
        data-testid="clone-terminal-pane"
      >{text.replace(/\s+$/, '') || (q.data ? 'The terminal is empty.' : 'Loading…')}</pre>
      <p className="m-0 text-xs text-muted-foreground">Read only. Type to the clone in the Chat tab, or open Full terminal to answer a prompt with real keys.</p>
    </div>
  )
}
