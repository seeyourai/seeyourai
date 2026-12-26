// Which computer a job runs on: what it needs, the computers that could take it, and the plan and sign-in facts placement reads.
import { computerLabel, isCloudWorker } from '../lib/core/local-worker.ts'
import { cloudWorkerName, loadCloudAccounts } from './cloud/accounts.ts'
import { workerBehind, workerUnfit } from './worker-fit.ts'
import { localVersionOf, workerUpdateOf } from './worker-updating.ts'
import { authDir } from '../access/index.ts'
import { apiKeysAt } from '../api-keys/index.ts'
import { keyPassed } from '../ai-setup/view.ts'
import { findJobApiKey } from './job-key.ts'
import { normalizeJobHarness } from './job-command.ts'
import { readAutoMode, readTierRoutes, TIER_ROUTES, type TierRoutes } from './model-tiers.ts'
import { API_KEY_PLAN_ID, apiKeyPlan, parseApiKeyBudget, parsePlanCaps, parsePlanHardWork, parsePlanNames, parsePlanOrder, plansFromAiSetup, unmeteredPlanKey } from './plan-capacity.ts'
import { loadGlobalConfig } from '../lib/core/global-config.ts'
import type { AiSetup, AiToolId } from '../ai-setup/view.ts'
import { pickPlacement, SWITCHED_OFF_WORDS, type AutoPlacement, type Placement, type PlacementCandidate, type PlacementRequest, updatingWords } from './placement.ts'
import { ago, BRIEFLY_AWAY_MS } from './worker-list.ts'
import { isFinal, JOB_HARNESSES, takesSlot, type Job, type JobHarness } from './job-store.ts'
import { factsOfInfo, needsOf, osOf } from './needs.ts'
import { normalizeComputerName } from './trusted-computers.ts'
import { hasGpu } from './gpu-check.ts'
import { cannotReach, cannotRead } from './repo-access.ts'
import { hasUsableBrowser } from './browser-check.ts'
import { arch, homedir, platform } from 'node:os'
import { LOCAL_HARNESSES, LOCAL_WORKER, loadLocalJobs } from './local-jobs.ts'
import { heldInUse, mostNow } from './in-use.ts'
import { loadWorkers, workerCapacity } from './worker-tokens.ts'
import { homeOf } from '../commands/route-kit.ts'
import { JobRouteOpts, configOf } from './job-route-kit.ts'
import { switchedOffNow } from './switched-off.ts'
import { accountSignals, creditOf, lowCreditOf, signedOutOf, workerAccountNow } from './placement-signals.ts'
import { type AccountChoice, claudeAccountNow } from '../ai-setup/index.ts'
import { aboutOfJob, jobNameOf } from '../harness/which.ts'

/** The owner's tier routes (install-wide, in the global config), or the defaults. */
export function tierRoutesOf(o: JobRouteOpts): TierRoutes {
  try { return readTierRoutes(loadGlobalConfig(homeOf(o))) } catch { return TIER_ROUTES }
}

export function placementRequest(b: Record<string, unknown>): PlacementRequest {
  const h = typeof b.harness === 'string' && b.harness.trim() ? normalizeJobHarness(b.harness) ?? b.harness.trim() : undefined
  const vn = needsOf(b.needs)
  return {
    ...(vn.ok && vn.needs.length ? { needs: vn.needs } : {}),
    ...(b.startNow === true ? { startNow: true as const } : {}),
    ...(typeof b.setup === 'string' ? { setup: true as const } : {}),
    // Checked and spelled by notOnOf before this is read.
    ...(Array.isArray(b.not) && b.not.length ? { not: b.not as string[] } : {}),
    ...(typeof b.repo === 'string' && b.repo.trim() ? { repo: b.repo.trim() } : {}),
    ...(typeof b.tier === 'string' && b.tier.trim() ? { tier: b.tier.trim() } : {}),
    ...(typeof b.model === 'string' && b.model.trim() ? { model: b.model.trim() } : {}),
    ...(h ? { harness: h } : {}),
  }
}

export { needsOf }

/** The computers a job rules out (`not`: a list, or one comma-separated string), each `this-computer` or an enrolled worker. */
export async function notOnOf(o: JobRouteOpts, raw: unknown): Promise<{ ok: true; not: string[] } | { ok: false; error: string }> {
  if (raw === undefined) return { ok: true, not: [] }
  const list = typeof raw === 'string' ? raw.split(',') : Array.isArray(raw) && raw.every(x => typeof x === 'string') ? (raw as string[]).flatMap(x => x.split(',')) : null
  if (!list) return { ok: false, error: `--not takes computer names: ${LOCAL_WORKER}, or a worker's` }
  const accounts = await loadCloudAccounts(authDir(o.seeyouraiHome))
  const known = [LOCAL_WORKER, ...(await loadWorkers(authDir(o.seeyouraiHome))).workers.filter(w => !o.hidden?.({ name: w.name })).map(w => w.name),
    ...(accounts ?? []).map(a => cloudWorkerName(a.name))]
  const not: string[] = []
  for (const said of list) {
    const name = isCloudWorker(said.trim().toLowerCase()) ? said.trim().toLowerCase() : normalizeComputerName(said)
    // While the accounts cannot be read, any of their names may be one: ruling it out does no harm.
    if (!name || (!known.includes(name) && !(!accounts && isCloudWorker(name)))) return { ok: false, error: `--not: no computer called '${said.trim().slice(0, 80)}'. Known: ${known.join(', ')}` }
    if (!not.includes(name)) not.push(name)
  }
  return { ok: true, not }
}

/** One spelling of the operating system, whatever a computer calls it. */
const platformOf = (name: string): string => { const os = osOf(name); return os === 'mac' ? 'darwin' : os ?? name }

export async function placementCandidates(o: JobRouteOpts): Promise<PlacementCandidate[]> {
  return (await placementSnapshot(o, configOf(o))).candidates
}

export async function placeJob(o: JobRouteOpts, request: PlacementRequest, config: Record<string, string>, agent?: string): Promise<Placement> {
  return placeIn(o, request, config, await placementSnapshot(o, config, !!request.tier, request.allowApiKey ? { agent } : undefined))
}

/**
 * One reading of the computers, to place many waiting jobs against (workers/job-queue-move.ts): reading it again for each
 * costs a pass over every job and worker. `waiting` is the job being placed: it is not counted on the plan it holds, which
 * would refuse it. Never for an API-key job. Take a new look after anything changed.
 */
export function placementLook(o: JobRouteOpts, config: Record<string, string>) {
  const read = new Map<boolean, ReturnType<typeof placementSnapshot>>()
  const snapshot = (tier: boolean) => read.get(tier) ?? read.set(tier, placementSnapshot(o, config, tier)).get(tier)!
  return {
    candidates: async () => (await snapshot(true)).candidates,
    /** `take`: a computer to count as free though it says it is not (a reviewer beside the job that waits for it). */
    place: async (request: PlacementRequest, waiting: Job, take?: string): Promise<Placement> => {
      const s = without(await snapshot(!!request.tier), waiting)
      return placeIn(o, request, config, take ? { ...s, candidates: s.candidates.map(c => c.computer === take ? { ...c, available: true } : c) } : s)
    },
  }
}

/** How a computer is chosen for the owner's API keys: a worker by its enrollment, and only one that says it takes a key with a job. */
async function keyIds(o: JobRouteOpts): Promise<Map<string, string>> {
  const ids = new Map([[LOCAL_WORKER, LOCAL_WORKER]])
  for (const w of (await loadWorkers(authDir(o.seeyouraiHome))).workers) if (o.jobs.takesKeys?.(w.name)) ids.set(w.name, w.tokenHash)
  return ids
}

/** What the owner's API keys can do for a job on each computer now, for whoever starts it. A computer without one that is meant for it is not in there. */
export async function keysThere(o: JobRouteOpts, by: 'owner' | 'agents'): Promise<Map<string, 'can' | 'waits'>> {
  const out = new Map<string, 'can' | 'waits'>()
  for (const [name, id] of await keyIds(o)) {
    const keys = await apiKeysAt(homeOf(o)).offered(id, by)
    if (keys.length) out.set(name, keys.some(k => !keyPassed(k)) ? 'can' : 'waits')
  }
  return out
}

type Snapshot = Awaited<ReturnType<typeof placementSnapshot>>

/** The key an open job counts under on a plan's computer. */
const planKey = (c: PlacementCandidate | undefined, job: Job): string => {
  const harness = job.harness ?? 'claude'
  return c?.planIds?.[harness] ?? unmeteredPlanKey(job.worker, harness)
}

function without(snapshot: Snapshot, job: Job): Snapshot {
  if (!snapshot.auto) return snapshot
  const key = planKey(snapshot.candidates.find(c => c.computer === job.worker), job)
  const openJobs = new Map(snapshot.auto.openJobs)
  const n = openJobs.get(key)
  if (n) openJobs.set(key, n - 1)
  return { ...snapshot, auto: { ...snapshot.auto, openJobs } }
}

async function placeIn(o: JobRouteOpts, request: PlacementRequest, config: Record<string, string>, snapshot: Snapshot): Promise<Placement> {
  if (snapshot.error) return { ok: false, error: snapshot.error }
  let routes: TierRoutes
  try { routes = readTierRoutes(config) } catch { routes = TIER_ROUTES }
  const at = (o.now ?? Date.now)()
  const blind = request.repo ? await cannotRead(homeOf(o), request.repo, at) : null
  const cut = request.repo ? await cannotReach(homeOf(o), request.repo, at) : null
  const keys = request.mayKey ? await keysThere(o, request.mayKey) : null
  const candidates = blind?.size || cut?.size || keys?.size ? snapshot.candidates.map(c => ({ ...c, ...(keys?.has(c.computer) ? { key: keys.get(c.computer)! } : {}), ...(blind?.has(c.computer) ? { noRepoAccess: true as const } : {}), ...(cut?.has(c.computer) ? { noHost: true as const } : {}) })) : snapshot.candidates
  const p = pickPlacement(request, candidates, routes, snapshot.auto)
  if (p.ok || p.invalid || !cut?.size) return p
  // Rather not on a computer that could not reach the host a moment ago, but sooner there than nowhere: a short fault must not stop every job for 10 minutes.
  const again = pickPlacement(request, candidates.map(({ noHost: _n, ...c }) => c), routes, snapshot.auto)
  if (!again.ok || !cut.has(again.computer)) return again
  return { ...again, repoSkipped: [...(again.repoSkipped ?? []), `${computerLabel(again.computer)} could not reach the host of this repo in the last 10 minutes, but no other computer can take the job, so it is tried there again`] }
}

async function placementSnapshot(o: JobRouteOpts, config: Record<string, string>, tierPlacement = true, apiKey?: { agent?: string }): Promise<{
  candidates: PlacementCandidate[]
  auto?: AutoPlacement
  error?: string
}> {
  const autoMode = tierPlacement && readAutoMode(config)
  const budget = parseApiKeyBudget(autoMode ? config.API_KEY_BUDGET ?? '' : '')
  const sdkComputers: string[] = []
  const out: PlacementCandidate[] = []
  const reports: AiSetup[] = []
  const report = (candidate: PlacementCandidate, setup?: AiSetup | null) => {
    if (!autoMode) return
    const tools = (setup?.tools ?? []).filter(t => t.installed)
    for (const h of candidate.harnesses) {
      if (h === 'ollama') continue
      const id = (aboutOfJob(h)?.kind ?? h) as AiToolId
      // Older workers have no AI setup report. They still have a pool with an unknown meter.
      if (!tools.some(t => t.id === id)) tools.push({ id, installed: { version: null }, signedIn: 'unknown', usage: null, models: [] })
    }
    reports.push({ computer: candidate.computer, readAt: setup?.readAt ?? '', tools })
  }
  const nowMs = (o.now ?? Date.now)()
  const localVersion = localVersionOf(o)
  const localSetup = await o.readAiSetup?.().catch(() => null)
  const localCredit = creditOf(localSetup, nowMs)
  const localAccount = (() => { try { return claudeAccountNow(homeOf(o), nowMs) } catch { return null } })() // its list cannot be read: a job says so when it starts
  const withCredit = <T extends PlacementCandidate>(c: T, meters: Partial<Record<JobHarness, string>>, setup: AiSetup | null | undefined, account: AccountChoice | null): T => {
    const { credit, ...claude } = accountSignals(account, meters)
    const low = lowCreditOf(setup, nowMs)
    const out = signedOutOf(setup)
    return { ...c, ...claude, ...(Object.keys(credit).length ? { outOfCredit: credit } : {}), ...(Object.keys(low).length ? { lowCredit: low } : {}), ...(Object.keys(out).length ? { signedOut: out } : {}) }
  }
  const off = { available: false, unfit: true as const, unavailable: SWITCHED_OFF_WORDS }
  const localCfg = await loadLocalJobs(homeOf(o))
  const localBrowser = await (o.localBrowser ?? (() => hasUsableBrowser({ env: process.env, userHome: homedir(), platform: platform() })))().catch(() => false)
  const localGpu = await (o.localGpu ?? (() => hasGpu({ platform: platform(), arch: arch() })))().catch(() => undefined)
  const localFacts = {
    browser: localBrowser, platform: platformOf((o.localPlatform ?? platform)()), ...(localGpu === undefined ? {} : { gpu: localGpu }),
    ...(localSetup ? { localModel: factsOfInfo({ aiSetup: localSetup }).localModel } : {}),
    ...(localCfg.autoRoute === false && !localCfg.off ? { notAuto: true as const } : {}),
  }
  const open = await o.jobs.list()
  // Job slots only: live instances and clones have their own limits (the same count claimNext uses).
  const busyOn = (w: string) => open.filter(j => j.worker === w && takesSlot(j)).length
  if (!o.localJobs) {
    // No runner to ask here (a daemon without one): this computer stays the default, and the job service says if it cannot take it.
    out.push(withCredit({ computer: LOCAL_WORKER, local: true, harnesses: LOCAL_HARNESSES as PlacementCandidate['harnesses'], busy: 0, available: true, ...localFacts, ...(localCfg.off ? off : {}) }, localCredit, localSetup, localAccount))
  } else {
    const st = await o.localJobs.status()
    // Auto: room on the machine now (null: it could not be read, so one job at a time).
    const free = st.room === null || st.room === undefined ? st.running.length === 0 : st.room > 0
    out.push(withCredit({
      computer: LOCAL_WORKER, local: true, harnesses: LOCAL_HARNESSES as PlacementCandidate['harnesses'], busy: st.running.length, ...localFacts,
      available: st.enabled && free,
      ...(!st.enabled ? { unavailable: 'has jobs turned off' } : !free ? { unavailable: st.running.length >= st.maxAtOnce ? 'already runs as many jobs at once as it may' : 'has no room now (memory or CPU)' } : {}),
      ...(localCfg.off ? off : {}),
    }, localCredit, localSetup, localAccount))
  }
  report(out[0]!, localSetup)
  const aDir = authDir(o.seeyouraiHome)
  for (const w of (await loadWorkers(aDir)).workers) {
    if (o.hidden?.({ name: w.name })) continue // a hidden computer takes no work from here, so it is never a candidate
    const cached = o.workerCommands ? await o.workerCommands.cachedInfo(w.name, w.tokenHash) : { info: null, lastSeen: null, connected: false }
    const hs = cached.info?.harnesses
    const models: Partial<Record<JobHarness, string[]>> = {}
    for (const t of cached.info?.aiSetup?.tools ?? []) {
      const key = jobNameOf(t.id)
      if (t.models.length && (JOB_HARNESSES as readonly string[]).includes(key)) models[key as JobHarness] = t.models.map(m => m.id)
    }
    // Not connected this moment: say for how long, and when it was heard from lately (or has a job of its own open) a job
    // placed now waits in its queue for it rather than being refused.
    const busy = busyOn(w.name)
    // Fewer while someone is using it. One that is away is not known to be used now.
    const heard = cached.connected ? cached.info : null
    const slots = mostNow(workerCapacity(w), heard)
    const away = cached.connected ? null : cached.lastSeen === null ? 'has not connected yet' : `is not connected (last seen ${ago(nowMs - cached.lastSeen)})`
    const queueable = !cached.connected && (busy > 0 || (cached.lastSeen !== null && nowMs - cached.lastSeen < BRIEFLY_AWAY_MS))
    // A worker that cannot run jobs (paused by a failed self-check, behind this version) is never picked, not even to queue.
    // Its turn to be updated: it takes no new job, as one too old or paused takes none.
    const updating = await workerUpdateOf(o, w, cached)
    const unfit = workerUnfit(cached.info, localVersion) ?? (updating ? `is ${updatingWords(updating)}` : null)
    const onlyBehind = cached.connected && !!unfit && workerUnfit(cached.info) === null && workerBehind(cached.info, localVersion)
    const known = cached.connected || queueable
    // A worker on an older version reports no meters: nothing is known, so nothing is greyed out.
    out.push(withCredit({
      computer: w.name, harnesses: hs ? JOB_HARNESSES.filter(h => hs[h]) : ['claude'], models, busy, slots,
      ...(heldInUse(workerCapacity(w), heard) !== null ? { inUse: true as const } : {}),
      ...factsOfInfo(cached.info),
      ...(cached.info?.os?.platform ? { platform: platformOf(cached.info.os.platform) } : {}),
      available: cached.connected && !unfit,
      ...(onlyBehind ? { behind: true as const } : {}),
      ...(updating ? { updating } : {}),
      ...(w.autoRoute === false && !w.off ? { notAuto: true as const } : {}),
      ...(unfit ? { unavailable: unfit, unfit: true as const } : away ? { unavailable: away } : {}), ...(queueable && !unfit ? { queueable: true } : {}),
      // Over everything else about it: no last resort, no waiting in its queue, not waited for through an update.
      ...(w.off ? { ...off, behind: undefined, updating: undefined, queueable: undefined } : {}),
    }, known ? creditOf(cached.info?.aiSetup, nowMs) : {}, known ? cached.info?.aiSetup : null, known ? workerAccountNow(cached.info, nowMs) : null))
    report(out[out.length - 1]!, cached.info?.aiSetup)
    if (apiKey && known && hs?.claude && cached.info?.jobsApiKey === true) sdkComputers.push(w.name)
  }
  if (!autoMode) return { candidates: out }

  const names = parsePlanNames(config.PLAN_NAMES ?? '')
  const nameSettings = 'names' in names ? names : {}
  const plans = await plansFromAiSetup(reports, nameSettings)
  const caps = parsePlanCaps(config.PLAN_CAPS ?? '')
  const hardWork = config.PLAN_HARD_WORK === undefined ? null : parsePlanHardWork(config.PLAN_HARD_WORK)
  if ('error' in budget) return { candidates: out, error: budget.error }
  if (budget.budget && budget.budget.startsAt === undefined) {
    return { candidates: out, error: 'API_KEY_BUDGET needs a start date after the expiry field (amount in USD, expiry YYYY-MM-DD, start YYYY-MM-DD)' }
  }
  const keyPlan = budget.budget && apiKeyPlan(budget.budget, open, sdkComputers, nameSettings, nowMs)
  if (keyPlan) {
    const localKey = apiKey && await findJobApiKey({ home: homeOf(o), agent: apiKey.agent, local: true }).catch(() => null)
    plans.push(localKey ? { ...keyPlan, computers: [...keyPlan.computers, LOCAL_WORKER] } : keyPlan)
  }
  // A plan named in the order but not seen now (its computer hidden, its tool signed out) is skipped here, never a refusal of every job.
  const seen = new Set<string>(['*', ...plans.map(p => p.name), ...Object.values('names' in names ? names.names : {})])
  const order = parsePlanOrder((config.PLAN_ORDER ?? '').split(/[,\n]/).map(n => n.trim()).filter(n => seen.has(n)).join(','), [...seen])
  const byComputer = new Map(out.map(c => [c.computer, c]))
  for (const plan of plans) {
    if (plan.id === API_KEY_PLAN_ID) continue
    const h = jobNameOf(plan.tool)
    for (const computer of plan.computers) (byComputer.get(computer)!.planIds ??= {})[h] = plan.id
  }
  if ('error' in names) return { candidates: out, error: names.error }
  if ('error' in order) return { candidates: out, error: order.error }
  if ('error' in caps) return { candidates: out, error: caps.error }
  if (hardWork && 'error' in hardWork) return { candidates: out, error: hardWork.error }

  const openJobs = new Map<string, number>()
  const offNow = await switchedOffNow(homeOf(o), aDir)
  for (const job of open) {
    // One waiting on a computer that is switched off starts nothing there, so it holds no plan.
    if (isFinal(job.status) || (job.status === 'queued' && offNow.has(job.worker))) continue
    // On a key of the owner's list: no plan, and not this budget either.
    if (job.apiKey) continue
    if (keyPlan && job.runner === 'agent-sdk') {
      openJobs.set(keyPlan.id, (openJobs.get(keyPlan.id) ?? 0) + 1)
      continue
    }
    const harness = job.harness ?? 'claude'
    const id = byComputer.get(job.worker)?.planIds?.[harness]
    if (id && job.runner === 'agent-sdk') continue
    const key = id ?? unmeteredPlanKey(job.worker, harness)
    openJobs.set(key, (openJobs.get(key) ?? 0) + 1)
  }
  return {
    candidates: out,
    auto: { plans: new Map(plans.map(p => [p.id, p])), openJobs, settings: { ...order, ...caps, ...hardWork }, now: nowMs },
  }
}
