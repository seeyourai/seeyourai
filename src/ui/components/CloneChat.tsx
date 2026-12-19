// One clone's chat (/bot/<agent>/clone/<id>): the same chat view an agent has (ChatThread), on the clone's own thread. What you type goes to
// the clone (the instance say route); what it writes back shows in order. It always says it is a CLONE of its agent: the header, the badge and
// the name its messages carry. End clone is in the ⋯ menu (the owner's).

import { useMemo, useRef, useState } from 'react'
import { EllipsisIcon, PencilIcon } from 'lucide-react'
import { api } from '../api.ts'
import { navigate, usePoll } from '../hooks.ts'
import { useMayReadClones } from '../useClones.ts'
import { useChatThread } from '../useChatThread.ts'
import { useJumpTo } from '../useJumpTo.ts'
import { botTabHref, taskHref } from '../bot-tabs.ts'
import { CLONE_CONTINUE_NOTE, CLONE_ENDED_NOTE, CLONE_UNSEEN_NOTE, cloneUnseen, cloneComposer, cloneName, cloneSpeaker } from '../clones.ts'
import { cloneComputer, computerHref } from '../computer-page.ts'
import { computerLabel } from '../../lib/jobs/run-record.ts'
import { cloneTitle } from '../../lib/jobs/instance-title.ts'
import { staleCloneLine } from '../../lib/jobs/instance-version.ts'
import { instanceAge } from '../../lib/jobs/instance-age.ts'
import { cloneLiveLine } from '../clone-live.ts'
import { cloneHref, isCloneDiagnostic, waitingOnOriginal } from '../../lib/jobs/clone-chat.ts'
import type { ChatSender } from './ChatThread.tsx'
import { ChatThread } from './ChatThread.tsx'
import { CloneTerminal } from './CloneTerminal.tsx'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { WaitingOnOriginal } from './CloneSideRow.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Input } from './ui/input.tsx'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.tsx'

export function CloneChat({ bot, id }: { bot: string; id: string }) {
  // A device whose level does not read the clones list keeps the message box (a send to an ended clone says so).
  const may = useMayReadClones()
  const q = usePoll(() => api.instances(bot), 5000, [bot, id], may)
  const clone = q.data?.instances.find(i => i.id === id)
  const owner = q.data?.isOwner === true
  // Polls in a row that read the list but did not have this clone: the box goes only after it stays out (see cloneComposer).
  const seen = useRef<{ data: unknown; misses: number }>({ data: null, misses: 0 })
  if (q.data !== seen.current.data) seen.current = { data: q.data, misses: q.data && !clone ? seen.current.misses + 1 : 0 }
  const composerState = cloneComposer({ loaded: !!q.data, clone, misses: seen.current.misses })
  // An ended clone is not in the running list: its record (and whether it was continued) comes from the archive.
  const ended = usePoll(() => api.archivedClones(bot), 5000, [bot, id], composerState === 'ended' && may)
  const archived = composerState === 'ended' ? (clone ?? ended.data?.instances.find(i => i.id === id)) : undefined
  const t = useChatThread(bot, id, false)
  const { goTo, focus } = useJumpTo(t.loadUntil)
  const lines = useMemo(() => t.lines.filter(line => line.direction !== 'out' || !isCloneDiagnostic(line.text)), [t.lines])
  // A clone on another computer: that computer's connection, from the workers list (already polled elsewhere; the owner's view).
  const workers = usePoll(() => api.workers().catch(() => null), 15_000, [bot, id], !!clone?.on && owner)
  const computer = clone?.on ? workers.data?.workers.find(w => w.name === clone.on) : undefined
  const live = clone && owner ? cloneLiveLine({ clone, lines, now: q.data?.now ?? Date.now(), ...(computer ? { computer } : {}) }) : null
  const waiting = clone ? waitingOnOriginal(lines, bot) : null
  const [view, setView] = useState<'chat' | 'terminal'>(() => new URLSearchParams(window.location.search).get('view') === 'terminal' ? 'terminal' : 'chat')
  const [ending, setEnding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sender: ChatSender = {
    text: async (text, replyTo) => { await api.sayToInstance(bot, id, text, replyTo); t.refresh(); return { id: '' } },
    files: async (files, caption, replyTo) => { const r = await api.sendFilesToInstance(bot, id, files, caption, replyTo); t.refresh(); return { id: r.id } },
  }
  const wake = async () => {
    setBusy(true); setError(null)
    try { await api.wakeInstance(id); q.reload() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const end = async () => {
    setBusy(true); setError(null)
    try { await api.endInstance(id); setEnding(false); navigate(botTabHref(bot, 'chat')) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const stale = clone && clone.state === 'running' ? staleCloneLine(clone.startedOn, q.data?.version) : null
  const restart = async () => {
    setBusy(true); setError(null)
    try { const r = await api.restartInstance(id); navigate(`/bot/${encodeURIComponent(bot)}/clone/${encodeURIComponent(r.instance)}`) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  // One tap at a time: the button is off while the request is out, and the server starts only one new clone per ended clone.
  const [continuing, setContinuing] = useState(false)
  const cont = async () => {
    if (continuing) return
    setContinuing(true); setError(null)
    try { const r = await api.continueInstance(id); navigate(`/bot/${encodeURIComponent(bot)}/clone/${encodeURIComponent(r.instance)}`) } catch (e) { setError(e instanceof Error ? e.message : String(e)); setContinuing(false) }
  }
  const title = cloneName({ agent: bot, id })
  // Rename: click the title (or Rename in a menu, which opens this page with ?rename=1). Enter saves, Esc cancels.
  const [renaming, setRenaming] = useState(() => new URLSearchParams(window.location.search).get('rename') === '1')
  const [draft, setDraft] = useState('')
  const startRename = () => { if (clone) { setDraft(cloneTitle(clone)); setRenaming(true) } }
  const rename = async () => {
    const next = draft.trim()
    if (!clone || !next || next === cloneTitle(clone)) { setRenaming(false); return }
    setBusy(true); setError(null)
    try { await api.renameInstance(id, next); setRenaming(false); q.reload() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const editing = renaming && !!clone && owner && clone.state === 'running'
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="clone-chat">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="m-0 flex flex-wrap items-center gap-2 text-lg leading-tight [overflow-wrap:anywhere]">
            {title}<Badge variant="outline" data-testid="clone-badge">clone</Badge>
          </h1>
          <p className="m-0 mt-0.5 text-xs text-muted-foreground" data-testid="clone-sub">
            A clone of <Link to={botTabHref(bot, 'chat')}>{bot}</Link>, which is in charge.
            {clone && <> {instanceAge(clone, q.data!.now)} old · on <Link to={computerHref(cloneComputer(clone))} data-testid="clone-computer">{computerLabel(cloneComputer(clone))}</Link>{clone.card && <> · <Link to={taskHref(bot, clone.card)}>card {clone.card}</Link></>}</>}
          </p>
          {stale && owner && (
            <p className="m-0 mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="clone-stale">
              {stale}
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void restart()} data-testid="clone-restart">{busy ? '…' : 'Restart'}</Button>
            </p>
          )}
          {clone && owner && !clone.on && cloneUnseen(clone, q.data?.now ?? Date.now()) && (
            <p className="m-0 mt-0.5 flex flex-wrap items-center gap-2 text-xs text-warn" data-testid="clone-unseen">
              {CLONE_UNSEEN_NOTE}
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void wake()} data-testid="clone-wake">{busy ? '…' : 'Wake'}</Button>
            </p>
          )}
          {clone?.planLimit && owner && !clone.on && (
            <p className="m-0 mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="clone-limit">
              A restart uses the login this computer has now and continues from its session.
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void restart()} data-testid="clone-limit-restart">{busy ? '…' : 'Restart'}</Button>
            </p>
          )}
          {clone?.continuedFrom && <p className="m-0 mt-0.5 text-xs text-muted-foreground" data-testid="clone-continues">Continues <Link to={cloneHref(bot, clone.continuedFrom)}>{cloneName({ agent: bot, id: clone.continuedFrom })}</Link>: a new clone that has read its chat, not its session.</p>}
          {error && !ending && <ErrorBox error={error} />}
          {clone && editing && (
            <Input
              autoFocus maxLength={80} value={draft} disabled={busy} aria-label="Clone title"
              className="mt-0.5 h-8 text-sm font-medium" data-testid="clone-title-input"
              onFocus={e => { if (!draft) { setDraft(cloneTitle(clone)); e.currentTarget.select() } }}
              onChange={e => setDraft(e.target.value.replace(/[\r\n]+/g, ' '))}
              onBlur={() => setRenaming(false)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void rename() } else if (e.key === 'Escape') { e.preventDefault(); setRenaming(false) } }}
            />
          )}
          {clone && !editing && (owner && clone.state === 'running'
            ? <button type="button" className="group m-0 mt-0.5 flex max-w-full cursor-text items-center gap-1.5 border-0 bg-transparent p-0 text-left text-sm font-medium" data-testid="clone-title" title="Click to rename" onClick={startRename}><span className="truncate">{cloneTitle(clone)}</span><PencilIcon aria-hidden className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" /></button>
            : <p className="m-0 mt-0.5 truncate text-sm font-medium" data-testid="clone-title" title={cloneTitle(clone)}>{cloneTitle(clone)}</p>)}
          {clone && clone.task.trim() && cloneTitle(clone) !== clone.task.trim() && (
            <details className="mt-1 text-xs text-muted-foreground" data-testid="clone-brief">
              <summary className="cursor-pointer select-none">Brief</summary>
              <p className="m-0 mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]" data-testid="clone-task">{clone.task}</p>
            </details>
          )}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="icon-lg" className="shrink-0 rounded-full text-muted-foreground max-lg:size-10" aria-label="Clone menu" data-testid="clone-menu-button"><EllipsisIcon aria-hidden /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48" data-testid="clone-menu">
            <DropdownMenuItem asChild className="min-h-10 text-sm"><Link to={botTabHref(bot, 'chat')}>Back to {bot}</Link></DropdownMenuItem>
            {owner && clone?.state === 'running' && <DropdownMenuItem className="min-h-10 text-sm" onSelect={startRename} data-testid="clone-rename">Rename</DropdownMenuItem>}
            {owner && clone && <DropdownMenuItem className="min-h-10 text-sm" onSelect={() => setEnding(true)} data-testid="clone-end">End clone</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {owner && clone && (
        <div role="tablist" aria-label="Clone view" className="flex gap-1" data-testid="clone-tabs">
          {(['chat', 'terminal'] as const).map(v => (
            <Button key={v} type="button" role="tab" aria-selected={view === v} size="sm" variant={view === v ? 'secondary' : 'ghost'} className="min-h-9 capitalize" onClick={() => setView(v)} data-testid={`clone-tab-${v}`}>{v}</Button>
          ))}
        </div>
      )}
      {composerState === 'ended' && <p className="m-0 text-sm text-muted-foreground" role="status" data-testid="clone-gone">{CLONE_ENDED_NOTE}</p>}
      {composerState === 'ended' && archived?.continuedAs && (
        <p className="m-0 text-sm text-muted-foreground" data-testid="clone-continued">Continued as <Link to={cloneHref(bot, archived.continuedAs)}>{cloneName({ agent: bot, id: archived.continuedAs })}</Link>, a new clone that read this chat.</p>
      )}
      {composerState === 'ended' && owner && archived && !archived.continuedAs && (
        <div className="flex flex-wrap items-center gap-2" data-testid="clone-continue-row">
          <Button type="button" size="sm" disabled={continuing} onClick={() => void cont()} data-testid="clone-continue">{continuing ? '…' : 'Continue'}</Button>
          <span className="text-xs text-muted-foreground" data-testid="clone-continue-note">{CLONE_CONTINUE_NOTE}</span>
        </div>
      )}
      {t.error && <ErrorBox error={t.error} />}
      {owner && clone && view === 'terminal' && <CloneTerminal id={id} {...(clone.on ? { computer: computerLabel(clone.on) } : {})} />}
      <div className={view === 'terminal' && owner && clone ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
      <ChatThread
        bot={bot}
        thread={id}
        lines={lines}
        live={t.live}
        composer
        attach={composerState !== 'ended'}
        sender={sender}
        // Reply (a quote) in a message's menu, as on the Chat tab: the send above carries its replyTo.
        replies
        // Emoji reactions on the clone's messages (double-tap, the picker): the route types them to the clone.
        reactions={composerState !== 'ended'}
        onJumpTo={goTo}
        focus={focus}
        history={{ more: t.more, loading: t.loadingEarlier, failed: t.earlierFailed, load: t.loadEarlier, seenAt: t.seenAt }}
        readOnly={composerState === 'ended'}
        composerNote={waiting ? <WaitingOnOriginal text={waiting} /> : live && composerState !== 'ended' ? <p className="m-0 px-1 text-xs text-muted-foreground" data-testid="clone-live">{live}</p> : undefined}
        youLabel="you"
        botLabel={cloneSpeaker({ agent: bot, id })}
        {...(composerState === 'show' && owner && !clone?.on ? { interrupt: { run: () => api.interruptInstance(id), working: clone?.working === true } } : {})}
        clone={{ original: bot, originalLabel: bot }}
        // One block per turn, from the clone's own liveness (an older server sends none: the chat as before).
        {...(composerState === 'ended' ? { turns: { working: false } } : clone && owner && clone.working !== undefined ? { turns: { working: clone.working } } : { turns: {} })}
        emptyText={composerState === 'show' ? 'Nothing from this clone yet. Say hello.' : 'No saved messages from this clone.'}
      />
      </div>
      <Dialog open={ending} onOpenChange={o => { if (!busy) setEnding(o) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>End {title}?</DialogTitle>
            <DialogDescription>It stops working on its task. {bot} is not affected.</DialogDescription>
          </DialogHeader>
          {error && <ErrorBox error={error} />}
          <DialogFooter>
            <Button disabled={busy} onClick={() => void end()} data-testid="clone-end-yes">{busy ? '…' : 'End clone'}</Button>
            <Button variant="outline" disabled={busy} onClick={() => setEnding(false)}>Cancel</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
