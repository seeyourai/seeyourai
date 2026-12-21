import { API_KEY_PLAN_ID } from './plan-capacity.ts'
import { HARNESS_NAMES, type Placement } from './placement.ts'
import { computerLabel } from '../lib/core/local-worker.ts'
import { type AlertClock, formatLocal } from '../lib/core/alert-clock.ts'

export interface PlanNotice {
  key: string
  reset: number | null
  text: string
}

/** Decide what to say for each newly skipped plan window in the final placement. */
export function planNotices(placement: Placement, seen: ReadonlySet<string>, now: number, clock: AlertClock): PlanNotice[] {
  const notices = new Map<string, PlanNotice>()
  for (const skip of placement.planSkips ?? []) {
    const reset = skip.resetsAt ? Date.parse(skip.resetsAt) : null
    const key = JSON.stringify([skip.planId, reset])
    if ((reset !== null && reset <= now) || seen.has(key) || notices.has(key)) continue
    const reason = (skip.cause === 'at cap' ? `at its ${skip.cap}% cap` : 'out of credit') + (skip.model ? ` for ${skip.model}` : '')
    const back = skip.resetsAt === null ? 'The meter did not report a reset time.'
      : skip.planId === API_KEY_PLAN_ID ? `The budget window ends ${formatLocal(skip.resetsAt, clock)}.`
        : `The plan is due back ${formatLocal(skip.resetsAt, clock)}.`
    let outcome = 'The job was refused because all eligible plans are out of credit or at their caps.'
    if (placement.ok) {
      const plan = placement.fallback?.planName ?? HARNESS_NAMES[placement.harness]
      const model = skip.model && placement.model && plan === skip.name ? ` (${placement.model})` : ''
      const destination = `${plan}${model} on ${computerLabel(placement.computer)}`
      outcome = `The job ${placement.fallback?.waiting ? 'is waiting for' : 'was routed to'} ${destination} instead.`
    }
    notices.set(key, { key, reset, text: `Plan limit — ${skip.name} is ${reason}. ${back} ${outcome}` })
  }
  return [...notices.values()]
}
