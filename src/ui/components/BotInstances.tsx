// The live instances of an agent (commands/instances.ts): copies of it started for one task each, with their age,
// their card, a box to type to one, and End (the owner's). Nothing is drawn when there are none.

import { useState } from 'react'
import { api, type InstanceBrief } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { instanceAge } from '../../lib/jobs/instance-age.ts'
import { taskHref } from '../bot-tabs.ts'
import { Button } from './ui/button.tsx'
import { Card } from './ui/card.tsx'
import { Input } from './ui/input.tsx'
import { Textarea } from './ui/textarea.tsx'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.tsx'
import { COPY_TIER_CHOICES, EMPTY_COPY_FORM, copyFormProblem, copyPlaces, copyRequest, type CopyForm } from '../start-copy.ts'
import { AGENT_SDK_HINT, claudeHarnessOptions } from '../harness-choices.ts'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'

function Row({ bot, i, now, isOwner, onChanged }: { bot: string; i: InstanceBrief; now: number; isOwner: boolean; onChanged: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null)
    try { await fn(); onChanged() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <li className="flex flex-col gap-2 border-t border-border/60 py-3 first:border-t-0 first:pt-0 last:pb-0" data-testid="instance-row">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="font-mono text-xs font-medium" data-testid="instance-id">{i.id}</span>
            <span className="text-xs text-muted-foreground">{instanceAge(i, now)} old</span>
            <span className="text-xs text-muted-foreground" data-testid="instance-where">on {i.on ?? 'this computer'}</span>
            {i.card && <Link to={taskHref(bot, i.card)} className="text-xs">card {i.card}</Link>}
          </div>
          <p className="m-0 mt-0.5 text-sm [overflow-wrap:anywhere]" data-testid="instance-task">{i.task}</p>
          <p className="m-0 mt-0.5 font-mono text-xs text-faint [overflow-wrap:anywhere]">{i.address}</p>
        </div>
        {isOwner && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => api.endInstance(i.id))} aria-label={`End instance ${i.id}`}>End</Button>}
      </div>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); const t = text.trim(); if (t) void run(async () => { await api.sayToInstance(bot, i.thread, t); setText('') }) }}>
        <Input value={text} onChange={e => setText(e.target.value)} placeholder="Type to this instance" aria-label={`Message to instance ${i.id}`} className="h-8 min-w-0 flex-1 text-sm" />
        <Button size="sm" type="submit" disabled={busy || !text.trim()}>Send</Button>
      </form>
      {error && <ErrorBox error={error} />}
    </li>
  )
}

// Radix Select cannot hold an empty value, so the "this computer" / "agent's own" choices go by a word.
const NONE = '_none'

function StartCopy({ bot, onStarted }: { bot: string; onStarted: (id: string) => void }) {
  const [open, setOpen] = useState(false)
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
      setOpen(false); setForm(EMPTY_COPY_FORM); onStarted(r.instance.id)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="start-copy">Start a copy</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent data-testid="start-copy-form">
          <DialogHeader>
            <DialogTitle>Start a copy of {bot}</DialogTitle>
            <DialogDescription>A copy works on one task. When it starts, talk to it in the Instances panel.</DialogDescription>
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
    </>
  )
}

export function BotInstances({ bot }: { bot: string }) {
  const q = usePoll(() => api.instances(bot), 5000, [bot])
  const [open, setOpen] = useState(false)
  const list = q.data?.instances ?? []
  const owner = q.data?.isOwner === true
  // The owner can always start one; everyone else sees nothing until there is something running.
  if (!list.length && !owner) return null
  if (!list.length) return <div className="mb-3 flex justify-end"><StartCopy bot={bot} onStarted={() => { q.reload(); setOpen(true) }} /></div>
  // One line while closed, so the chat is not pushed down on a phone; the rows open on a tap.
  return (
    <Card size="sm" className="mb-3 gap-2 px-4 py-2" data-testid="bot-instances">
      <Button type="button" variant="ghost" className="h-auto w-full justify-between gap-2 p-0 text-left text-sm font-normal text-foreground hover:bg-transparent" aria-expanded={open} onClick={() => setOpen(v => !v)} data-testid="instances-toggle">
        <span className="min-w-0 truncate"><span className="font-medium">{list.length} {list.length === 1 ? 'instance' : 'instances'} running</span> <span className="text-xs text-muted-foreground">{list.map(i => i.id).join(', ')}</span></span>
        <span className="shrink-0 text-xs text-muted-foreground">{open ? 'Hide' : 'Show'}</span>
      </Button>
      {owner && <StartCopy bot={bot} onStarted={() => { q.reload(); setOpen(true) }} />}
      {open && (
        <ul className="m-0 flex list-none flex-col p-0">
          {list.map(i => <Row key={i.id} bot={bot} i={i} now={q.data!.now} isOwner={q.data!.isOwner} onChanged={q.reload} />)}
        </ul>
      )}
    </Card>
  )
}
