// The pieces the Brain page's screens share: a note in a list, a text before and after, a read that waits or failed.

import { useSyncExternalStore, type ReactNode } from 'react'
import { LockIcon } from 'lucide-react'
import { showHidden } from '../../brain/held-text.ts'
import type { NoteLine } from '../../brain-api/owner/types.ts'
import { pageOf } from '../../lib/core/nav.ts'
import type { Async } from '../hooks.ts'
import { useBotNames } from '../useBotLabel.ts'
import { Empty, ErrorBox, Loading } from '../components/basics.tsx'
import { Link } from '../components/bot-parts.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { noteHref } from './place.ts'
import { agoWords, dateWords, kindWords, type Line } from './words.ts'

/** Tailwind's `desk:`. */
export const DESK = '(min-width: 860px)'
const watchDesk = (on: () => void): (() => void) => { const q = matchMedia(DESK); q.addEventListener('change', on); return () => q.removeEventListener('change', on) }
/** The page is as wide as a desktop. */
export const useDesk = (): boolean => useSyncExternalStore(watchDesk, () => matchMedia(DESK).matches, () => false)

/** An agent as people call it. */
export function useAgentName(): (agent: string) => string {
  const label = useBotNames()
  return agent => label(agent, agent)
}

/** What was read, or that it is coming or failed. A failure to read again shows over what was read last. */
export function Read<T>({ of, what, children }: { of: Pick<Async<T>, 'data' | 'error' | 'reload'>; what: string; children: (data: T) => ReactNode }) {
  const failed = of.error !== null && (
    <div className="flex flex-col items-start gap-2" role="alert" data-testid="brain-failed">
      <ErrorBox error={of.error} />
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={of.reload}>Try again</Button>
        {/* Every read here is the owner's alone, so a refusal is most often the sign-in. */}
        {of.data === null && <Button asChild variant="ghost"><Link to={pageOf('access').path}>{pageOf('access').label}</Link></Button>}
      </div>
    </div>
  )
  if (of.data === null) return failed || <Loading what={what} />
  return <>{failed}{children(of.data)}</>
}

export { Empty }

/** The marks a note carries in a list and on its page. */
export function NoteMarks({ note }: { note: Pick<NoteLine, 'private' | 'outdated' | 'replaced_by'> }) {
  return (
    <>
      {note.private && <Badge variant="outline"><LockIcon aria-hidden />Private</Badge>}
      {(note.outdated || note.replaced_by) && <Badge variant="warn">{note.outdated ? 'Outdated' : 'Replaced'}</Badge>}
    </>
  )
}

/** One note in a list: its title and line, and whose it is and how old. `children`: more under it (a search result's piece of text). */
export function NoteRow({ note, showAgent = true, showKind = false, title, children }: { note: NoteLine; showAgent?: boolean; showKind?: boolean; title?: ReactNode; children?: ReactNode }) {
  const nameOf = useAgentName()
  const facts = [...(showAgent ? [nameOf(note.agent)] : []), ...(showKind ? [kindWords(note.type), dateWords(note.changed)] : [agoWords(note.age)])]
  return (
    <li className="border-t border-line-soft first:border-t-0" data-testid="note-row">
      <Link className="flex min-h-11 min-w-0 flex-col gap-0.5 rounded-sm px-2 py-2.5 text-inherit hover:bg-accent" to={noteHref(note)} state={{ fromBrain: true }}>
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 text-base font-semibold text-fg wrap-anywhere">{title ?? note.title}</span>
          <NoteMarks note={note} />
        </span>
        {children ?? (note.line && <span className="line-clamp-2 text-sm text-dim wrap-anywhere">{note.line}</span>)}
        <span className="text-xs text-faint">{facts.join(' · ')}</span>
      </Link>
    </li>
  )
}

export const NoteList = ({ label, children }: { label: string; children: ReactNode }) => <ul className="m-0 min-w-0 list-none p-0" aria-label={label}>{children}</ul>

function Side({ title, lines, mark, tone }: { title: string; lines: readonly Line[]; mark: string; tone: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="text-xs font-semibold text-dim">{title}</div>
      <pre className="m-0 max-h-96 min-w-0 overflow-auto rounded-md border border-border bg-muted/40 p-2 font-mono text-xs whitespace-pre-wrap wrap-anywhere" tabIndex={0} aria-label={title}>
        {lines.length === 0 && <span className="text-faint">(nothing)</span>}
        {lines.map((l, i) => (
          <span key={i} className={cn('flex gap-1.5 rounded-sm px-1', l.changed && tone)} data-changed={l.changed || undefined}>
            <span className="flex-none select-none" aria-hidden>{l.changed ? mark : ' '}</span>
            <span className="min-w-0 flex-1">{showHidden(l.text) || ' '}</span>
          </span>
        ))}
      </pre>
    </div>
  )
}

/** A text before and after, the changed lines marked with a sign as well as a colour. It is shown as text, never read as markup. */
export function BeforeAfter({ before, after }: { before: readonly Line[]; after: readonly Line[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 desk:grid-cols-2" data-testid="before-after">
      <Side title="Before" lines={before} mark="−" tone="bg-err/12" />
      <Side title="After" lines={after} mark="+" tone="bg-ok/12" />
    </div>
  )
}

/** What was just done, with a way back when there is one. */
export function Done({ message, busy, onUndo }: { message: string; busy?: boolean; onUndo?: () => void }) {
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" role="status" data-testid="brain-done">
      <span className="min-w-0 wrap-anywhere">{message}</span>
      {onUndo && <Button variant="outline" size="sm" disabled={busy} onClick={onUndo}>Undo</Button>}
    </div>
  )
}
