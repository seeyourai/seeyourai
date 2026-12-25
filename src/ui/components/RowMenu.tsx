// The right-click menu (a long press on a touch screen, the Menu key or Shift+F10 on a keyboard) on a clone row or a job
// row under an agent in the sidebar. Built like BotRowMenu on shadcn's ContextMenu; the items are row-menu.ts's.
// End clone and Cancel job ask first, with the words the clone page and the job's page use, and call the same routes.

import { useState, type ReactNode } from 'react'
import { api, type InstanceBrief } from '../api.ts'
import { taskHref } from '../../lib/core/bot-tabs.ts'
import { cloneHref, cloneName } from '../clones.ts'
import { cloneComputer, computerHref } from '../computer-page.ts'
import { copyText } from '../copy-text.ts'
import { navigate } from '../hooks.ts'
import { cancelJobQuestion, cloneMenuItems, jobLogsCommand, jobMenuItems } from '../row-menu.ts'
import type { AgentJob } from '../agent-jobs.ts'
import { computerLabel } from '../../lib/core/local-worker.ts'
import { Button } from './ui/button.tsx'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from './ui/context-menu.tsx'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog.tsx'

export type Ask = { kind: 'end' | 'cancel' } | { kind: 'error'; text: string } | null

/** The confirm and the error dialog both rows share (and a job's page). */
export function AskDialog({ ask, busy, title, text, yes, yesLabel, noLabel = 'Cancel', close, testid }: {
  ask: Ask; busy: boolean; title: string; text: string; yes: () => void; yesLabel: string; noLabel?: string; close: () => void; testid: string
}) {
  return (
    <Dialog open={!!ask} onOpenChange={o => { if (!o && !busy) close() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{ask?.kind === 'error' ? 'That did not work' : title}</DialogTitle>
          <DialogDescription role={ask?.kind === 'error' ? 'alert' : undefined}>{ask?.kind === 'error' ? ask.text : text}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          {ask?.kind !== 'error' && <Button disabled={busy} onClick={yes} data-testid={testid}>{busy ? '…' : yesLabel}</Button>}
          <Button variant="outline" disabled={busy} onClick={close}>{ask?.kind === 'error' ? 'Close' : noLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Sections<T extends string>({ sections, item, label }: { sections: T[][]; item: (id: T) => ReactNode; label: string }) {
  return (
    <ContextMenuContent data-testid="row-menu" aria-label={label}>
      {sections.map((s, i) => <div key={i}>{i > 0 && <ContextMenuSeparator />}{s.map(item)}</div>)}
    </ContextMenuContent>
  )
}

/** A clone row's menu around `children` (the row's list item). */
export function CloneRowMenu({ c, isOwner, onPick, children }: { c: InstanceBrief; isOwner: boolean; onPick: () => void; children: ReactNode }) {
  const [ask, setAsk] = useState<Ask>(null)
  const [busy, setBusy] = useState(false)
  const name = cloneName(c)
  const href = cloneHref(c.agent, c.id)
  const fail = (e: unknown) => setAsk({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
  const end = async () => {
    setBusy(true)
    try { await api.endInstance(c.id); setAsk(null) } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const item = (id: ReturnType<typeof cloneMenuItems>[number][number]): ReactNode => {
    switch (id) {
      case 'open': return <ContextMenuItem key={id} onSelect={() => { onPick(); navigate(href) }}>Open</ContextMenuItem>
      case 'open-new-tab': return <ContextMenuItem key={id} onSelect={() => { window.open(href, '_blank', 'noopener') }}>Open in new tab</ContextMenuItem>
      case 'copy-id': return <ContextMenuItem key={id} onSelect={() => void copyText(c.id).catch(fail)}>Copy clone id</ContextMenuItem>
      case 'card': return <ContextMenuItem key={id} onSelect={() => { onPick(); navigate(taskHref(c.agent, c.card!)) }}>Open its card</ContextMenuItem>
      case 'terminal': return <ContextMenuItem key={id} onSelect={() => { onPick(); navigate(`${href}?view=terminal`) }}>Terminal</ContextMenuItem>
      case 'computer': return <ContextMenuItem key={id} onSelect={() => { onPick(); navigate(computerHref(cloneComputer(c))) }}>Computer: {computerLabel(cloneComputer(c))}</ContextMenuItem>
      case 'rename': return <ContextMenuItem key={id} onSelect={() => { onPick(); navigate(`${href}?rename=1`) }} data-testid="menu-rename-clone">Rename…</ContextMenuItem>
      case 'end': return <ContextMenuItem key={id} variant="destructive" onSelect={() => setAsk({ kind: 'end' })} data-testid="menu-end-clone">End clone…</ContextMenuItem>
    }
  }
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <Sections sections={cloneMenuItems({ isOwner, hasCard: !!c.card })} item={item} label={`${name} menu`} />
      </ContextMenu>
      <AskDialog ask={ask} busy={busy} title={`End ${name}?`} text={`It stops working on its task. ${c.agent} is not affected.`} yes={() => void end()} yesLabel="End clone" close={() => setAsk(null)} testid="menu-end-clone-yes" />
    </>
  )
}

/** A job row's menu around `children` (the row's list item). `open` goes to the job's page. */
export function JobRowMenu({ j, agent, isOwner, open, onPick, children }: { j: AgentJob; agent: string; isOwner: boolean; open: () => void; onPick: () => void; children: ReactNode }) {
  const [ask, setAsk] = useState<Ask>(null)
  const [busy, setBusy] = useState(false)
  const fail = (e: unknown) => setAsk({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
  const cancel = async () => {
    setBusy(true)
    try { await api.cancelJob(j.id); setAsk(null) } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const item = (id: ReturnType<typeof jobMenuItems>[number][number]): ReactNode => {
    switch (id) {
      case 'open': return <ContextMenuItem key={id} onSelect={open}>Open</ContextMenuItem>
      case 'copy-id': return <ContextMenuItem key={id} onSelect={() => void copyText(j.id).catch(fail)}>Copy job id</ContextMenuItem>
      case 'copy-logs': return <ContextMenuItem key={id} onSelect={() => void copyText(jobLogsCommand(j.id)).catch(fail)}>Copy “{jobLogsCommand(j.id)}”</ContextMenuItem>
      case 'card': return <ContextMenuItem key={id} onSelect={() => { onPick(); navigate(taskHref(agent, j.cardId!)) }}>Open its card</ContextMenuItem>
      case 'computer': return <ContextMenuItem key={id} onSelect={() => { onPick(); navigate(computerHref(j.worker)) }}>Computer: {j.where}</ContextMenuItem>
      case 'run-next': return <ContextMenuItem key={id} onSelect={() => void api.runNextJob(j.id).catch(fail)} data-testid="menu-run-next">Run next</ContextMenuItem>
      case 'cancel': return <ContextMenuItem key={id} variant="destructive" onSelect={() => setAsk({ kind: 'cancel' })} data-testid="menu-cancel-job">Cancel job…</ContextMenuItem>
    }
  }
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <Sections sections={jobMenuItems({ isOwner, hasCard: !!j.cardId, canRunNext: j.canRunNext })} item={item} label={`${j.label} menu`} />
      </ContextMenu>
      <AskDialog ask={ask} busy={busy} title={`Cancel ${j.label}?`} text={cancelJobQuestion(j.worker)} yes={() => void cancel()} yesLabel="Cancel job" noLabel="Keep it" close={() => setAsk(null)} testid="menu-cancel-job-yes" />
    </>
  )
}
