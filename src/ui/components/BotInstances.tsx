// Clones (the owner's word for the live instances of an agent, commands/instances.ts): the Start a clone form (opened from the
// agent's ⋯ menus) and, on the agent's chat, one quiet line, 'N clones running', that goes to them. The clones themselves are rows
// in the left list (BotSidebar) and each opens as its own chat (CloneChat.tsx).

import { useState } from 'react'
import { api } from '../api.ts'
import { navigate, usePoll } from '../hooks.ts'
import { Button } from './ui/button.tsx'
import { Textarea } from './ui/textarea.tsx'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.tsx'
import { COPY_TIER_CHOICES, EMPTY_COPY_FORM, copyFormProblem, copyPlaces, copyRequest, type CopyForm } from '../start-copy.ts'
import { AGENT_SDK_HINT, claudeHarnessOptions } from '../harness-choices.ts'
import { cloneFormText, cloneFormTitle, cloneHref, clonesRunning } from '../clones.ts'
import { ErrorBox } from './basics.tsx'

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

/** A quiet line on the agent's chat: '2 clones running' (it opens the first). Nothing when none. */
export function BotInstances({ bot }: { bot: string }) {
  const q = usePoll(() => api.instances(bot), 5000, [bot])
  const list = q.data?.instances ?? []
  if (!list.length) return null
  return (
    <p className="m-0 mb-2 text-xs text-muted-foreground" data-testid="bot-instances">
      <a href={cloneHref(bot, list[0]!.id)} onClick={e => { e.preventDefault(); navigate(cloneHref(bot, list[0]!.id)) }} className="underline-offset-2 hover:underline" data-testid="instances-toggle">{clonesRunning(list.length)}</a>
    </p>
  )
}
