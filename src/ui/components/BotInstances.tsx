// Start a clone from the agent's menu and revisit archived clones from the agent's chat.

import { useState } from 'react'
import { api, type InstanceBrief } from '../api.ts'
import { navigate, usePoll } from '../hooks.ts'
import { useMayReadClones } from '../useClones.ts'
import { Button } from './ui/button.tsx'
import { Textarea } from './ui/textarea.tsx'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog.tsx'
import { Item, ItemContent, ItemDescription, ItemGroup } from './ui/item.tsx'
import { Link } from './bot-parts.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.tsx'
import { COPY_TIER_CHOICES, EMPTY_COPY_FORM, copyFormProblem, copyPlaces, copyRequest, type CopyForm } from '../start-copy.ts'
import { AGENT_SDK_HINT, claudeHarnessOptions } from '../harness-choices.ts'
import { cloneFormText, cloneFormTitle, cloneHref, cloneLine, cloneName, cloneStatus, clonesRunning } from '../clones.ts'
import { cloneComputer, computerHref } from '../computer-page.ts'
import { computerLabel } from '../../lib/core/local-worker.ts'
import { ErrorBox } from './basics.tsx'
import { ChevronDownIcon } from 'lucide-react'
import { BarButton } from './BarButton.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu.tsx'

// Radix Select cannot hold an empty value, so the "this computer" / "agent's own" choices go by a word.
const NONE = '_none'

/** The Start a clone form, as a dialog the ⋯ menus open. Once started, the clone's own chat opens. */
export function StartCloneDialog({ bot, open, onOpenChange, onStarted }: { bot: string; open: boolean; onOpenChange: (o: boolean) => void; onStarted?: (id: string) => void }) {
  const [form, setForm] = useState<CopyForm>(EMPTY_COPY_FORM)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const workers = usePoll(() => api.workers(), 15000, [open], open)
  const places = copyPlaces(workers.data?.workers ?? [])
  const problem = copyFormProblem(form)
  const start = async () => {
    setBusy(true); setError(null)
    try {
      const r = await api.startInstance(copyRequest(bot, form))
      onOpenChange(false); setForm(EMPTY_COPY_FORM); onStarted?.(r.instance.id)
      navigate(cloneHref(bot, r.instance.id))
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={o => { if (!busy) onOpenChange(o) }}>
      <DialogContent data-testid="start-copy-form">
        <DialogHeader>
          <DialogTitle>{cloneFormTitle(bot)}</DialogTitle>
          <DialogDescription>{cloneFormText(bot)}</DialogDescription>
        </DialogHeader>
        <Textarea value={form.task} onChange={e => setForm({ ...form, task: e.target.value })} placeholder="What should it do?" aria-label="Task" rows={3} />
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">Harness
          <Select value={form.harness || 'claude-code'} onValueChange={v => setForm({ ...form, harness: v as CopyForm['harness'] })}>
            <SelectTrigger aria-label="Harness" data-testid="start-copy-harness"><SelectValue /></SelectTrigger>
            <SelectContent>{claudeHarnessOptions().map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
          </Select>
        </label>
        {form.harness === 'agent-sdk' && <p className="m-0 text-xs text-muted-foreground" data-testid="start-copy-sdk-hint">{AGENT_SDK_HINT}</p>}
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">Where
          <Select value={form.where || NONE} onValueChange={v => setForm({ ...form, where: v === NONE ? '' : v })}>
            <SelectTrigger aria-label="Where" data-testid="start-copy-where"><SelectValue /></SelectTrigger>
            <SelectContent>{places.map(p => <SelectItem key={p.value || NONE} value={p.value || NONE}>{p.label}</SelectItem>)}</SelectContent>
          </Select>
        </label>
        {!form.where && form.harness !== 'agent-sdk' && (
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">Model tier
            <Select value={form.tier || NONE} onValueChange={v => setForm({ ...form, tier: v === NONE ? '' : v })}>
              <SelectTrigger aria-label="Model tier" data-testid="start-copy-tier"><SelectValue /></SelectTrigger>
              <SelectContent>{COPY_TIER_CHOICES.map(c => <SelectItem key={c.value || NONE} value={c.value || NONE}>{c.label}</SelectItem>)}</SelectContent>
            </Select>
          </label>
        )}
        {error && <ErrorBox error={error} />}
        <DialogFooter>
          <Button disabled={busy || problem !== null} onClick={() => void start()} data-testid="start-copy-go">{busy ? 'Starting…' : 'Start'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ArchivedCloneList({ clones }: { clones: InstanceBrief[] }) {
  if (!clones.length) return <p className="m-0 text-sm text-muted-foreground">No archived clones yet.</p>
  return (
    <ItemGroup aria-label="Archived clones">
      {clones.map(clone => {
        const ended = clone.ended === undefined ? null : new Date(clone.ended)
        return (
          <div key={clone.id} role="listitem">
            <Item asChild variant="outline" size="sm" className="min-h-11">
              <Link to={cloneHref(clone.agent, clone.id)}>
                <ItemContent className="min-w-0">
                  <span className="line-clamp-2 text-sm font-medium wrap-anywhere">{cloneLine(clone) || cloneName(clone)}</span>
                  <ItemDescription className="line-clamp-none text-xs wrap-anywhere">
                    {ended && <><time dateTime={ended.toISOString()}>{ended.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time> · </>}
                    {clone.endReason || 'Ended'}
                  </ItemDescription>
                </ItemContent>
              </Link>
            </Item>
          </div>
        )
      })}
    </ItemGroup>
  )
}

export function CloneLinks({ bot, running, archivedCount }: { bot: string; running: InstanceBrief[]; archivedCount: number }) {
  if (!running.length && !archivedCount) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 text-xs text-muted-foreground" data-testid="bot-instances">
      {running[0] && <Link to={cloneHref(bot, running[0].id)} className="inline-flex min-h-11 items-center underline-offset-2 hover:underline" data-testid="instances-toggle">{clonesRunning(running.length, running.filter(c => c.waiting).length)}</Link>}
      {running.some(c => c.planLimit) && <span className="inline-flex min-h-11 items-center text-warn" data-testid="instances-limit">{running.filter(c => c.planLimit).length} blocked by a plan limit</span>}
      {[...new Set(running.map(cloneComputer))].map(name => (
        <Link key={name} to={computerHref(name)} className="inline-flex min-h-11 items-center underline-offset-2 hover:underline" data-testid="instances-computer">on {computerLabel(name)}</Link>
      ))}
      <DialogTrigger asChild>
        <Button variant="link" className="min-h-11 px-0 text-xs font-normal text-muted-foreground">Archived clones</Button>
      </DialogTrigger>
    </div>
  )
}

/** What CloneLinks offers, as one button for the bar above the chat: each clone, what it is doing and where it runs, then the computers and the archived ones. */
export function CloneMenu({ bot, running, archivedCount, now, onArchived }: { bot: string; running: InstanceBrief[]; archivedCount: number; now: number; onArchived: () => void }) {
  if (!running.length && !archivedCount) return null
  const blocked = running.filter(c => c.planLimit).length
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <BarButton data-testid="bot-instances">
          {running.length ? `${running.length} ${running.length === 1 ? 'clone' : 'clones'}` : 'Clones'}
          {blocked > 0 && <span className="text-warn" data-testid="instances-limit">{blocked} blocked by a plan limit</span>}
          <ChevronDownIcon aria-hidden="true" />
        </BarButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-90 max-w-[calc(100vw-2rem)]" data-testid="clone-list">
        {running.map(c => (
          <DropdownMenuItem key={c.id} asChild className="px-2.5 py-1.5">
            <Link to={cloneHref(bot, c.id)} className="flex-col items-start! gap-0! text-inherit no-underline" data-testid="clone-list-item">
              <span className="max-w-full truncate text-sm">{cloneLine(c) || cloneName(c)}</span>
              <span className="max-w-full truncate text-xs text-faint">{[c.planLimit ? 'blocked by a plan limit' : cloneStatus(c, now).label, `on ${computerLabel(cloneComputer(c))}`].filter(Boolean).join(' · ')}</span>
            </Link>
          </DropdownMenuItem>
        ))}
        {running.length > 0 && <DropdownMenuSeparator />}
        {[...new Set(running.map(cloneComputer))].map(name => (
          <DropdownMenuItem key={name} asChild className="min-h-8 px-2.5">
            <Link to={computerHref(name)} className="text-inherit no-underline" data-testid="instances-computer">Go to {computerLabel(name)}</Link>
          </DropdownMenuItem>
        ))}
        {/* A tick later: the menu gives the focus back as it closes, and the dialog takes it. */}
        <DropdownMenuItem className="min-h-8 px-2.5" onSelect={() => setTimeout(onArchived, 0)}>Archived clones</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** `bar`: the clones as the bar's button (CloneMenu) instead of a line. */
export function BotInstances({ bot, showLine, bar = false, open, onOpenChange }: { bot: string; showLine: boolean; bar?: boolean; open: boolean; onOpenChange: (open: boolean) => void }) {
  // A device whose level does not read the clones list is not asked for it (access/scope-policy).
  const may = useMayReadClones()
  const q = usePoll(() => api.instances(bot), 5000, [bot], showLine && may)
  const running = q.data?.instances.filter(i => i.agent === bot && i.state === 'running') ?? []
  const recent = usePoll(() => api.archivedClones(bot), 5000, [bot], (showLine || open) && may)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {showLine && (bar
        ? <CloneMenu bot={bot} running={running} archivedCount={recent.data?.instances.length ?? 0} now={q.data?.now ?? Date.now()} onArchived={() => onOpenChange(true)} />
        : <CloneLinks bot={bot} running={running} archivedCount={recent.data?.instances.length ?? 0} />)}
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)]">
        <DialogHeader className="pr-8">
          <DialogTitle>Archived clones</DialogTitle>
          <DialogDescription className="sr-only">Saved clone chats for {bot}</DialogDescription>
        </DialogHeader>
        <div className="overflow-y-auto overscroll-contain">
          {recent.error && <ErrorBox error={recent.error} />}
          {recent.data ? <ArchivedCloneList clones={recent.data.instances} /> : recent.loading && <p role="status" className="m-0 text-sm text-muted-foreground">Loading…</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
