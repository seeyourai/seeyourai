// Work the queue, on a board: the choices (when, how many at once, how much), one button, and what the queue is doing.
// Folded under "Automation" below the cards (the cards come first); open by itself while the queue is being worked.
// Starting is the owner's hand (the daemon says so, shown as it is); stopping lets the running jobs finish. The owner hears
// once, at the end, or once a day from a run that stays on (workers/work-queue.ts). The same thing as `seeyourai queue work`.

import { useState } from 'react'
import { ChevronRightIcon } from 'lucide-react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { changeForm, DEFAULT_FORM, hearWords, queueRequest, readyWords, SLOT_CHOICES, stateWord, WINDOW_CHOICES, type QueueForm } from '../work-queue.ts'
import { AGENT_SDK_HINT, claudeHarnessOptions } from '../harness-choices.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card as UiCard } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ErrorBox } from './basics.tsx'

export function WorkQueueBox({ bot }: { bot: string }) {
  const poll = usePoll(() => api.queueStatus(bot), 10_000, [bot])
  const [form, setForm] = useState<QueueForm>(DEFAULT_FORM)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const s = poll.data
  // An older daemon, or a device that may not read it: nothing is drawn, and nothing is shouted at the page.
  if (!s) return null
  const run = s.run
  const active = !!run && run.state !== 'ended'
  const mine = !run || run.options.bot === bot
  const set = (patch: Partial<QueueForm>) => setForm(f => changeForm(f, patch))
  const aDay = form.window === 'always' ? ' a day' : ''

  const act = async (what: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try { await what(); poll.reload() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  const state = active && <Badge variant="outline" data-testid="work-queue-state">{stateWord(run!)}</Badge>
  return (
    <details className="group/auto mt-1 mb-3" open={active} data-testid="work-queue-fold">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-0.5 text-sm select-none [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon aria-hidden className="size-3.5 flex-none text-dim transition-transform group-open/auto:rotate-90" />
        <b className="font-semibold text-fg">Automation</b>
        <span className="text-dim">Work the queue</span>
        {state}
      </summary>
    <UiCard className="gap-3 px-3.5 py-3" data-testid="work-queue">
      <div className="text-sm [overflow-wrap:anywhere]" data-testid="work-queue-status">{mine ? s.words : `The queue is being worked for ${run!.options.bot}.`}</div>
      {!active && (
        <div className="flex flex-col gap-3" data-testid="work-queue-form">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wq-runner">Harness</Label>
            <Select value={form.runner || 'claude-code'} onValueChange={v => set({ runner: v as QueueForm['runner'] })}>
              <SelectTrigger id="wq-runner" className="w-full max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11"><SelectValue /></SelectTrigger>
              <SelectContent position="popper" align="start">
                {claudeHarnessOptions({ maxBudgetUsd: Number(form.maxUsd) || undefined }).map(c => <SelectItem key={c.value} value={c.value} className="max-desk:min-h-11 pointer-coarse:min-h-11">{c.label}</SelectItem>)}
              </SelectContent>
            </Select>
            {(form.runner || 'claude-code') === 'agent-sdk' && <div className="text-xs text-muted-foreground" data-testid="wq-sdk-hint">{AGENT_SDK_HINT}</div>}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wq-window">When</Label>
            <Select value={form.window} onValueChange={v => set({ window: v as QueueForm['window'] })}>
              <SelectTrigger id="wq-window" className="w-full max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11"><SelectValue /></SelectTrigger>
              <SelectContent position="popper" align="start">
                {WINDOW_CHOICES.map(c => <SelectItem key={c.value} value={c.value} className="max-desk:min-h-11 pointer-coarse:min-h-11">{c.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="wq-slots">At once</Label>
              <Select value={form.slots} onValueChange={v => set({ slots: v })}>
                <SelectTrigger id="wq-slots" className="w-full max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11"><SelectValue /></SelectTrigger>
                <SelectContent position="popper" align="start">
                  {SLOT_CHOICES.map(n => <SelectItem key={n} value={n} className="max-desk:min-h-11 pointer-coarse:min-h-11">{n} job{n === '1' ? '' : 's'}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="wq-jobs">Most jobs{aDay}</Label>
              <Input id="wq-jobs" inputMode="numeric" className="min-h-11" value={form.maxJobs} onChange={e => set({ maxJobs: e.target.value })} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="wq-usd">API key, $ {aDay ? 'a day' : 'at most'}</Label>
              <Input id="wq-usd" inputMode="decimal" className="min-h-11" value={form.maxUsd} onChange={e => set({ maxUsd: e.target.value })} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="wq-plan">Stop at plan, %</Label>
              <Input id="wq-plan" inputMode="numeric" className="min-h-11" value={form.stopAtPlan} onChange={e => set({ stopAtPlan: e.target.value })} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="lg" className="min-h-11" disabled={busy} data-testid="work-queue-start" onClick={() => act(() => api.queueWork(queueRequest(bot, form)))}>{busy ? 'Starting…' : 'Work the queue'}</Button>
          </div>
          <div className="text-xs text-muted-foreground" data-testid="work-queue-ready">{readyWords(s.ready)} {hearWords(form.window)}</div>
        </div>
      )}
      {active && mine && (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg" variant="outline" className="min-h-11" disabled={busy || run!.state === 'ending'} data-testid="work-queue-stop" onClick={() => act(() => api.queueStop())}>{run!.state === 'ending' ? 'Stopping…' : 'Stop'}</Button>
          <span className="text-xs text-muted-foreground">Running jobs finish; no new card is taken.</span>
        </div>
      )}
      {error && <ErrorBox error={error} />}
    </UiCard>
    </details>
  )
}
