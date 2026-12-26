// Where a job runs when nobody said: "go run this" finds the computer that fits. Pure: it is given what the job
// needs and a snapshot of the computers (this one, and each worker), and answers with one computer plus the
// tool and model to run, or the plain reason none fits. The rules, in order:
//   - a named tool or model must be there on that computer, and so must everything the job needs (workers/needs.ts);
//   - a computer the job rules out (`job run --not`) is never looked at, at the start or on any move;
//   - a computer the owner keeps out of automatic routing (`worker auto-route`) is never picked, only named, and the pick says so;
//   - a computer that could not read the job's repo, or reach its host, lately is passed over, and the pick says so (workers/repo-access.ts). When only such a host fault is in the way, it is tried again there (job-placement.ts);
//   - a tier means a model per tool (modelForTier); it is a MINIMUM: the asked tier first, a more capable one only
//     when no computer can run the asked one, so the cheapest that satisfies the request wins;
//   - a computer that is off, full or not connected is never picked while one that can take it now fits; a worker away
//     only for a moment (heard from lately, or busy with a job) is picked next, and the job waits in its queue for it;
//   - a worker that fits first (this computer is the brain and portal: heavy work goes to workers), the least busy of them (one with a free job slot before one whose slots are all taken),
//     then by name; this computer only when no worker fits, so an install with no workers runs jobs here as before;
//   - when all that is wrong with a worker that fits is an update on its way, the job waits for it instead of being refused.
// No imports of Node: the dashboard uses it too.

import { SETUP_SKIP_WORDS, setupRunsOn } from './setup-platform.ts'
import { meets, missingNeeds, NEED_FIX, NEED_WORDS, type JobNeed } from './needs.ts'
import { parseTier, resolveTier, TIER_NAMES, TIER_ROUTES, TIERS, tierOfModel, unknownTierText, type Tier, type TierRoutes } from './model-tiers.ts'
import { API_KEY_PLAN_ID, planOrderRank, planStanding, unmeteredPlanKey, type Plan, type PlanSettings, type PlanStanding } from './plan-capacity.ts'
import { outOfCreditWindows } from '../ai-setup/view.ts'
import { ALL_ACCOUNTS_OFF, outOfCreditReason } from '../ai-setup/view.ts'
import { computerLabel, LOCAL_WORKER } from '../lib/core/local-worker.ts'
import { aboutOf } from '../harness/which.ts'

type JobHarness = 'claude' | 'antigravity' | 'grok' | 'codex' | 'ollama'

export const HARNESS_NAMES: Record<JobHarness, string> = { claude: 'Claude Code', antigravity: 'Antigravity', grok: 'Grok Build', codex: 'Codex', ollama: 'Ollama' }

/** A worker's update that is on its way: the release it runs, and the one it gets (workers/worker-updating.ts). */
export interface WorkerUpdate { from: string; to: string }
export const updatingWords = (u: WorkerUpdate): string => `is being updated (v${u.from} to v${u.to})`

/** The owner switched it off (switched-off.ts): its own reason, never full, out of credit or paused. */
export const SWITCHED_OFF_WORDS = 'is switched off'

/** One computer a job could run on, as the primary knows it now. */
export interface PlacementCandidate {
  /** Its name: a worker's, or the reserved name for this computer. */
  computer: string
  local?: boolean
  /** Can it take a job now? A worker that is connected; this computer with local jobs on and a slot free. */
  available: boolean
  /** Why not, in words ("is not connected", "has jobs turned off"): used when nothing fits. */
  unavailable?: string
  /** It cannot run jobs at all (paused by a failed self-check, behind this computer's version): never picked, and `unavailable` says why. */
  unfit?: true
  /** Its only fault is an older release, and it is connected: picked as a last resort, when the job would otherwise be refused. */
  behind?: true
  /** Its only fault is an older release, and its update is coming: a job nothing else can take now waits for it. */
  updating?: WorkerUpdate
  /**
   * Not connected this moment, but heard from moments ago (or busy with a job): a job sent there waits in its queue for it
   * (and gives up after the queue's own limit) instead of being refused. Used only when no computer is available now.
   */
  queueable?: boolean
  /** The tools it can run (installed, and allowed there). */
  harnesses: readonly JobHarness[]
  /** The model ids each tool lists on it, when it reported them; a tool with no list takes any id. */
  models?: Partial<Record<JobHarness, readonly string[]>>
  /** Jobs open on it now. */
  busy: number
  /** How many jobs it runs at once (the owner's setting; absent = 1). A worker with a free slot is free: a job sent there starts at once. */
  slots?: number
  /** Someone is using it, so `slots` is fewer than it runs otherwise (in-use.ts). */
  inUse?: true
  /** The billable pool for each tool, shared by computers signed in to the same account. */
  planIds?: Partial<Record<JobHarness, string>>
  /** Tools installed there whose usage meter shows no credit left, each with its short reason ("out of credit", "limit reached, back Dec 15 22:34"). A tool not listed is available or its meter is unknown. */
  outOfCredit?: Partial<Record<JobHarness, string>>
  /** Every Claude account there is switched off: no Claude Code job goes there, but one on an API key does. */
  claudeOff?: true
  /** Every Claude account there that is on is out, and which is back first: it counts whatever the meter of a shared plan says. */
  claudeOut?: string
  /**
   * The owner's API keys there, for whoever starts this job (src/api-keys): one can pay now, or none can at the moment, so that the job
   * waits. Absent: none is meant for it.
   */
  key?: 'can' | 'waits'
  /** Worked out here: its Claude accounts can take nothing, and a key pays (or the job waits for either). */
  keyed?: true
  keyWaits?: boolean
  /** Tools with under 10% of their plan left ("7% left"): still usable, but a tier route that names one goes to the back unless it was named. */
  lowCredit?: Partial<Record<JobHarness, string>>
  /** Tools installed there that are not signed in: a tier route never picks one (a tool named outright is still asked for). */
  signedOut?: Partial<Record<JobHarness, true>>
  /** It reported a usable headless browser (workers/browser-check.ts); absent = not known, which is never taken for one. */
  browser?: boolean
  /** Its operating system (`darwin`, `linux`), when known; a setup step is placed by it (workers/setup-platform.ts). Absent = not known, never taken for a refusal. */
  platform?: string
  /** It reported a real graphics device; absent = not known. */
  gpu?: boolean
  /** It has Ollama with at least one model; absent = not known. */
  localModel?: boolean
  /** It could not read the job's repo in the last 24 hours. */
  noRepoAccess?: true
  /** It could not reach the host of the job's repo in the last 10 minutes. */
  noHost?: true
  /** The owner keeps it out of automatic routing: only a job that names it runs there. */
  notAuto?: true
}

/** What a job may need of a computer besides its tool (`job run --needs`). */
export type PlacementNeed = JobNeed

export interface PlacementRequest {
  tier?: string; model?: string; harness?: string; needs?: readonly PlacementNeed[]
  /** The job will run a setup step (`--setup`): a computer whose sandbox cannot run one is passed over, and the pick says so. */
  setup?: true
  /** The repo the job downloads (`--repo`): computers that lately could not read it are passed over. */
  repo?: string
  /** Computers never picked (a job moved off the one that refused it). */
  exclude?: readonly string[]
  /** Computers the job itself rules out for its whole life (`job run --not`). */
  not?: readonly string[]
  /** Set by the server for owner sessions that have no runner override. */
  allowApiKey?: boolean
  /** Set by the server for a job an API key pays for: whether a computer's Claude accounts are on or out is nothing to it. */
  onKey?: true
  /** Set by the server for a job that may run on one of the owner's API keys when the accounts are out, and who started it. */
  mayKey?: 'owner' | 'agents'
  /** It is only now started: with every account and key out it waits for the first that is back, instead of being refused. */
  mayWait?: true
  /** Set by the server when the caller may not start a job on this computer (words that follow "this computer": "is only for the owner's own session"): it is never picked, and a refusal says so. */
  localRefused?: string
  /** It must start now (a copy of an agent, which someone waits for): never placed to wait for an update. */
  startNow?: true
}

export interface AutoPlacement {
  plans: ReadonlyMap<string, Plan>
  openJobs: ReadonlyMap<string, number>
  settings: PlanSettings
  now: number
}

export interface PlanSkip {
  planId: string
  name: string
  cause: 'out of credit' | 'at cap'
  cap: number
  resetsAt: string | null
  model?: string
}

export type Placement = (
  | { ok: true; setupSkipped?: string[]; /** Computers the owner keeps out of automatic routing, each with why it was passed over. */ autoSkipped?: string[]; /** The needs the job named; the picked computer meets every one. */ needs?: readonly JobNeed[]; repoSkipped?: string[]; computer: string; local: boolean; harness: JobHarness; model: string | null; tier: Tier | null; runner?: 'agent-sdk'; reason: string
      fallback?: { planName?: string; waiting: boolean }
      /** Workers passed over because they cannot run jobs, each "demo-linux is paused (self-check failed)"; only when this computer was picked. */
      skipped?: string[]
      /** The computers the job rules out (`job run --not`). */
      not?: readonly string[] }
  /** `invalid`: the request itself is wrong (an unknown tier), not a matter of which computers are there. */
  | { ok: false; error: string; invalid?: true }
) & { planSkips?: readonly PlanSkip[] }

/**
 * The tiers that satisfy an asked one, cheapest first: itself, then each more capable (Local stands alone).
 * Never up to Frontier unless Frontier is what was asked: it uses the most plan of any tier, so only a named ask runs on it.
 */
export function ladder(tier: Tier): Tier[] {
  if (tier === 'local') return ['local']
  return TIERS.slice(0, TIERS.indexOf(tier) + 1).filter(t => t !== 'local' && (t !== 'frontier' || tier === 'frontier')).reverse()
}

const has = (c: PlacementCandidate, h: JobHarness, model: string | null): boolean =>
  c.harnesses.includes(h) && !(h === 'claude' && c.claudeOff) && (!model || !c.models?.[h] || c.models[h]!.includes(model))
const credit = (c: PlacementCandidate, h: JobHarness): boolean => !c.outOfCredit?.[h]
/** Every slot is taken: a job sent there waits behind another. */
const full = (c: PlacementCandidate): boolean => c.busy >= (c.slots ?? 1)
const computerOrder = (a: PlacementCandidate, b: PlacementCandidate) =>
  Number(!!a.local) - Number(!!b.local) || Number(full(a)) - Number(full(b)) || a.busy / (a.slots ?? 1) - b.busy / (b.slots ?? 1) || a.busy - b.busy || a.computer.localeCompare(b.computer)

const named = (h: JobHarness) => HARNESS_NAMES[h]
/** The short name a fallback sentence uses: "Codex plan used up, using Grok". */
const shortName = (h: JobHarness) => ({ claude: 'Claude', antigravity: 'Gemini', grok: 'Grok', codex: 'Codex', ollama: 'Ollama' })[h]

/** The sentence for what was asked: "Codex", "Workhorse", "the model opus". */
function askedWords(req: PlacementRequest, h: JobHarness | null): string {
  if (req.model) return `the model ${req.model}`
  if (req.tier && parseTier(req.tier)) return h && h !== 'claude' ? `${TIER_NAMES[parseTier(req.tier)!]} on ${named(h)}` : TIER_NAMES[parseTier(req.tier)!]
  return h ? named(h) : 'that'
}

/** May this job never run there (`job run --not`)? The one rule: the pick, the job service and a reviewer's placement ask it. */
export const ruledOut = (not: readonly string[] | undefined, computer: string): boolean => !!not?.includes(computer)

/** "not on this computer", "not on demo-linux or demo-mac". */
export const notWords = (not: readonly string[]): string => `not on ${not.map(c => computerLabel(c)).join(' or ')}`

export function pickPlacement(req: PlacementRequest, everyone: readonly PlacementCandidate[], routes: Readonly<TierRoutes> = TIER_ROUTES, auto?: AutoPlacement): Placement {
  // A caller who may not run jobs here never gets this computer, however free it is: only the workers are looked at.
  const all = everyone.filter(c => !(req.localRefused && c.local) && !ruledOut(req.not, c.computer))
  if (!req.not?.length) return pickOpen(req, all, routes, auto)
  const words = `the job says ${notWords(req.not)}`
  if (!all.length) return { ok: false, error: `No computer is left to run it, so it was not started: ${words}${req.localRefused ? `; this computer ${req.localRefused}` : ''}` }
  const p = pickOpen(req, all, routes, auto)
  if (p.ok) return { ...p, not: req.not }
  return p.invalid ? p : { ...p, error: `${p.error} (${words})` }
}

/** The pick among the computers this caller and this job leave open. */
function pickOpen(req: PlacementRequest, all: readonly PlacementCandidate[], routes: Readonly<TierRoutes>, auto?: AutoPlacement): Placement {
  const p = pickNeeding(req, all, routes, auto)
  if (p.ok || p.invalid) return p
  // A worker that fits but for its update: the job waits in its queue. It is given none before (job-files.ts claimNext), and
  // the job goes to another computer that has room first (job-queue-move.ts).
  if (!req.startNow && all.some(c => c.updating)) {
    const later = pickNeeding(req, all.map(c => c.updating ? { ...c, queueable: true, unfit: undefined, unavailable: updatingWords(c.updating) } : c), routes, auto)
    if (later.ok) return later
  }
  // Every account that could take it is out, and so is every API key: it waits there for the first that is back (job-files.ts claimNext).
  if (!req.startNow && req.mayKey && req.mayWait && all.some(c => c.key === 'waits')) {
    const later = pickNeeding(req, all.map(c => c.key === 'waits' ? { ...c, key: 'can' as const, keyWaits: true } : c), routes, auto)
    if (later.ok) return later
  }
  if (!req.localRefused && !ruledOut(req.not, LOCAL_WORKER)) return p
  // Nothing up to date fits and this computer is closed (to the caller, or by the job): a worker one step behind is better than a refusal. It is the
  // last resort only, so a worker waiting for its update is not kept busy by work another computer can do.
  if (all.some(c => c.behind)) {
    const last = pickNeeding(req, all.map(c => c.behind ? { ...c, available: true, unfit: undefined, unavailable: undefined } : c), routes, auto)
    if (last.ok) return last
  }
  return req.localRefused ? { ...p, error: `${p.error}; this computer ${req.localRefused}` } : p
}

/** Why a computer kept out of automatic routing was passed over, in words that follow its name. */
export const NOT_AUTO_WORDS = 'the owner keeps it for jobs that name it (--on)'

const nameOf = (c: PlacementCandidate) => c.local ? 'this computer' : c.computer

/** No computer meets every need: which need nobody meets, and the computer that comes closest. */
function needsRefusal(needs: readonly JobNeed[], pool: readonly PlacementCandidate[]): string {
  const nobody = needs.filter(n => !pool.some(c => meets(c, n)))
  const closest = [...pool].sort((a, b) => missingNeeds(a, needs).length - missingNeeds(b, needs).length || computerOrder(a, b))[0]
  const near = closest && missingNeeds(closest, needs).length < needs.length
    ? `. Closest: ${nameOf(closest)}, which lacks ${missingNeeds(closest, needs).join(', ')}` : ''
  if (!nobody.length) return `No one computer has all of ${needs.join(', ')}, and the job needs them, so it was not started${near}`
  return `No computer has ${nobody.map(n => NEED_WORDS[n]).join(' or ')}, and the job needs it, so it was not started: ${nobody.map(n => NEED_FIX[n]).join('; ')}${near}`
}

/** A computer whose Claude accounts can take nothing now, where a key of the owner's can pay: Claude Code jobs count as able to run there, after every plan with room. */
function onKeys(c: PlacementCandidate, auto?: AutoPlacement): PlacementCandidate {
  if (c.key !== 'can') return c
  const plan = c.planIds?.claude ? auto?.plans.get(c.planIds.claude) : undefined
  const out = c.claudeOff || c.claudeOut || c.outOfCredit?.claude || c.signedOut?.claude || (plan && auto && outOfCreditReason(plan.windows, auto.now, plan.readAt))
  if (!out) return c
  const without = <T extends { claude?: unknown }>(o: T | undefined): Omit<T, 'claude'> => { const { claude: _c, ...rest } = o ?? {} as T; return rest }
  const { claudeOff: _off, claudeOut: _out, ...rest } = c
  return { ...rest, keyed: true, outOfCredit: without(c.outOfCredit), signedOut: without(c.signedOut), lowCredit: without(c.lowCredit), planIds: without(c.planIds) }
}

function pickNeeding(req: PlacementRequest, all: readonly PlacementCandidate[], routes: Readonly<TierRoutes>, auto?: AutoPlacement): Placement {
  let candidates = req.exclude?.length ? all.filter(c => !req.exclude!.includes(c.computer)) : all
  // One the owner keeps for jobs that name it is never picked, not even as a last resort.
  const autoSkipped = candidates.filter(c => c.notAuto).map(c => `skipped ${nameOf(c)}: ${NOT_AUTO_WORDS}`)
  if (autoSkipped.length) {
    candidates = candidates.filter(c => !c.notAuto)
    if (!candidates.length) return { ok: false, error: `Every computer that could take the job is kept for jobs that name it, so it was not started (${autoSkipped.join('; ')}). Name one with --on, or let one take such jobs again: seeyourai worker auto-route <name> yes` }
  }
  // A computer that could not read the repo is passed over, and the pick (or the refusal) says so.
  const repoSkipped = candidates.filter(c => c.noHost || c.noRepoAccess).map(c => `skipped ${nameOf(c)}: it could not ${c.noHost ? 'reach the host of this repo in the last 10 minutes' : 'download this repo in the last 24 hours'}`)
  if (repoSkipped.length) {
    candidates = candidates.filter(c => !c.noHost && !c.noRepoAccess)
    if (!candidates.length) return { ok: false, error: `No computer can download this repo, so the job was not started (${[...autoSkipped, ...repoSkipped].join('; ')}). Give one access and name it with --on, which tries it again` }
  }
  // What the job needs of the computer: one that lacks any of it is never a candidate, whatever else it has.
  const needs = req.needs ?? []
  if (needs.length) {
    const able = candidates.filter(c => !missingNeeds(c, needs).length)
    if (!able.length) return { ok: false, error: `${needsRefusal(needs, candidates)}${autoSkipped.length + repoSkipped.length ? ` (${[...autoSkipped, ...repoSkipped].join('; ')})` : ''}` }
    candidates = able
  }
  // A setup step runs only where the sandbox can run it. The computers left out are named, in the pick or in the refusal.
  const setupSkipped = req.setup ? candidates.filter(c => c.platform !== undefined && !setupRunsOn(c.platform)).map(c => `skipped ${nameOf(c)}: ${SETUP_SKIP_WORDS}`) : []
  if (setupSkipped.length) {
    candidates = candidates.filter(c => c.platform === undefined || setupRunsOn(c.platform))
    if (!candidates.length) return { ok: false, error: `No computer can run this repo's setup step, so the job was not started (${[...autoSkipped, ...setupSkipped].join('; ')}). Run it on a macOS or Linux worker, or without --setup` }
  }
  if (req.onKey) candidates = candidates.map(({ claudeOff: _off, claudeOut: _out, outOfCredit: { claude: _plan, ...outOfCredit } = {}, ...c }) => ({ ...c, outOfCredit }))
  if (req.mayKey) candidates = candidates.map(c => onKeys(c, auto))
  // Auto mode only weighs the plans, and the key uses none of them.
  const p = pickAmong(req, candidates, routes, req.onKey ? undefined : auto)
  // Only the computers that have what it needs were looked at: a refusal says so.
  if (!p.ok && !p.invalid && needs.length) return { ...p, error: `${p.error} (only computers with ${needs.map(n => NEED_WORDS[n]).join(' and ')} were looked at: the job needs it${autoSkipped.map(s => `; ${s}`).join('')})` }
  const left = [...autoSkipped, ...repoSkipped, ...setupSkipped]
  if (!p.ok && !p.invalid && left.length) return { ...p, error: `${p.error} (${left.join('; ')})` }
  if (!p.ok) return p
  return { ...p, ...(needs.length ? { needs } : {}), ...(setupSkipped.length ? { setupSkipped } : {}), ...(repoSkipped.length ? { repoSkipped } : {}), ...(autoSkipped.length ? { autoSkipped } : {}) }
}

type RatedPlan = { plan: Plan; standing: PlanStanding }

function planPriority(rated: RatedPlan | undefined, tier: Tier, anyKnown: boolean): number {
  if (!rated) return 0
  const { plan, standing } = rated
  if (!standing.known && plan.size === 'small') return 2
  if ((tier === 'small' || tier === 'workhorse') && standing.known && plan.size === 'small') return -2
  if (!standing.best) return 0
  if (tier === 'flagship' || tier === 'frontier') return -1
  return anyKnown && (tier === 'small' || tier === 'workhorse') && !standing.spareBestPlan ? 1 : 0
}

function apiKeyNearExpiry(standing: PlanStanding, now: number): boolean {
  const window = standing.longestWindow
  if (!window?.resetsAt || window.durationMs === undefined) return false
  const remainingMs = Date.parse(window.resetsAt) - now
  return remainingMs > 0 && remainingMs <= Math.max(24 * 3_600_000, window.durationMs * 0.2)
}

function planReason(rated: RatedPlan, useApiKeyNow: boolean): string {
  const { plan, standing } = rated
  if (!standing.known) return `${plan.name} has an unknown meter`
  const window = standing.longestWindow!
  const reset = Date.parse(window.resetsAt ?? '')
  if (!Number.isFinite(reset)) return `${plan.name} has ${Math.round(standing.room!)}% to use`
  const room = Math.round(standing.longestRoom!)
  const at = new Date(reset).toISOString()
  if (useApiKeyNow) return `${plan.name} expires at ${at.slice(0, 10)} ${at.slice(11, 16)} UTC with ${Math.round(window.remainingPct)}% left, so it is used now`
  return plan.id === API_KEY_PLAN_ID
    ? `${plan.name} expires on ${at.slice(0, 10)} at ${at.slice(11, 16)} UTC with ${room}% to use`
    : `${plan.name} resets at ${at.slice(11, 16)} UTC with ${room}% to use`
}

function planSkip({ plan, standing }: RatedPlan, spent: boolean, now: number, model: string | null): PlanSkip {
  const windows = [...standing.blockingWindows, ...(spent ? outOfCreditWindows(plan.windows, now, plan.readAt) : [])]
  const resets = windows.map(w => Date.parse(w.resetsAt ?? ''))
  return {
    planId: plan.id, name: plan.name, cap: standing.cap,
    cause: spent || standing.outOfCredit ? 'out of credit' : 'at cap',
    resetsAt: resets.length && resets.every(Number.isFinite) ? new Date(Math.max(...resets)).toISOString() : null,
    ...(model && aboutOf(plan.tool)?.usageWindows?.counts === 'model-family' && !spent && windows.every(w => w.group.trim()) ? { model } : {}),
  }
}

function pickAmong(req: PlacementRequest, candidates: readonly PlacementCandidate[], routes: Readonly<TierRoutes>, auto?: AutoPlacement): Placement {
  const harness = req.harness ? (req.harness as JobHarness) : null
  const tier = req.tier ? parseTier(req.tier) : null
  if (req.tier && !tier) return { ok: false, error: unknownTierText(req.tier), invalid: true }
  if (req.tier && req.model && tier !== 'local') return { ok: false, error: 'ask for a tier or a model, not both', invalid: true }

  // What to try, in order: [harness, model, tier] triples. A tier is its routes (the owner's order), the asked tier first, then
  // the more capable ones. A tool named outright keeps only that tool's routes; a model named is never replaced.
  type Try = { h: JobHarness | null; model: string | null; tier: Tier | null; route?: true; runner?: 'agent-sdk' }
  let tries: Try[]
  if (tier) {
    tries = ladder(tier).flatMap(t => routes[t].filter(r => !harness || r.harness === harness).map(r => ({ h: r.harness, model: r.model, tier: t, route: true as const })))
    if (!tries.length || tries[0]!.tier !== tier) {
      const rt = resolveTier(tier, harness ?? undefined, undefined, routes)
      return { ok: false, error: rt.ok ? 'no model is known for that tier' : rt.error }
    }
  } else if (req.model) {
    tries = [{ h: harness, model: req.model, tier: tierOfModel(req.model, harness ?? 'claude') }]
  } else {
    tries = [{ h: harness ?? 'claude', model: null, tier: null }]
  }
  const apiPlan = req.allowApiKey && tier ? auto?.plans.get(API_KEY_PLAN_ID) : undefined
  if (apiPlan?.runner) tries = tries.flatMap(t => t.h === 'claude' ? [t, { ...t, runner: apiPlan.runner }] : [t])

  // `spent`: also count a tool whose meter shows no credit; false answers the plain "is it there" for the error words.
  const fitsWith = (c: PlacementCandidate, t: Try, spent: boolean): JobHarness | null => {
    if (t.runner === 'agent-sdk') return apiPlan?.computers.includes(c.computer) && c.harnesses.includes('claude') ? 'claude' : null
    const found = ((): JobHarness | null => {
      if (t.h) return has(c, t.h, t.model) && !(t.route && c.signedOut?.[t.h]) ? t.h : null
      // A model with no tool named: the tool whose list holds it on this computer, else Claude Code (its aliases).
      const listed = c.harnesses.find(h => c.models?.[h]?.includes(t.model!))
      if (listed) return listed
      return has(c, 'claude', t.model) && (tierOfModel(t.model!, 'claude') || !c.models?.claude) ? 'claude' : null
    })()
    return found && (!spent || credit(c, found)) ? found : null
  }
  const fits = (c: PlacementCandidate, t: Try) => fitsWith(c, t, true)

  // Why a route was passed over, in the order the owner wrote them: "Codex plan used up", "Codex is low on credit (7% left)".
  const passed = new Map<Try, string>()
  const origin = [...tries]
  if (tier && !auto) {
    for (const t of origin) {
      const can = candidates.filter(c => c.available && fitsWith(c, t, false))
      if (!can.length) continue
      if (can.every(c => !credit(c, fitsWith(c, t, false)!))) passed.set(t, `${shortName(t.h!)} plan used up`)
      else if (can.filter(c => credit(c, fitsWith(c, t, false)!)).every(c => c.lowCredit?.[fitsWith(c, t, false)!])) {
        const c = can.find(x => credit(x, fitsWith(x, t, false)!))!
        passed.set(t, `${shortName(t.h!)} is low on credit (${c.lowCredit![fitsWith(c, t, false)!]})`)
      }
    }
    if (!harness) {
      const low = (t: Try) => (passed.get(t) ?? '').includes('low on credit')
      tries = [...ladder(tier).flatMap(lt => [...origin.filter(t => t.tier === lt && !low(t)), ...origin.filter(t => t.tier === lt && low(t))])]
    }
  }

  const skipped = candidates.filter(c => c.unfit && !c.local).map(c => `${c.computer} ${c.unavailable ?? 'cannot run jobs'}`)
  const blocked = new Set<string>()
  const planSkips: PlanSkip[] = []
  let onlyCapacityBlocks = true
  // Computers that can take it now first; only then a worker that is away for a moment, where the job waits in the queue.
  for (const usable of [(c: PlacementCandidate) => c.available, (c: PlacementCandidate) => !c.local && !!c.queueable]) {
    const pairs = tries.flatMap((t, routeIndex) => candidates.filter(usable).flatMap(c => {
      const h = fitsWith(c, t, false)
      if (!h) return []
      const id = c.planIds?.[h]
      const plan = t.runner === 'agent-sdk' ? apiPlan : auto && tier && id ? auto.plans.get(id) : undefined
      let rated: RatedPlan | undefined
      if (plan && auto) {
        const openJobs = auto.openJobs.get(plan.id) ?? 0
        rated = { plan, standing: planStanding(plan, t.model, openJobs, auto.settings, auto.now) }
      }
      const standing = rated?.standing
      const keyed = h === 'claude' && c.keyed === true && !t.runner
      const unmetered = auto && tier && !rated && !keyed ? `${named(h)} on ${computerLabel(c.computer)} has no meter` : undefined
      const unmeteredHeld = !!unmetered && (auto?.openJobs.get(unmeteredPlanKey(c.computer, h)) ?? 0) > 0
      // Use the same meter on every computer in a pool, including for the spent check.
      const spent = t.runner === 'agent-sdk' ? null
        : h === 'claude' && c.claudeOut ? c.claudeOut
        : plan && auto ? outOfCreditReason(plan.windows, auto.now, plan.readAt) : c.outOfCredit?.[h]
      const capacityBlocked = !!spent || !!standing?.outOfCredit || !!(standing?.known && standing.held)
      const skip = auto && rated && capacityBlocked ? planSkip(rated, !!spent, auto.now, t.model) : undefined
      let reason: string | undefined
      if (spent || standing?.outOfCredit) {
        if (rated) reason = `${rated.plan.name} is out of credit${spent ? ` (${spent})` : ''}`
        else if (auto && t.route) reason = `${shortName(h)} plan used up`
      } else if (rated && standing?.held) reason = standing.known
        ? `${rated.plan.name} kept at its cap of ${standing.cap}%`
        : `${rated.plan.name} has an unknown meter and a job already open`
      else if (unmeteredHeld) reason = `${unmetered} and a job already open`
      return [{ t, c, h, keyed, routeIndex, rated, unmetered, reason, capacityBlocked, skip, held: capacityBlocked || !!standing?.held || unmeteredHeld }]
    }))
    const tierOrder = tier ? ladder(tier) : [null]
    for (const level of tierOrder) {
      const group = pairs.filter(p => !tier || p.t.tier === level)
      const keyPairs = group.filter(p => p.t.runner === 'agent-sdk' && !p.held)
      const keyStanding = keyPairs[0]?.rated?.standing
      const useApiKeyNow = !!(auto && keyStanding && apiKeyNearExpiry(keyStanding, auto.now))
      if (apiPlan && keyPairs.length && !useApiKeyNow && group.some(p => !p.held && p.rated && !p.t.runner)) {
        for (const p of keyPairs) {
          p.held = true
          p.reason = `${apiPlan.name} is kept until the subscription plans for this tier are used up`
        }
      }
      const known = group.some(p => p.rated?.standing.known && (!p.t.runner || !p.held))
      const unlistedRank = planOrderRank('', auto?.settings.order ?? [])
      const rank = (p: (typeof group)[number]) => p.rated?.standing.rank ?? unlistedRank
      const priority = (p: (typeof group)[number]) => level ? planPriority(p.rated, level, known) : 0
      group.sort((a, b) => Number(a.held) - Number(b.held)
        // A key only when no plan has room.
        || Number(a.keyed) - Number(b.keyed)
        || (useApiKeyNow ? Number(!!b.t.runner) - Number(!!a.t.runner) : 0)
        || (auto && level && (
          (known ? Number(!!a.unmetered) - Number(!!b.unmetered) : 0)
          || rank(a) - rank(b)
          || priority(a) - priority(b)
        ))
        || (known
          ? Number(!!b.rated?.standing.known) - Number(!!a.rated?.standing.known)
            || (b.rated?.standing.urgency ?? -Infinity) - (a.rated?.standing.urgency ?? -Infinity)
          : a.routeIndex - b.routeIndex)
        || computerOrder(a.c, b.c))
      for (const p of group) {
        if (p.reason) blocked.add(p.reason)
        if (p.skip) planSkips.push(p.skip)
      }
      const chosen = group[0]
      if (!chosen || chosen.held) {
        onlyCapacityBlocks &&= group.every(p => p.capacityBlocked)
        continue
      }
      const { t, c, h, rated } = chosen
      // Why this one: what pushed the job off the computer it would otherwise have used.
      const local = candidates.find(x => x.local)
      let reason: string
      if (!c.available && c.updating) reason = `it ${updatingWords(c.updating)}, so the job waits for the first computer that is ready`
      else if (!c.available) reason = `it ${c.unavailable ?? 'is not connected right now'}, so the job waits in its queue until it is back`
      else if (c.local) reason = candidates.some(x => !x.local) ? (skipped.length ? `${skipped.join('; ')}; no worker can take it` : 'no worker can take it') : 'this computer can run it'
      else if (local && !local.available) reason = `this computer ${local.unavailable ?? 'is not available'}`
      else if (local && !fits(local, t)) reason = `this computer cannot run ${askedWords(req, h)}`
      else if (local) reason = 'a worker is preferred over this computer'
      else reason = group.some(p => p !== chosen && p.t === t && !p.held) ? 'it is the least busy' : 'it is the one that fits'
      // A route before this one in the owner's order was passed over: say why this one runs instead.
      const before = origin.slice(0, origin.indexOf(t)).filter(x => x.tier === t.tier && passed.has(x))
      if (t.route && before.length) reason = `${passed.get(before[0]!)}, using ${shortName(h)}; ${reason}`
      if (chosen.keyed) reason = `${c.keyWaits ? 'every Claude account there is out, and so is every API key, so the job waits for the first that is back' : 'the Claude accounts there are out, so an API key pays for it'}; ${reason}`
      if (level && (rated || chosen.unmetered)) {
        const deadlinePick = useApiKeyNow && t.runner === 'agent-sdk'
        const details = [rated ? planReason(rated, deadlinePick) : chosen.unmetered!]
        const next = group.find(p => !p.held && (rated
          ? p.rated?.plan.id !== rated.plan.id && (!known || p.rated)
          : p.rated || p.routeIndex !== chosen.routeIndex))
        if (!deadlinePick && next && rank(chosen) < rank(next)) {
          details.push(rated ? `${rated.plan.name} comes first in the plan order` : 'using the plan order')
        } else if (!deadlinePick && next && priority(chosen) < priority(next)) {
          if (priority(next) === 2) details.push(`${next.rated!.plan.name} is a small plan with an unknown meter`)
          else if (priority(chosen) === -2) details.push(`${rated!.plan.name} is a small plan used first`)
          else if (priority(chosen) === -1) details.push(`${rated!.plan.name} is preferred for hard work`)
          else details.push(`${next.rated!.plan.name} is kept for hard work`)
        } else if (!known) details.push('using the fixed route order')
        else if (!deadlinePick && rated?.standing.spareBestPlan && (level === 'small' || level === 'workhorse')) {
          details.push(`${rated.plan.name} has spare capacity`)
        }
        reason = [...details, ...blocked, ...(!rated || !c.available || (!next && !blocked.size) ? [reason] : [])].join('; ')
      } else if (blocked.size) reason = [...blocked, reason].join('; ')
      return {
        ok: true, computer: c.computer, local: !!c.local, harness: h, model: t.model, tier: t.tier, ...(t.runner ? { runner: t.runner } : {}), reason,
        ...(c.local && skipped.length ? { skipped } : {}),
        ...(planSkips.length ? { planSkips, fallback: { planName: rated?.plan.name, waiting: !c.available } } : {}),
      }
    }
  }

  // Nothing fits. Say why, plainly.
  if (blocked.size) return {
    ok: false, error: `No computer is available to run ${askedWords(req, harness)}: ${[...blocked].join('; ')}`,
    ...(onlyCapacityBlocks && planSkips.length ? { planSkips } : {}),
  }
  const t0 = tries.find(t => candidates.some(c => fitsWith(c, t, false) !== null)) ?? tries[0]!
  const wanted = t0.h ?? 'claude'
  const holders = candidates.filter(c => fitsWith(c, t0, false) !== null)
  // Every computer that has the tool has no credit left for it: say so with the meter's own reason, not "not available".
  const dry = holders.filter(c => !credit(c, fitsWith(c, t0, false)!))
  if (holders.length && dry.length === holders.length && holders.every(c => c.available)) {
    return { ok: false, error: `${named(wanted)} has no credit left: ${dry.map(c => `${c.local ? 'this computer' : c.computer} (${c.outOfCredit![fitsWith(c, t0, false)!]})`).join('; ')}. It is available again when its meter shows credit` }
  }
  if (!holders.length) {
    const what = req.model && !t0.h ? `the model ${req.model}` : named(wanted)
    // This computer is left out on purpose when it only runs some tools (its jobs use Claude Code's sandbox): say so, so it is
    // not mistaken for "not installed here".
    const here = candidates.find(c => c.local)
    const hereNote = here?.harnesses.length && t0.h && !here.harnesses.includes(t0.h) ? `this computer runs jobs with ${here.harnesses.map(named).join(' or ')} only, even if ${named(t0.h)} is installed on it` : null
    // Any route of a tier may be the Claude one: that it is switched off is the reason, whichever route came first.
    const claude = tries.some(t => (t.h ?? 'claude') === 'claude' && t.runner !== 'agent-sdk')
    const off = candidates.filter(c => claude && c.claudeOff && c.harnesses.includes('claude'))
    if (off.length && off.length === candidates.filter(c => c.harnesses.includes('claude')).length) return { ok: false, error: `No computer takes Claude Code jobs now: on ${off.map(c => c.local ? 'this computer' : c.computer).join(' and ')} every Claude account is switched off. Switch one on, on that computer's page` }
    const others = [...(hereNote ? [hereNote] : []), ...candidates.filter(c => !c.local).map(c => `${c.computer} ${wanted === 'claude' && off.includes(c) ? `takes no Claude Code jobs (${ALL_ACCOUNTS_OFF})` : c.available || c.queueable ? `does not have ${what}` : c.unavailable ?? 'is not available'}`)]
    return { ok: false, error: `No connected computer has ${what}: add a worker that does${others.length ? ` (${others.join('; ')})` : ''}` }
  }
  const why = holders.map(c => c.available && !credit(c, fitsWith(c, t0, false)!)
    ? `${c.local ? 'this computer' : c.computer} is out of credit for ${named(fitsWith(c, t0, false)!)} (${c.outOfCredit![fitsWith(c, t0, false)!]})`
    : `${c.local ? 'this computer' : c.computer} ${c.unavailable ?? 'is not available'}`)
    .concat(candidates.filter(c => !c.local && !holders.includes(c)).map(c => `${c.computer} ${c.available || c.queueable ? `does not have ${named(wanted)}` : c.unavailable ?? 'is not available'}`)).join('; ')
  return { ok: false, error: `No computer is available to run ${askedWords(req, wanted)}: ${why}` }
}

/** "Running on demo-linux (Workhorse · sonnet) because this computer has jobs turned off." */
export function placementLine(p: Extract<Placement, { ok: true }>, label: (c: string) => string = computerLabel): string {
  const what = [p.tier ? TIER_NAMES[p.tier] : null, p.model ?? (p.harness !== 'claude' ? named(p.harness) : null)].filter(Boolean).join(' · ')
  return `Running on ${label(p.computer)}${what ? ` (${what})` : ''} because ${p.reason}`
}

/** The line `job run` prints when nobody named a computer: "sent to demo-linux: it is the least busy, has Claude Code". */
export function sentLine(p: Extract<Placement, { ok: true }>, label: (c: string) => string = computerLabel): string {
  const left = [...(p.autoSkipped ?? []), ...(p.repoSkipped ?? []), ...(p.setupSkipped ?? []), ...(p.not?.length ? [notWords(p.not)] : [])]
  return `sent to ${label(p.computer)}: ${p.reason}, has ${named(p.harness)}${p.needs?.length ? `; matched needs: ${p.needs.join(', ')}` : ''}${left.length ? ` (${left.join('; ')})` : ''}`
}

/** What a job record keeps, in one short line: "Best available: demo-linux (Workhorse · sonnet), because this computer has jobs turned off". */
export function placedNote(p: Extract<Placement, { ok: true }>, label: (c: string) => string = computerLabel): string {
  return placementLine(p, label).replace(/^Running on /, 'Best available: ').replace(' because ', ', because ') + (p.not?.length ? `; ${notWords(p.not)}` : '')
}
