// Run now: one button on a card's page that hands the card to a job, and the card's job beside it once there is
// one (queued, running on a computer, ended), with the way to its run record below on the same page. It moves the
// card to In Progress; the owner is told once when the job ends, by the harness (lib/jobs/job-notice.ts).
// Only the owner's signed-in hand starts a job: for anyone else the daemon says so, and that is shown as it is.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { billedWords, jobOfCard, jobWords, isOpenJob, placementWords } from '../run-now.ts'
import { runLine } from '../run-rows.ts'
import { runState } from '../run-rows.ts'
import { isHuman, type BoardTask } from '../../lib/bot/board-model.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ErrorBox } from './basics.tsx'
import { Choice } from './BotSettings.tsx'
import { MODEL_CHOICES } from '../botcmd.ts'

export function RunNowBox({ bot, task }: { bot: string; task: BoardTask }) {
  const poll = usePoll(() => api.jobs({ agent: bot, card: task.id }), 8_000, [bot, task.id])
  const terms = usePoll(() => api.jobTerms(bot, task.id).catch(() => null), 60_000, [bot, task.id, task.labels.join('|')])
  const tiers = usePoll(() => api.modelTiers().catch(() => null), 120_000, [])
  // Run with: '' = the usual, `tier:<id>`, or `model:<id>`.
  const [runWith, setRunWith] = useState('')
  // Where: '' = Best available (the card's label, else the computer that fits), or one computer by name.
  const [where, setWhere] = useState('')
  const [wk, kindValue] = [runWith.split(':')[0], runWith.split(':')[1]]
  const workers = usePoll(() => api.workers().catch(() => null), 30_000, [])
  const placement = usePoll(
    () => api.jobPlacement(bot, task.id, wk === 'tier' ? { tier: kindValue } : wk === 'model' ? { model: kindValue } : {}).catch(() => null),
    15_000, [bot, task.id, runWith, task.labels.join('|')],
  )
  const [busy, setBusy] = useState<'start' | 'cancel' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const same = (a?: string, b?: string) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase()
  const job = jobOfCard((poll.data?.jobs ?? []).filter(j => same(j.agent, bot) && same(j.card?.id, task.id)))
  // Not allowed to read jobs here (a limited device): nothing is drawn, and no error is shouted at the page.
  if (!poll.data) return null
  const open = job !== null && isOpenJob(job)
  // A card assigned to the person is waiting on them: the daemon refuses it, so no button is drawn (its job, if any, still is).
  const canRun = !task.assignee.some(isHuman)
  if (!canRun && !job) return null

  const press = async () => {
    setBusy('start')
    setError(null)
    try {
      const [kind, value] = runWith.split(':') as [string, string]
      const asked = kind === 'tier' ? { tier: value } : kind === 'model' ? { model: value } : {}
      await api.runNow(bot, task.id, { ...(terms.data?.billed ? { ...(terms.data.maxBudgetUsd !== undefined ? { maxBudgetUsd: terms.data.maxBudgetUsd } : {}), ...(terms.data.maxTurns !== undefined ? { maxTurns: terms.data.maxTurns } : {}) } : {}), ...asked, ...(where ? { on: where } : {}) })
      poll.reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      terms.reload() // the terms may have changed: show the new ones before the next press
    } finally {
      setBusy(null)
    }
  }

  const cancel = async (id: string) => {
    setBusy('cancel')
    setError(null)
    try {
      await api.cancelJob(id)
      poll.reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const st = job ? runState(job) : null
  // Local needs a named installed model, so the picker offers the tiers that mean one model: the rest are chosen by name below them.
  const runWithOptions = [
    { value: '', label: 'Usual model' },
    ...(tiers.data?.tiers ?? []).filter(t => t.models.claude).map(t => ({ value: `tier:${t.id}`, label: `${t.name}: ${t.note}` })),
    ...MODEL_CHOICES.filter(m => !m.value.includes('[') && m.value !== 'opusplan').map(m => ({ value: `model:${m.value}`, label: m.label })),
  ]
  // Nothing fits and no computer was chosen by hand: the press would be refused, so it is not offered.
  const noFit = !where && placement.data?.ok === false
  const whereOptions = [
    { value: '', label: 'Best available' },
    { value: 'this', label: 'This computer' },
    ...(workers.data?.workers ?? []).filter(w => w.connected).map(w => ({ value: w.name, label: w.name })),
  ]
  return (
    <div className="flex flex-col gap-2" data-testid="run-now">
      {!open && canRun && <Choice label="Run with" value={runWith} options={runWithOptions} onChange={setRunWith} />}
      {!open && canRun && <Choice label="Where" value={where} options={whereOptions} onChange={setWhere} />}
      <div className="flex flex-wrap items-center gap-3">
        {!open && canRun && (
          <Button size="lg" className="min-h-11" disabled={busy !== null || noFit} onClick={press} data-testid="run-now-button">{busy === 'start' ? 'Starting…' : job ? 'Run again' : 'Run now'}</Button>
        )}
        {job && st && (
          <div className="flex min-w-0 flex-wrap items-center gap-2" data-testid="run-now-job">
            <Badge variant={st.tone}>{st.text}</Badge>
            <span className="min-w-0 text-sm [overflow-wrap:anywhere]" data-testid="run-now-words">{jobWords(job, Date.now())}</span>
            <a className="text-sm underline underline-offset-2" href={`#run-${job.id}`} data-testid="run-now-record">The run</a>
            {open && (
              <Button variant="outline" className="min-h-11" disabled={busy !== null || job.cancelRequested} onClick={() => cancel(job.id)} data-testid="run-now-cancel">
                {busy === 'cancel' || job.cancelRequested ? 'Cancelling…' : 'Cancel'}
              </Button>
            )}
          </div>
        )}
      </div>
      {!open && canRun && billedWords(terms.data) && <div className="text-xs text-muted-foreground" data-testid="run-now-billed">{billedWords(terms.data)}</div>}
      {job && <div className="text-xs text-muted-foreground" data-testid="run-now-run">{runLine(job)}</div>}
      {job?.placed && <div className="text-xs text-muted-foreground" data-testid="run-now-placed">{job.placed}</div>}
      {!open && canRun && <div className="text-xs text-muted-foreground" data-testid="run-now-where">{placementWords(placement.data ?? null, where, task)}{job || noFit ? '' : ' You hear back once, when it ends.'}</div>}
      {error && <ErrorBox error={error} />}
    </div>
  )
}
