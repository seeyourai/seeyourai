// Run now: one button on a card's page that hands the card to a job, and the card's job beside it once there is
// one (queued, running on a computer, ended), with the way to its run record below on the same page. It moves the
// card to In Progress; the owner is told once when the job ends, by the harness (workers/job-notice.ts).
// Only the owner's signed-in hand starts a job: for anyone else the daemon says so, and that is shown as it is.

import { useState } from 'react'
import { placedWords } from '../../workers/view.ts'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { billedWords, buildWords, jobOfCard, jobWords, isOpenJob, placementWords } from '../run-now.ts'
import { AGENT_SDK_HINT, claudeHarnessOptions } from '../harness-choices.ts'
import { runLine } from '../run-rows.ts'
import { runState } from '../run-rows.ts'
import { isHuman, type BoardTask } from '../../lib/core/board-model.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { jobHref } from '../job-detail.ts'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { Choice } from './BotSettings.tsx'
import { MODEL_CHOICES } from '../../harness/view.ts'

export function RunNowBox({ bot, task }: { bot: string; task: BoardTask }) {
  const poll = usePoll(() => api.jobs({ agent: bot, card: task.id, limit: '1' }), 8_000, [bot, task.id])
  // Harness: '' = follow the card's label or the agent's Runs on, else 'claude-code' | 'agent-sdk'.
  const [runner, setRunner] = useState<'' | 'claude-code' | 'agent-sdk'>('')
  const terms = usePoll(() => api.jobTerms(bot, task.id, runner || undefined).catch(() => null), 60_000, [bot, task.id, task.labels.join('|'), runner])
  const tiers = usePoll(() => api.modelTiers().catch(() => null), 120_000, [])
  // Run with: '' = the usual, `tier:<id>`, or `model:<id>`.
  const [runWith, setRunWith] = useState('')
  // Where: '' = Best available (the card's label, else the computer that fits), or one computer by name.
  const [where, setWhere] = useState('')
  const [wk, kindValue] = [runWith.split(':')[0], runWith.split(':')[1]]
  // Tools with no credit left (from their meters): greyed out below, with the reason. Unknown is not listed.
  const credit = usePoll(() => api.jobCredit().catch(() => null), 60_000, [])
  const workers = usePoll(() => api.workers().catch(() => null), 30_000, [])
  const placement = usePoll(
    () => api.jobPlacement(bot, task.id, { ...(wk === 'tier' ? { tier: kindValue } : wk === 'model' ? { model: kindValue } : {}), ...(runner ? { runner } : {}) }).catch(() => null),
    15_000, [bot, task.id, runWith, runner, task.labels.join('|')],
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
  // What the card's labels build, as a press would take it: a tier or a model chosen under Run with sets the model label aside.
  const { model: labelModel, ...labelRest } = terms.data?.builds ?? {}
  const builds = { ...labelRest, ...(labelModel && !runWith ? { model: labelModel } : {}) }

  const press = async () => {
    setBusy('start')
    setError(null)
    try {
      const [kind, value] = runWith.split(':') as [string, string]
      const asked = kind === 'tier' ? { tier: value } : kind === 'model' ? { model: value } : {}
      await api.runNow(bot, task.id, { shownBuild: builds, ...(terms.data?.billed ? { ...(terms.data.maxBudgetUsd !== undefined ? { maxBudgetUsd: terms.data.maxBudgetUsd } : {}), ...(terms.data.maxTurns !== undefined ? { maxTurns: terms.data.maxTurns } : {}) } : {}), ...asked, ...(where ? { on: where } : {}), ...(runner ? { runner } : {}) })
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
  const dry = credit.data?.tools ?? []
  // These choices are Claude Code's: greyed out when it is out of credit on every computer that could run it (the Where picker greys one computer).
  const claudeDry = dry.filter(d => d.harness === 'claude')
  const eligible = ['this', ...(workers.data?.workers ?? []).filter(w => w.connected).map(w => w.name)]
  const allDry = claudeDry.length > 0 && eligible.every(c => claudeDry.some(d => (c === 'this' ? d.local : d.computer === c)))
  const grey = <T extends { label: string }>(o: T): T & { disabled?: boolean } => allDry ? { ...o, disabled: true, label: `${o.label} (${claudeDry[0]!.reason})` } : o
  const runWithOptions = [
    { value: '', label: 'Usual model' },
    ...(tiers.data?.tiers ?? []).filter(t => t.models.claude).map(t => ({ value: `tier:${t.id}`, label: `${t.name}: ${t.note}` })),
    ...MODEL_CHOICES.filter(m => !m.value.includes('[') && m.value !== 'opusplan').map(m => ({ value: `model:${m.value}`, label: m.label })),
  ].map(grey)
  const dryOn = (c: string) => claudeDry.find(d => (c === 'this' ? d.local : d.computer === c))
  // Nothing fits and no computer was chosen by hand: the press would be refused, so it is not offered.
  const noFit = !where && placement.data?.ok === false
  const whereOptions = [
    { value: '', label: 'Best available' },
    ...['this', ...(workers.data?.workers ?? []).filter(w => w.connected).map(w => w.name)].map(c => {
      const d = dryOn(c)
      const label = c === 'this' ? 'This computer' : c
      return d ? { value: c, label: `${label} (${d.reason})`, disabled: true } : { value: c, label }
    }),
  ]
  const selectedRunner = runner || (terms.data?.billed ? 'agent-sdk' : 'claude-code')
  const harnessOptions = claudeHarnessOptions({
    maxBudgetUsd: terms.data?.maxBudgetUsd,
    claudeDisabled: allDry ? claudeDry[0]!.reason : undefined,
  }).map(o => (o.disabled && o.reason ? { ...o, label: `${o.label} (${o.reason})` } : o))
  return (
    <div className="flex flex-col gap-2" data-testid="run-now">
      {!open && canRun && (
        <div className="flex flex-col gap-1">
          <Choice label="Harness" value={selectedRunner} options={harnessOptions} onChange={v => setRunner(v as 'claude-code' | 'agent-sdk')} />
          {selectedRunner === 'agent-sdk' && <div className="text-xs text-muted-foreground" data-testid="run-now-sdk-hint">{AGENT_SDK_HINT}</div>}
        </div>
      )}
      {!open && canRun && <Choice label="Run with" value={runWith} options={runWithOptions} onChange={setRunWith} />}
      {!open && canRun && <Choice label="Where" value={where} options={whereOptions} onChange={setWhere} />}
      {!open && canRun && buildWords(builds) && <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="run-now-builds">{buildWords(builds)}</div>}
      <div className="flex flex-wrap items-center gap-3">
        {!open && canRun && (
          <Button size="lg" className="min-h-11" disabled={busy !== null || noFit} onClick={press} data-testid="run-now-button">{busy === 'start' ? 'Starting…' : job ? 'Run again' : 'Run now'}</Button>
        )}
        {job && st && (
          <div className="flex min-w-0 flex-wrap items-center gap-2" data-testid="run-now-job">
            <Badge variant={st.tone}>{st.text}</Badge>
            <span className="min-w-0 text-sm [overflow-wrap:anywhere]" data-testid="run-now-words">{jobWords(job, Date.now())}</span>
            <Link className="text-sm underline underline-offset-2" to={jobHref(job.id)} data-testid="run-now-record">Open the job</Link>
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
      {job?.placed && <div className="text-xs text-muted-foreground" data-testid="run-now-placed">{placedWords(job.placed)}</div>}
      {!open && canRun && <div className="text-xs text-muted-foreground" data-testid="run-now-where">{placementWords(placement.data ?? null, where, task)}{job || noFit ? '' : ' You hear back once, when it ends.'}</div>}
      {error && <ErrorBox error={error} />}
    </div>
  )
}
