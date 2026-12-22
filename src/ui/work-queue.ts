// The Work the queue panel on a board, as plain functions so the tests compile them: the choices the person sees, what a
// press sends, and the words under the button. (The panel: components/WorkQueueBox.tsx; the rules: workers/work-queue-defaults.ts.)

import { DAY_FROM, DEFAULT_MAX_JOBS, DEFAULT_MAX_USD, DEFAULT_SLOTS, DEFAULT_STOP_AT_PLAN, OVERNIGHT, type QueueRun } from '../workers/view.ts'

export interface QueueForm { window: 'overnight' | 'now' | 'always'; slots: string; maxJobs: string; maxUsd: string; stopAtPlan: string; runner?: '' | 'claude-code' | 'agent-sdk' }

export const DEFAULT_FORM: QueueForm = {
  window: 'overnight', slots: String(DEFAULT_SLOTS), maxJobs: String(DEFAULT_MAX_JOBS), maxUsd: String(DEFAULT_MAX_USD), stopAtPlan: String(DEFAULT_STOP_AT_PLAN),
}

export const WINDOW_CHOICES: { value: QueueForm['window']; label: string }[] = [
  { value: 'overnight', label: `Overnight, ${OVERNIGHT.from} to ${OVERNIGHT.until}` },
  { value: 'now', label: 'Now' },
  { value: 'always', label: 'Keep going, until I stop it' },
]

/** A change to the choices. Keep going has no API-key money until the owner puts it on: an amount, or the API-key harness. */
export function changeForm(f: QueueForm, patch: Partial<QueueForm>): QueueForm {
  const next = { ...f, ...patch }
  if (patch.maxUsd !== undefined || (patch.window === undefined && patch.runner === undefined)) return next
  const off = next.window === 'always' && next.runner !== 'agent-sdk'
  if (off && f.window !== 'always') return { ...next, maxUsd: '0' }
  return !off && f.window === 'always' && f.maxUsd.trim() === '0' ? { ...next, maxUsd: DEFAULT_FORM.maxUsd } : next
}

/** When the owner hears of it, under the button. */
export const hearWords = (w: QueueForm['window']): string => (w === 'always' ? `You hear once a day, at ${DAY_FROM}, when something ran.` : 'You hear once, in the morning.')

/** The one word beside "Work the queue" while a run is open. */
export function stateWord(run: QueueRun): string {
  if (run.state === 'ending') return 'Stopping'
  if (run.options.window.kind === 'always') return run.waits === 'empty' ? 'On, waiting' : run.waits ? 'On, paused' : 'On, working'
  return run.state === 'waiting' ? 'Waiting' : 'Working'
}

export const SLOT_CHOICES = ['1', '2', '3', '4'] as const

/** What a press sends: the choices as typed (the dashboard checks the numbers and says what is wrong in words). */
export function queueRequest(bot: string, f: QueueForm): Record<string, string> {
  return { bot, window: f.window, slots: f.slots, maxJobs: f.maxJobs.trim(), maxUsd: f.maxUsd.trim(), stopAtPlan: f.stopAtPlan.trim(), ...(f.runner ? { runner: f.runner } : {}) }
}

/** The line under the button: what is ready to be taken, and what it takes. */
export function readyWords(ready: number | undefined): string {
  if (ready === undefined) return 'Only cards labelled ready, in To Do, and not assigned to you are taken.'
  if (ready === 0) return 'No card is ready. Label a To Do card ready (and not assigned to you) for the queue to take it.'
  return `${ready} card${ready === 1 ? ' is' : 's are'} ready, from the top of the queue down. Only cards labelled ready, not assigned to you, are taken.`
}
