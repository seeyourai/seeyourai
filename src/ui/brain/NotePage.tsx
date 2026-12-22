// One note: its text, its story (who wrote it, how often it changed), the notes it links and that link it, its history, and what
// the owner may do to it. Every change here can be taken back.

import { useRef, useState, type ReactNode } from 'react'
import { ArrowLeftIcon, ChevronRightIcon } from 'lucide-react'
import { showHidden } from '../../brain/held-text.ts'
import type { Changed, HistoryChange, LinkedLine, NoteHistory, NoteView } from '../../brain-api/owner/types.ts'
import { api, ApiError } from '../api.ts'
import { copyText } from '../copy-text.ts'
import { navigate, usePoll } from '../hooks.ts'
import { useUnsavedWords } from '../leave-guard.ts'
import { ErrorBox } from '../components/basics.tsx'
import { Link } from '../components/bot-parts.tsx'
import { noteParts } from '../components/LearningReview.tsx'
import { Markdown } from '../components/Markdown.tsx'
import { Section, SectionStack } from '../components/Section.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { FilesLink } from './Explore.tsx'
import { BeforeAfter, Done, NoteMarks, Read, useAgentName } from './parts.tsx'
import { linksHref, noteHref, placeHref } from './place.ts'
import { changeWords, dateWords, kindWords, storyLine } from './words.ts'

/** The most changes one read brings. */
const HISTORY_PAGE = 30

export function NotePage({ agent, id, onChanged }: { agent: string; id: string; /** The map and the counts are no longer what was read. */ onChanged: () => void }) {
  const note = usePoll(() => api.brain.note(agent, id), 0, [agent, id])
  const history = usePoll(() => api.brain.history(agent, id, HISTORY_PAGE), 0, [agent, id])
  const [done, setDone] = useState<Changed | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<{ text: string; stale: boolean } | null>(null)
  // `version`: the text the change was begun from, so a change made meanwhile is never written over. `start`: words kept from before.
  const [editing, setEditing] = useState<{ version: string; start?: string } | null>(null)
  const typed = useRef('')
  const edit = (on: { version: string; start?: string } | null): void => { typed.current = on?.start ?? ''; setEditing(on) }
  const [kept, setKept] = useState('')
  const readAgain = (): void => {
    if (editing && typed.current) setKept(typed.current)
    setFailed(null); edit(null); note.reload(); history.reload()
  }
  const gone = done?.version === null && done.undo !== null
  const act = async (run: () => Promise<Changed>): Promise<boolean> => {
    setBusy(true); setFailed(null)
    try {
      const d = await run()
      setDone(d); onChanged()
      if (d.version !== null) { note.reload(); history.reload() }
      return true
    } catch (e) {
      setFailed({ text: e instanceof Error ? e.message : String(e), stale: e instanceof ApiError && e.status === 409 })
      return false
    } finally { setBusy(false) }
  }
  const back = (): void => { if ((globalThis.history.state as { fromBrain?: boolean } | null)?.fromBrain) globalThis.history.back(); else navigate(placeHref({ agent })) }
  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4" data-testid="brain-note">
      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="outline" className="h-11" onClick={back}><ArrowLeftIcon aria-hidden />Back</Button>
        <FilesLink agent={agent} />
      </div>
      {done && <Done message={done.message} busy={busy} onUndo={done.undo ? () => void act(() => api.brain.undo(agent, done.undo!)) : undefined} />}
      {failed && (
        <div className="flex flex-col items-start gap-2" role="alert">
          <ErrorBox error={failed.text} />
          {failed.stale && <Button variant="outline" onClick={readAgain}>Read it again</Button>}
        </div>
      )}
      {kept && (
        <KeptWords line="This note changed while you were writing, so your words were not saved. Here they are." text={kept} onClose={() => setKept('')}
          onGoOn={note.data?.can_edit ? () => { edit({ version: note.data!.version, start: kept }); setKept('') } : undefined} />
      )}
      {!gone && (
        <Read of={note} what="Opening the note">
          {n => (
            <OneNote note={n} history={history.data} busy={busy} editing={!!editing} start={editing?.start} onType={t => { typed.current = t }} onEditing={on => edit(on ? { version: n.version } : null)}
              onSave={text => void act(() => api.brain.edit(agent, id, text, editing?.version ?? n.version)).then(ok => { if (ok) edit(null) })}
              onOutdated={outdated => void act(() => api.brain.outdated(agent, id, outdated, n.version))}
              onForget={() => void act(() => api.brain.forget(agent, id, n.version))}
              story={<Section title="History" testid="note-history"><Read of={history} what="Reading its history">{h => <History history={h} />}</Read></Section>} />
          )}
        </Read>
      )}
    </div>
  )
}

export function OneNote({ note, history, busy, editing, start, onType, onEditing, onSave, onOutdated, onForget, story }: {
  note: NoteView; history: NoteHistory | null; busy?: boolean; editing?: boolean; start?: string; onType?: (text: string) => void; onEditing: (on: boolean) => void
  onSave: (text: string) => void; onOutdated: (outdated: boolean) => void; onForget: () => void; story?: ReactNode
}) {
  const nameOf = useAgentName()
  const [asking, setAsking] = useState(false)
  // Its own heading is the title above it already.
  const body = noteParts(note.text).body.replace(/^#\s+(.+)\n*/, (all, h: string) => (h.trim() === note.title ? '' : all))
  return (
    <SectionStack>
      <Card className="min-w-0 gap-3 p-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="m-0 text-2xl leading-tight font-semibold wrap-anywhere">{note.title}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm text-dim">
            <Badge variant="outline">{kindWords(note.type)}</Badge>
            <Link className="underline underline-offset-4 hover:text-fg" to={placeHref({ agent: note.agent })}>{nameOf(note.agent)}</Link>
            <NoteMarks note={note} />
          </div>
          <p className="m-0 text-sm text-dim" data-testid="note-story">{storyLine(note, history)}</p>
          {note.outdated && <p className="m-0 text-sm text-warn">Marked outdated{note.outdated_since && /^\d{4}-\d{2}-\d{2}/.test(note.outdated_since) ? ` on ${dateWords(note.outdated_since)}` : ''}: searches show it last.</p>}
          {note.replaced_by && <p className="m-0 text-sm text-warn">A newer note takes its place: <Link className="underline underline-offset-4" to={noteHref({ agent: note.agent, id: note.replaced_by })}>{note.replaced_by}</Link></p>}
          {note.hidden_characters > 0 && <p className="m-0 text-sm text-warn" role="alert">This text has {note.hidden_characters} characters you cannot see. They are spelled out below as ⟨U+…⟩.</p>}
        </div>
        {editing ? <Editor text={note.text} start={start} onType={onType} label={`Text of ${note.title}`} busy={busy} save="Save" onSave={onSave} onCancel={() => onEditing(false)} />
          : note.state === 'locked' ? <p className="m-0 text-sm text-dim" data-testid="note-locked">This note is encrypted, and this computer has not unlocked it.</p>
          : note.state === 'not_text' ? <p className="m-0 text-sm text-dim">This file is not plain text, so it is not shown.</p>
          : note.hidden_characters > 0 ? <pre className="m-0 font-mono text-sm whitespace-pre-wrap wrap-anywhere">{showHidden(body)}</pre>
          // Another site's picture waits for a tap: opening a note tells nobody.
          : body.trim() ? <Markdown text={body} remoteImages="tap" className="text-base leading-relaxed" />
          : <p className="m-0 text-sm text-dim">{note.line || 'There is nothing in this note.'}</p>}
        {note.cut && <p className="m-0 text-sm text-dim">This is a very long note: only its first part is shown, and it is changed by hand in Files.</p>}
        {!editing && (
          <div className="flex flex-wrap gap-2 border-t border-line-soft pt-3">
            {note.can_edit && <Button variant="outline" disabled={busy} onClick={() => onEditing(true)}>Edit</Button>}
            {note.can_edit && <Button variant="outline" disabled={busy} onClick={() => onOutdated(!note.outdated)}>{note.outdated ? 'Mark current again' : 'Mark outdated'}</Button>}
            <Button variant="destructive" disabled={busy} onClick={() => setAsking(true)}>Forget</Button>
          </div>
        )}
      </Card>
      <div className="grid min-w-0 grid-cols-1 gap-5 desk:grid-cols-2">
        <Links title="Links to" none="It links to no other note." agent={note.agent} links={note.links_out} />
        <Links title="Linked from" none="No note links to it." agent={note.agent} links={note.links_in} />
      </div>
      {note.links_out.length + note.links_in.length > 0 && <Button asChild variant="outline" className="self-start"><Link to={linksHref(note)}>See its connections</Link></Button>}
      {story}
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent data-testid="forget-ask">
          <DialogHeader>
            <DialogTitle>Forget this note?</DialogTitle>
            <DialogDescription>{nameOf(note.agent)} no longer sees “{note.title}”. It is kept aside, so you can bring it back.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(false)}>Cancel</Button>
            <Button variant="destructive" disabled={busy} onClick={() => { setAsking(false); onForget() }}>Forget it</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SectionStack>
  )
}

/** A text to change, whole: what is typed stays when saving is refused. `start`: words to go on from, in place of the text. */
export function Editor({ text, start, label, save, busy, onType, onSave, onCancel }: { text: string; start?: string; label: string; save: string; busy?: boolean; onType?: (text: string) => void; onSave: (text: string) => void; onCancel: () => void }) {
  const [typed, setTyped] = useState(start ?? text)
  // The text it was begun from: one that changes under an untouched box is nothing typed.
  const [from] = useState(text)
  useUnsavedWords(!!typed.trim() && typed !== from && typed !== text)
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="editor">
      <Textarea autoFocus aria-label={label} className="max-h-[60vh] min-h-48 font-mono text-sm" value={typed} onChange={e => { setTyped(e.target.value); onType?.(e.target.value) }} />
      <div className="flex gap-2">
        <Button disabled={busy || !typed.trim() || typed === text} onClick={() => onSave(typed)}>{busy ? 'Saving…' : save}</Button>
        <Button variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}

/** Words that could not be saved where they were typed: to copy, or to go on from. */
export function KeptWords({ line, text, onGoOn, onClose }: { line: string; text: string; onGoOn?: () => void; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  useUnsavedWords(true)
  return (
    <Card className="min-w-0 gap-3 p-4" data-testid="kept-words">
      <p className="m-0 text-sm text-warn" role="status">{line}</p>
      <Textarea readOnly autoFocus aria-label="What you typed" className="max-h-[50vh] font-mono text-sm" value={text} />
      <div className="flex flex-wrap gap-2">
        {onGoOn && <Button onClick={onGoOn}>Go on from it</Button>}
        <Button variant="outline" onClick={() => void copyText(text).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy it'}</Button>
        <Button variant="ghost" onClick={onClose}>Throw it away</Button>
      </div>
    </Card>
  )
}

/** The notes at the other end of links; one that is not there is said, not linked. */
export function Links({ title, none, agent, links }: { title: string; none: string; agent: string; links: readonly LinkedLine[] }) {
  return (
    <Section title={title} note={links.length || undefined}>
      {links.length === 0 ? <p className="m-0 text-sm text-dim">{none}</p> : (
        <ul className="m-0 flex list-none flex-col p-0" aria-label={title}>
          {links.map(l => (
            <li key={l.id} className="border-t border-line-soft py-1 first:border-t-0">
              {l.missing ? <span className="flex min-h-11 items-center text-sm text-faint wrap-anywhere">{l.id} (no such note yet)</span> : (
                <Link className="flex min-h-11 flex-col justify-center rounded-sm hover:bg-accent" to={noteHref({ agent, id: l.id })} state={{ fromBrain: true }}>
                  <span className="text-sm font-semibold text-fg wrap-anywhere">{l.title}</span>
                  {l.line && <span className="line-clamp-1 text-xs text-dim wrap-anywhere">{l.line}</span>}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

export function History({ history }: { history: NoteHistory }) {
  if (history.kept === 'none') return <p className="m-0 text-sm text-dim" data-testid="no-history">No history here: this agent's folder is not kept in git, so only the text of now is known.</p>
  if (history.changes.length === 0) return <p className="m-0 text-sm text-dim" data-testid="no-history">No history yet: this note has not been saved in git.</p>
  return (
    <div className="flex min-w-0 flex-col">
      {history.changes.map((c, i) => <Change key={c.id ?? `now-${i}`} change={c} />)}
      {history.next_cursor && <p className="m-0 pt-2 text-xs text-faint">Older changes are in the folder's git history.</p>}
    </div>
  )
}

function Change({ change: c }: { change: HistoryChange }) {
  const lines = (xs: readonly string[]) => xs.map(text => ({ text, changed: true }))
  return (
    <Collapsible className="group/change border-t border-line-soft first:border-t-0" data-testid="history-change">
      <CollapsibleTrigger className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-sm border-0 bg-transparent py-1.5 text-left text-fg outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <ChevronRightIcon aria-hidden className="size-4 flex-none text-dim group-data-open/change:rotate-90" />
        <span className="min-w-0 flex-1"><span className="block text-sm wrap-anywhere">{c.what}</span><span className="block text-xs text-faint">{changeWords(c)}</span></span>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2 pb-3">
        <BeforeAfter before={lines(c.before)} after={lines(c.after)} />
        {c.cut && <p className="m-0 text-xs text-faint">Some lines are left out.</p>}
      </CollapsibleContent>
    </Collapsible>
  )
}
