// A clone's terminal, beside its chat (CloneChat's Terminal tab). "Watch" is its tmux pane as text, refreshed every couple of seconds, read
// only; it follows the bottom until you scroll up to read. "Full terminal" is the agent's own full terminal (FullTerminal) on the clone's
// session: it opens view only, and typing needs "Start typing" and this device allowed to use the terminal (the server's terminal-access
// check, the same as for an agent). A clone on a worker has no pane (it is a headless process): it shows its activity instead, what it reported, read only and refreshed the same way.

import { useEffect, useRef } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { ErrorBox } from './basics.tsx'
import { TerminalModes } from './FullTerminal.tsx'

export function CloneTerminal({ id, computer }: { id: string; computer?: string }) {
  if (computer) return <CloneActivity id={id} computer={computer} />
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="clone-terminal-modes" data-no-pull>
      <TerminalModes name={id} linesLabel="Watch" fill>
        <ClonePane id={id} />
      </TerminalModes>
    </div>
  )
}

/** A clone on a worker: its reported activity as text, read only. Falls back to a plain note when this computer cannot show it. */
function CloneActivity({ id, computer }: { id: string; computer: string }) {
  const q = usePoll(() => api.cloneTerminal(id), 2000, [id])
  if (q.error && !q.data) return <p className="m-0 text-sm text-muted-foreground" role="status" data-testid="clone-terminal-remote">This clone runs on {computer}; its activity could not be read from here ({String(q.error)}).</p>
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="clone-terminal-remote" data-no-pull>
      <ClonePane id={id} label="Clone activity on another computer (read only)" note={`Activity on ${computer}: what the clone reported, not a raw terminal. It refreshes every couple of seconds. Type to it in the Chat tab.`} />
    </div>
  )
}

function ClonePane({ id, label = 'Clone terminal (read only)', note }: { id: string; label?: string; note?: string }) {
  const q = usePoll(() => api.cloneTerminal(id), 2000, [id])
  const box = useRef<HTMLPreElement>(null)
  const stuck = useRef(true)
  const text = q.data?.text ?? ''
  useEffect(() => {
    const el = box.current
    if (el && stuck.current) el.scrollTop = el.scrollHeight
  }, [text])
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1" data-testid="clone-terminal" data-no-pull>
      {q.error && !q.data && <ErrorBox error={q.error} />}
      <pre
        ref={box}
        onScroll={e => { const el = e.currentTarget; stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24 }}
        className="m-0 min-h-40 flex-1 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-md border border-line bg-[#0d1017] p-2 font-mono text-xs leading-snug text-[#e6e6e6]"
        tabIndex={0}
        aria-label={label}
        data-testid="clone-terminal-pane"
      >{text.replace(/\s+$/, '') || (q.data ? 'The terminal is empty.' : 'Loading…')}</pre>
      <p className="m-0 text-xs text-muted-foreground">{note ?? 'Read only. Type to the clone in the Chat tab, or open Full terminal to answer a prompt with real keys.'}</p>
    </div>
  )
}
