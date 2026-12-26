// Score the usage snapshots already in AI setup. The caller supplies the clock and the open job count.
import type { ProviderLimitWindow } from '../plan/view.ts'
import type { Job } from './job-store.ts'
import { CREDIT_READING_MAX_AGE_MS } from '../ai-setup/view.ts'
import type { AiSetup, AiToolId } from '../ai-setup/view.ts'
import { aboutOf } from '../harness/which.ts'

export type PlanSize = 'small' | 'normal' | 'big'

type PlanWindow = ProviderLimitWindow & { durationMs?: number }

export interface Plan {
  id: string
  name: string
  tool: AiToolId
  runner?: 'agent-sdk'
  computers: readonly string[]
  size: PlanSize
  windows: readonly PlanWindow[]
  readAt: string | null
  /** The default choice across the reported plans. The owner can replace it in PLAN_HARD_WORK. */
  best: boolean
}

export interface PlanSettings {
  names?: Readonly<Record<string, string>>
  order?: readonly string[]
  caps?: Readonly<Record<string, number>>
  hardWork?: readonly string[]
}

export interface PlanStanding {
  cap: number
  rank: number
  known: boolean
  held: boolean
  outOfCredit: boolean
  room: number | null
  longestRoom: number | null
  urgency: number | null
  best: boolean
  spareBestPlan: boolean
  behind: number | null
  tightestWindow: PlanWindow | null
  longestWindow: PlanWindow | null
  blockingWindows: readonly PlanWindow[]
}

const SIZE_RANK: Record<PlanSize, number> = { big: 2, normal: 1, small: 0 }
const HOUR_MS = 3_600_000

function maxMultiple(planName: string): number {
  return Number(/^max[ _-]+(\d+)x$/.exec(planName.trim().toLowerCase())?.[1] ?? 0)
}

export function planSize(planName: string | null): PlanSize {
  const name = planName?.trim().toLowerCase() ?? ''
  if (['free', 'basic', 'go'].includes(name)) return 'small'
  if (['max', 'ultra', 'enterprise', 'supergrok heavy'].includes(name) || maxMultiple(name)) return 'big'
  return 'normal'
}

function ownValue<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined
}

async function shortAccountHash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest, 0, 6), byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Use one meter per account. A tool that gives no account is tracked separately on each computer. */
export async function plansFromAiSetup(reports: readonly AiSetup[], settings: PlanSettings = {}): Promise<Plan[]> {
  const pools = new Map<string, {
    tool: AiToolId
    account: string
    computers: Set<string>
    planName: string | null
    windows: readonly ProviderLimitWindow[]
    readAt: string | null
  }>()
  const newestFirst = [...reports].sort((a, b) =>
    (Date.parse(b.readAt) || 0) - (Date.parse(a.readAt) || 0) || a.computer.localeCompare(b.computer))
  for (const report of newestFirst) {
    for (const tool of report.tools) {
      if (!tool.installed || tool.signedIn === null || tool.id === 'ollama') continue
      const signIn = tool.signedIn === 'unknown' ? null : tool.signedIn
      if (signIn?.plan?.trim().toLowerCase() === 'api key') continue
      const account = signIn?.account?.trim().toLowerCase() ?? ''
      const key = JSON.stringify([tool.id, account, account ? '' : report.computer])
      let pool = pools.get(key)
      if (!pool) {
        pool = { tool: tool.id, account, computers: new Set(), planName: null, windows: [], readAt: null }
        pools.set(key, pool)
      }
      pool.computers.add(report.computer)
      pool.planName ??= signIn?.plan?.trim() || null
      if (pool.readAt === null && tool.usage?.length && Number.isFinite(Date.parse(report.readAt))) {
        pool.windows = tool.usage
        pool.readAt = report.readAt
      }
    }
  }
  const plans = await Promise.all([...pools.values()].map(async pool => {
    const computers = [...pool.computers].sort()
    const hash = await shortAccountHash(pool.account || computers[0]!)
    const id = pool.account ? `${pool.tool}-${hash}` : `${pool.tool}-computer-${hash}`
    const plan: Plan = {
      id, name: ownValue(settings.names, id) ?? id, tool: pool.tool, computers,
      size: planSize(pool.planName), windows: pool.windows, readAt: pool.readAt, best: false,
    }
    return { plan, multiple: maxMultiple(pool.planName ?? '') }
  }))
  plans.sort((a, b) => SIZE_RANK[b.plan.size] - SIZE_RANK[a.plan.size] || b.multiple - a.multiple
    || a.plan.id.localeCompare(b.plan.id))
  const best = plans.find(({ plan }) => aboutOf(plan.tool)?.account === 'claude-plan')?.plan
  if (best) best.best = true
  return plans.map(({ plan }) => plan)
}

function countsForRoute(tool: AiToolId, group: string, routeModel: string | null): boolean {
  const label = group.trim().toLowerCase()
  const windows = aboutOf(tool)?.usageWindows
  if (!label || windows?.counts === 'every') return true
  if (windows?.counts === 'named') return new RegExp(`\\b${windows.word}\\b`).test(label)
  if (windows?.counts === 'model-family' && routeModel) {
    const model = routeModel.toLowerCase().match(/\b(opus|sonnet|haiku|fable)\b/)?.[0] ?? routeModel.toLowerCase()
    return label.split(/[\s_-]+/).includes(model)
  }
  return false
}

function windowHours(label: string): number {
  const unit = label.trim().toLowerCase()
  if (unit === 'monthly') return 30 * 24
  if (unit === 'daily') return 24
  const match = /^(\d+(?:\.\d+)?)[ -](minute|hour|day)s?$/.exec(unit)
  if (!match) return 0
  const amount = Number(match[1])
  if (match[2] === 'minute') return amount / 60
  return match[2] === 'hour' ? amount : amount * 24
}

const durationHours = (window: PlanWindow): number =>
  window.durationMs === undefined ? windowHours(window.windowLabel) : window.durationMs / HOUR_MS

export function planOrderRank(name: string, order: readonly string[]): number {
  const index = order.indexOf(name)
  const wildcard = order.indexOf('*')
  return index >= 0 ? index : wildcard >= 0 ? wildcard : order.length
}

/** A route without a billable pool shares its one open slot with the same tool on the same computer. */
export const unmeteredPlanKey = (computer: string, harness: string): string => `unmetered:${computer}:${harness}`

export function planStanding(
  plan: Plan, routeModel: string | null, openJobs: number, settings: PlanSettings, now: number,
): PlanStanding {
  const cap = ownValue(settings.caps, plan.name) ?? 100
  const best = settings.hardWork?.includes(plan.name) ?? plan.best
  const rank = planOrderRank(plan.name, settings.order ?? [])
  const readAt = Date.parse(plan.readAt ?? '')
  const windows = Number.isFinite(readAt) && now - readAt <= CREDIT_READING_MAX_AGE_MS
    ? plan.windows.filter(window => countsForRoute(plan.tool, window.group, routeModel)
      && !(Date.parse(window.resetsAt ?? '') <= now))
    : []
  if (!windows.length) {
    return {
      cap, rank, best, known: false, held: openJobs > 0, outOfCredit: false, spareBestPlan: false,
      room: null, longestRoom: null, urgency: null, behind: null, tightestWindow: null, longestWindow: null, blockingWindows: [],
    }
  }

  const [first, ...rest] = windows
  let tightest = first!
  let longest = first!
  let duration = durationHours(longest)
  for (const window of rest) {
    if (window.pct > tightest.pct) tightest = window
    const hours = durationHours(window)
    if (hours > duration) {
      longest = window
      duration = hours
    }
  }
  const reserved = 3 * openJobs
  const room = cap - tightest.pct - reserved
  const longestRoom = cap - longest.pct - reserved
  const hoursLeft = (Date.parse(longest.resetsAt ?? '') - now) / HOUR_MS
  const urgency = Number.isFinite(hoursLeft) ? longestRoom / Math.max(0.5, hoursLeft) : null
  const behind = Number.isFinite(hoursLeft) && duration > 0
    ? 100 * Math.max(0, 1 - hoursLeft / duration) - longest.pct - reserved
    : null
  return {
    cap, rank, best, known: true, held: room <= 0,
    outOfCredit: windows.some(window => window.remainingPct <= 0),
    room, longestRoom, urgency, behind, spareBestPlan: best && behind !== null && behind >= 15,
    tightestWindow: tightest, longestWindow: longest,
    blockingWindows: windows.filter(window => window.remainingPct <= 0 || cap - window.pct - reserved <= 0),
  }
}

const entries = (text: string): string[] => text.split(/[,\n]/).map(part => part.trim()).filter(Boolean)
const PLAN_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/
const UNSIGNED_DECIMAL = /^\d+(?:\.\d+)?$/

export function parsePlanOrder(raw: string, knownNames: readonly string[]): { order: string[] } | { error: string } {
  const order = [...new Set(entries(raw))]
  const unknown = order.filter(name => name !== '*' && !knownNames.includes(name))
  if (unknown.length) return { error: `unknown plan names in PLAN_ORDER: ${unknown.map(name => JSON.stringify(name)).join(', ')}` }
  return { order }
}

export function parsePlanCaps(raw: string): { caps: Record<string, number> } | { error: string } {
  const caps = new Map<string, number>()
  for (const entry of entries(raw)) {
    const [name = '', value = '', ...more] = entry.split('=').map(part => part.trim())
    const cap = Number(value)
    if (more.length || !PLAN_NAME.test(name) || !UNSIGNED_DECIMAL.test(value) || cap > 100) {
      return { error: `${JSON.stringify(entry)} is not a plan cap: write name=percent from 0 to 100` }
    }
    caps.set(name, cap)
  }
  return { caps: Object.fromEntries(caps) }
}

export function parsePlanHardWork(raw: string): { hardWork: string[] } | { error: string } {
  const hardWork = [...new Set(entries(raw))]
  const invalid = hardWork.find(name => !PLAN_NAME.test(name))
  if (invalid !== undefined) return { error: `${JSON.stringify(invalid)} is not a plan name` }
  return { hardWork }
}

export function parsePlanNames(raw: string): { names: Record<string, string> } | { error: string } {
  const names = new Map<string, string>()
  for (const entry of entries(raw)) {
    const [id = '', name = '', ...more] = entry.split('=').map(part => part.trim())
    if (more.length || !PLAN_NAME.test(id) || !PLAN_NAME.test(name)) {
      return { error: `${JSON.stringify(entry)} is not a plan name assignment: write plan-id=name` }
    }
    names.set(id, name)
  }
  if (new Set(names.values()).size !== names.size) return { error: 'each plan needs a different name' }
  return { names: Object.fromEntries(names) }
}

export interface ApiKeyBudget {
  amountUsd: number
  expiresAt: number
  startsAt?: number
}

function utcDate(date: string): number {
  const time = Date.parse(date)
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(time) && new Date(time).toISOString().startsWith(date + 'T') ? time : NaN
}

/** The start and expiry are both midnight UTC. Auto mode needs both dates to count spend. */
export function parseApiKeyBudget(raw: string): { budget: ApiKeyBudget | null } | { error: string } {
  if (!raw.trim()) return { budget: null }
  const [amount = '', expiry = '', start, ...more] = raw.split(',').map(part => part.trim())
  const amountUsd = Number(amount)
  const expiresAt = utcDate(expiry)
  const startsAt = start === undefined ? undefined : utcDate(start)
  if (more.length || !UNSIGNED_DECIMAL.test(amount) || !Number.isFinite(amountUsd) || amountUsd <= 0
    || !Number.isFinite(expiresAt) || (startsAt !== undefined && !(startsAt < expiresAt))) {
    return { error: 'write API_KEY_BUDGET as amount in USD, expiry YYYY-MM-DD, start YYYY-MM-DD (before expiry)' }
  }
  return { budget: { amountUsd, expiresAt, ...(startsAt === undefined ? {} : { startsAt }) } }
}

export const API_KEY_PLAN_ID = 'api-key'

export function apiKeyPlan(budget: ApiKeyBudget, jobs: readonly Pick<Job, 'billing' | 'createdAt' | 'costUsd' | 'apiKey'>[],
  computers: readonly string[], settings: PlanSettings, now: number): Plan | null {
  const { amountUsd, startsAt, expiresAt } = budget
  if (startsAt === undefined || now < startsAt || now >= expiresAt) return null
  const spent = jobs.reduce((sum, job) => job.billing === 'api-key' && !job.apiKey && job.createdAt >= startsAt && job.createdAt <= now
    ? sum + (job.costUsd ?? 0) : sum, 0)
  // Keep floating-point noise from admitting another job at a decimal cap.
  const pct = Number((spent / amountUsd * 100).toFixed(12))
  return {
    id: API_KEY_PLAN_ID, name: ownValue(settings.names, API_KEY_PLAN_ID) ?? API_KEY_PLAN_ID,
    tool: 'claude-code', runner: 'agent-sdk', computers, size: 'small', best: false, readAt: new Date(now).toISOString(),
    windows: [{ group: '', window: 'API key budget', windowLabel: 'Budget', pct,
      durationMs: expiresAt - startsAt, remainingPct: Math.max(0, 100 - pct), resetsAt: new Date(expiresAt).toISOString() }],
  }
}
