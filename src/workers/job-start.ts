// Starting a job: the checks and the one path every start takes (Run now, `job run`, a queue run, a clone), and the card it moves.

import { authDir, fromThisComputer, isFullSession, isOwnerSession, loadAuth, ownerSessionRefusal, requireFullScope, type RouteCtx, TERMINAL_REFUSAL_TEXT, terminalOn, terminalRefusalResponse } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { dirname, join } from 'node:path'
import { botRefs, resolveBotRef, LEAD_KEY } from '../agents/index.ts'
import { agentIdNow } from '../agents/names.ts'
import { ANOTHER_AGENT } from './job-helper.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { readFile } from 'node:fs/promises'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { readOwnerLimits } from './job-limits.ts'
import { CAP_MAX_TURNS, cardRunner, chooseRunner, isRunnerChoice, jobLimits, RUNNER_CHOICES, type RunnerChoice } from './job-runner.ts'
import { boardOf } from '../board/index.ts'
import { HUMAN, isDone, isHuman, type BoardTask } from '../lib/core/board-model.ts'
import { kindOfLabels, normalizeKind, WORK_KINDS } from '../lib/bot/work-kind.ts'
import { cardBrief } from './job-card.ts'
import { cardBuild } from './card-build.ts'
import { cardTier, cardWorker, inProgressLane } from './card-where.ts'
import { isCloudWorker } from '../lib/core/local-worker.ts'
import { CLOUD_REFUSAL, cloudStartCheck, cloudWorkerName, loadCloudAccounts } from './cloud/accounts.ts'
import { relatedCardsOf } from './package-cards.ts'
import { gatherRecentMessages } from './recent-messages.ts'
import { buildAgentPackage, JOB_TOOL_NAMES, PackageError, parseMemoryList } from '../link/agent-package.ts'
import { offKey } from './job-payer.ts'
import { loadAllowedHosts, validateAllowHosts } from './allow-hosts.ts'
import { loadTrustedRepos } from './trusted-repos.ts'
import { computerTrustedFor, jobTrustedThere, normalizeComputerName, onOutsideInput, OWNER_AGENT_OUTSIDE } from './trusted-computers.ts'
import { READ_LABELS } from '../brain/own-held.ts'
import { setupRunProblem } from './job-setup.ts'
import { trustedForSetup } from './setup-phase.ts'
import { normalizeJobHarness, repoHarnessRefusal, REPO_HARNESSES, validateJobModel } from './job-command.ts'
import { parseTier, readAutoMode, resolveTier } from './model-tiers.ts'
import { placedWords } from './run-record.ts'
import { HARNESS_NAMES, notWords, placedNote, ruledOut, type Placement } from './placement.ts'
import { missingNeeds, NEED_FIX, NEED_WORDS } from './needs.ts'
import { answerHoldsSecret, SECRET_NOT_SENT } from './secret-ask.ts'
import { newJobId, type JobService } from './job-files.ts'
import { DEFAULT_TIMEOUT_S, MAX_TIMEOUT_S, JOB_BILLINGS, JOB_HARNESSES, namedComputer, queueWaitMs, type Job, type JobBilling, type GoesOnFrom, type HelperOf, type JobHarness, type JobNeed, type LocalOk } from './job-store.ts'
import { validateRepoRef, validateRepoUrl } from './repo.ts'
import { sendPlanNotices } from '../plan/app.ts'
import type { CloneCaller } from './job-caller.ts'
import { LOCAL_HARNESSES, LOCAL_WORKER } from './local-jobs.ts'
import { WORKER_NAME_RE } from './worker-tokens.ts'
import { ALL_ACCOUNTS_OFF } from '../ai-setup/view.ts'
import { homeOf, knownBots } from '../commands/route-kit.ts'
import { JobRouteOpts, body, configOf, dashboardHand, jobView, primaryName, requireOwnerTerminal, withWorkerAway } from './job-route-kit.ts'
import { keysThere, needsOf, notOnOf, placeJob, placementCandidates, placementRequest, tierRoutesOf } from './job-placement.ts'

/**
 * What an owner's queue run is allowed (commands/work-queue.ts): the owner started it from an owner session and its limits
 * were checked then, so each card it takes is made as Run now would be, without the owner's session being there at 3 a.m.
 * `apiKey`: that session may bill an API key. `remainingUsd`: what is left of the run's API-key budget; a job whose cap
 * (worked out here, with the owner's own ceilings) is more than that is refused. Never reachable from a request: only the
 * queue service builds one. `planFull`: why the run takes no card that would use the Claude plan of that computer now; null = it may.
 */
export interface QueueGrant { queue: string; apiKey: boolean; remainingUsd?: number; runner?: RunnerChoice; planFull?: (computer: string) => Promise<string | null> }

/** `plan`: only the plan of the computer it would run on is in the way (`planFull`), not the card. */
export type QueueStart = { ok: true; job: Job } | { ok: false; error: string; plan?: true }

/** One card of a queue run as a job, through the same checks as Run now (card, runner, where, package). */
export async function startQueuedJob(o: JobRouteOpts, bot: string, card: string, grant: QueueGrant): Promise<QueueStart> {
  const res = await createJob(new Request('http://127.0.0.1/api/jobs'), { access: 'full', via: 'loopback' }, o, { parsed: { bot, card, ...(grant.runner ? { runner: grant.runner } : {}) }, grant })
  const b = (await res.json().catch(() => null)) as { job?: Job; error?: string; reason?: string } | null
  return res.ok && b?.job ? { ok: true, job: b.job } : { ok: false, error: b?.error ?? `refused (${res.status})`, ...(b?.reason === PLAN_FULL ? { plan: true as const } : {}) }
}

const PLAN_FULL = 'plan-full'

/** Is a new job working on outside input? Its own label if given; else yes ('agent') unless the owner's signed-in session or an owner-started queue run made it. */
export const outsideOf = (ctx: RouteCtx, queueRun: boolean, label?: string): string | undefined =>
  label ?? (queueRun || ownerSessionRefusal(ctx) === null ? undefined : OWNER_AGENT_OUTSIDE)

/** `helperOf`: this is a helper of that job, on those commits (job-helper-start.ts; never from a request). */
type CreateJobOpts = { parsed?: Record<string, unknown>; grant?: QueueGrant; clone?: CloneCaller | undefined; helperOf?: { parent: string; notOn?: string[]; /** Why it is on this computer: nobody named it, so it may move while it waits (job-queue-move.ts). */ placed: string; /** Nobody chose how the job it is for is paid. */ payerOpen?: true } & HelperOf
  /** This goes on from a finished job (job-pick-up-start.ts; never from a request): the body it was made of, already the same as that job's, and what stands on the new record whoever asks. */
  pickUp?: { body: Record<string, unknown>; first: Job; start?: GoesOnFrom; ownerDecides?: string } }

const autoStarts = new WeakMap<JobService, Promise<unknown>>()

function serialAutoStart<T>(jobs: JobService, start: () => Promise<T>): Promise<T> {
  // Keep a second start from taking the same snapshot before the first has saved its job.
  const result = (autoStarts.get(jobs) ?? Promise.resolve()).then(start)
  const settled = result.catch(() => {})
  autoStarts.set(jobs, settled)
  void settled.then(() => { if (autoStarts.get(jobs) === settled) autoStarts.delete(jobs) })
  return result
}

type PlacedJob = Extract<Placement, { ok: true }>

type JobStart = Parameters<JobService['create']>[0]

const refusePlacement = (p: Extract<Placement, { ok: false }>) =>
  no(p.error, p.invalid ? 400 : 409, p.invalid ? undefined : { reason: 'no-placement' })

export const jobAgentDecl = (o: JobRouteOpts, agent: string | undefined) =>
  agent ? readFile(botEnvPath(o.botsDir ?? botsDirOf(homeOf(o)), agent), 'utf8').then(parseEnvFile, () => undefined) : undefined

export function allowsApiKeyPlacement(b: Record<string, unknown>, card: BoardTask | undefined, agentHarness: string | undefined): boolean {
  if (b.runner !== undefined || b.web === true) return false
  const pick = chooseRunner({ card, agentHarness })
  return pick.ok && pick.from === 'default'
}

/** Does this caller run jobs here only because the owner trusts this computer (its own agents may start jobs on it)? */
const agentsRunHere = async (ctx: RouteCtx, o: JobRouteOpts, clone: CloneCaller | undefined): Promise<boolean> =>
  ctx.access === 'full' && (ctx.via === 'loopback' || (!!clone && fromThisComputer(ctx))) && await computerTrustedFor(homeOf(o), LOCAL_WORKER)

/** Is what let a job's starter run it on this computer (`Job.localOk`) still so? Asked when a waiting job could move here, long after its caller is gone. */
export const stillRunsHere = async (o: JobRouteOpts, ok: LocalOk | undefined): Promise<boolean> =>
  !!ok && terminalOn(await loadAuth(authDir(homeOf(o)))) && (ok === 'owner' || await computerTrustedFor(homeOf(o), LOCAL_WORKER))

/**
 * May this caller start a job on THIS computer? null when yes, else the refusal. The one rule for a named computer and for
 * placement (which never picks this computer for a caller who would then be refused).
 * A job here is a shell with the owner's own git credentials: the owner's hand only. A bot on loopback, a no-terminal or
 * limited device are refused (the network alone, sign-in off, is not a session). On a computer the owner marked trusted, the
 * owner's own agents may start jobs here too (a full-access caller on this computer); a limited or No Terminal device is still
 * refused, and the Terminal switch still applies. A queue run stands in for the owner's session, but not for the Terminal switch,
 * and not for a repo only a card's label names (`labelRepo`): an agent can write that, so it runs here only where the agent could start it.
 */
async function localJobsRefusal(req: Request, ctx: RouteCtx, o: JobRouteOpts, grant: QueueGrant | undefined, clone: CloneCaller | undefined, labelRepo = false): Promise<Response | null> {
  if (grant && labelRepo && !await computerTrustedFor(homeOf(o), LOCAL_WORKER)) return no('the queue runs a card with a repo: label on this computer only when you marked this computer trusted: mark it (Computers), name another computer with an on: label, or press Run now', 403)
  if (grant) return terminalOn(await loadAuth(authDir(homeOf(o)))) ? null : terminalRefusalResponse({ ok: false, reason: 'instance-off', error: TERMINAL_REFUSAL_TEXT['instance-off'] })
  if (await agentsRunHere(ctx, o, clone)) {
    return terminalOn(await loadAuth(authDir(homeOf(o)))) ? null : terminalRefusalResponse({ ok: false, reason: 'instance-off', error: TERMINAL_REFUSAL_TEXT['instance-off'] })
  }
  return requireOwnerTerminal(req, ctx, o)
}

/** Why this caller may not run jobs here, in words that follow "this computer"; null when it may. */
export async function localJobsRefusedWords(req: Request, ctx: RouteCtx, o: JobRouteOpts, grant: QueueGrant | undefined, clone: CloneCaller | undefined, labelRepo = false): Promise<string | null> {
  const r = await localJobsRefusal(req, ctx, o, grant, clone, labelRepo)
  if (!r) return null
  const text = (await r.clone().json().catch(() => null) as { error?: string } | null)?.error
  return `is not open to this caller for jobs${text ? ` (${text})` : ''}`
}

export async function createJob(req: Request, ctx: RouteCtx, o: JobRouteOpts, { parsed, grant, clone, helperOf, pickUp }: CreateJobOpts = {}): Promise<Response> {
  const config = configOf(o)
  const auto = readAutoMode(config)
  // Read before a queue run's grant stands in for the owner: nobody types its text.
  const typed = !grant && !clone && isFullSession(ctx)
  const ownerCanPlaceApiKey = !grant && !clone && ownerSessionRefusal(ctx) === null
  // A queue run's grant stands in for the owner's session it was started from (only for the API key, which asks for it).
  if (grant?.apiKey) ctx = { ...ctx, access: 'full', via: 'session', scope: 'owner', signIn: true }
  let b = parsed ?? pickUp?.body ?? await body(req)
  if (!b) return no('expected a JSON body', 400)
  const extra = typeof b.prompt === 'string' ? b.prompt : ''
  const timeoutSec = typeof b.timeoutSec === 'number' ? b.timeoutSec : DEFAULT_TIMEOUT_S
  const queueTimeoutSec = typeof b.queueTimeoutSec === 'number' && Number.isFinite(b.queueTimeoutSec) ? b.queueTimeoutSec : undefined
  const askedBy = typeof b.bot === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(b.bot) ? b.bot : undefined
  // A clone works for its own agent only: it may not carry another agent's brain or work another agent's card.
  if (clone && askedBy !== undefined && clone.agent !== undefined && askedBy !== clone.agent) return no(`a clone of ${clone.agent} may only start jobs for ${clone.agent}`, 403, { reason: 'clone-other-agent' })
  // Nor may a job it starts do more than the clone itself: that is read from the clone's own record, and with none it starts nothing.
  const cloneJob = clone?.job ? await o.jobs.get(clone.job) : null
  if (clone?.job && !cloneJob) return no('the record of the clone that asked cannot be read, so nothing was started', 409)
  if (cloneJob?.agentId && cloneJob.agentId !== agentIdNow(homeOf(o), cloneJob.agent ?? '')) return no(ANOTHER_AGENT, 403)
  // Who started it, apart from whose brain it carries (`bot`): the owner's session, or the agent that asked (self-declared, over
  // loopback, like `job answer`; an older caller names only `bot`, which then counts as both).
  // No agent named as the one asking (a terminal with no agent identity, or the dashboard) = the owner's hand, whichever brain `bot` carries.
  const namedStarter = typeof b.startedBy === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(b.startedBy) ? b.startedBy : undefined
  const startedByOwner = !clone && (!!grant || ownerSessionRefusal(ctx) === null || dashboardHand(ctx) || !namedStarter)
  const startedBy = clone ? clone.agent : startedByOwner ? undefined : namedStarter
  // Input from outside the owner: any job made without the owner's signed-in session is outside ('agent') unless it is a queue run
  // the owner started; a caller may only tighten it (a label of its own, for example mail). What such a job proposes is quarantined.
  // The owner's own Run now (a signed-in session) and an owner-started queue run are not outside.
  const ownLabel = typeof b.outside === 'string' && /^[a-z0-9-]{1,32}$/.test(b.outside) ? b.outside : undefined
  // A clone on outside input passes its label on, whatever it asks for.
  const label = onOutsideInput(cloneJob?.outside) ? cloneJob!.outside : ownLabel
  if (b.outside !== undefined && !ownLabel) return no('outside must be a short channel label (lowercase letters, digits, dashes), for example mail', 400)
  if (ownLabel && READ_LABELS.includes(ownLabel)) return no(`outside cannot be '${ownLabel}': that label is the nightly read's own`, 400)
  if (b.kind !== undefined && !(typeof b.kind === 'string' && normalizeKind(b.kind))) return no(`kind must be one of ${WORK_KINDS.join(', ')}`, 400)
  let prompt = extra
  let card: { bot: string; id: string } | undefined
  let cardTask: BoardTask | undefined
  let cardBot: { dir: string; statuses: string[] } | undefined
  let memory: string[] = []
  try { memory = memoryOf(b.memory) } catch (e) { return no(e instanceof Error ? e.message : String(e), 400) }
  if (b.card !== undefined) {
    if (typeof b.card !== 'string' || !b.card.trim()) return no('card must be a card id', 400)
    // The card must be on a board the asking bot may write: its own.
    if (!askedBy) return no('a job from a card needs the asking agent: send {bot}', 400)
    const ref = await resolveBotRef(askedBy, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) }))
    if (!ref) return no(`no agent called '${askedBy}' on this computer; add one with: seeyourai agent add`, 404)
    const pick = await boardOf(ref).find(b.card)
    if ('error' in pick) return no(pick.error, 404)
    if (pick.idea) return no(`${pick.card.id} is an idea, not in the queue yet`, 400)
    card = { bot: ref.name, id: pick.card.id }
    cardTask = pick.card
    // Run now only starts work that is open and not waiting on the person: a Done card, or one assigned to them, is refused.
    if (parsed) {
      if (isDone(pick.card.status, pick.board.statuses)) return no(`${pick.card.id} is already done: move it back before running it again`, 409)
      if (pick.card.assignee.some(isHuman)) return no(`${pick.card.id} is assigned to you, it is waiting on you: assign it to the agent first`, 409)
    }
    cardBot = { dir: ref.dir, statuses: pick.board.statuses }
    // One that goes on has its card's words in its brief already, as the first job had them.
    if (!pickUp) prompt = cardBrief(pick.card, extra)
  }
  // Signed in, a person typed only the extra words: a card's text can be an agent's.
  if (!pickUp && answerHoldsSecret(!typed ? prompt : cardTask ? cardBrief(cardTask, '') : '')) return no(SECRET_NOT_SENT, 422)
  // (For one that goes on, only the new message is anyone's to check, and it was: job-pick-up-start.ts.)
  // What to build: the card's `repo:`, `ref:` and `model:` labels, where the caller did not say.
  let labelRepo = false
  let labelModel = false
  if (cardTask && !pickUp) {
    const { ok, ...w } = cardBuild(cardTask, b)
    if ('error' in w) return no(w.error, 400)
    // Run now sends what its box said the card builds: a card edited since is not started on words the owner did not see.
    const shown = b.shownBuild as Record<string, unknown> | undefined
    if (shown && (shown.repo !== w.repo || shown.ref !== w.ref || shown.model !== w.model)) return no('what the card says to build changed since you looked: reload the page, check and press again', 409)
    labelRepo = w.repo !== undefined
    labelModel = w.model !== undefined
    // A setup command is for a repo the owner named, never one a label did.
    if (labelRepo && b.setup !== undefined) return no('--setup needs --repo: a repo from the card\'s label gets no setup command', 400)
    // Nor web search, nor a host off the owner's list: both open a way out for what the job reads.
    if (labelRepo && b.web === true) return no('--web needs --repo: a repo from the card\'s label gets no web search. Name the repo with --repo to do that', 400)
    const hosts = validateAllowHosts(b.allowHosts)
    if (labelRepo && hosts.ok && hosts.hosts.length) {
      const listed = await loadAllowedHosts(homeOf(o))
      const extra = hosts.hosts.filter(h => !listed.includes(h))
      if (extra.length) return no(`--allow-host ${extra.join(', ')} needs --repo: a repo from the card's label gets only the hosts on the owner's allowed list. Name the repo with --repo to do that`, 400)
    }
    b = { ...b, ...w }
  }
  // The owner never said a repo that only a label names: such a job is the agent's own work, whoever started it.
  const outside = pickUp?.first.outside ?? (labelRepo ? label ?? OWNER_AGENT_OUTSIDE : outsideOf(ctx, !!grant, label))
  // What it needs: a card that asks for nothing reads its `tier:<id>` label; a queued one with no label is a Workhorse job
  // (its runner label, the Agent SDK, is Claude Code only and keeps that).
  let cardTierOnly = false
  if (cardTask && !pickUp && b.tier === undefined && b.model === undefined && b.harness === undefined) {
    const t = cardTier(cardTask) ?? (grant && cardRunner(cardTask) === null ? 'workhorse' : null)
    if (t) { b = { ...b, tier: t }; cardTierOnly = true }
  }
  // Where: what was asked, else the card's own choice (a label `on:<computer>`), else this computer.
  let worker = typeof b.on === 'string' ? b.on.trim().toLowerCase() : ''
  if (!worker && cardTask && !pickUp) worker = cardWorker(cardTask) ?? ''
  // What the job rules out (`--not`). A reviewer's comes with `helperOf`, from the job it reviews, and is not checked again.
  const ruled = pickUp ? { ok: true as const, not: pickUp.first.notOn ?? [] } : await notOnOf(o, b.not)
  if (!ruled.ok) return no(ruled.error, 400)
  b = { ...b, not: ruled.not }
  if (worker && ruledOut(ruled.not, normalizeComputerName(worker) ?? worker)) return no(`the job says ${notWords(ruled.not)}, and ${typeof b.on === 'string' && b.on.trim() ? '--on' : 'the card\'s on: label'} names it: leave one of the two out`, 400)
  // Still nothing said: the SERVER picks (workers/placement.ts): a connected worker with a free slot and the tool the job needs
  // (Claude Code unless told), the least busy first; this computer only when no worker can take it. Naming `on` still forces one.
  let placed: PlacedJob | undefined
  let localOk: LocalOk | undefined
  const vn = needsOf(b.needs)
  if (!vn.ok) return no(vn.error, 400)
  const needs = vn.needs
  const askedWhat = placementRequest(b)
  const agentDecl = await jobAgentDecl(o, askedBy)
  if (onApiKey(b, cardTask, agentDecl)) askedWhat.onKey = true
  // One of the owner's API keys may pay when the accounts are out: only where nobody chose how it is paid, and never for outside input.
  const keyBy = ownerCanPlaceApiKey && !helperOf ? 'owner' as const : 'agents' as const
  // The runner of a reviewer and a job that goes on from another is ours, not a choice: nobody chose when nobody did for that first job.
  const ours = !!helperOf?.payerOpen || !!pickUp?.first.mayKey
  // Never for a card of the queue: what its run may spend on a key is the owner's own number, and is for the cards that ask for one.
  const mayKey = !grant && !isCloudWorker(worker) && b.billing === undefined && !onOutsideInput(outside) && allowsApiKeyPlacement(ours ? { ...b, runner: undefined } : b, cardTask, agentDecl?.BOT_HARNESS)
  // One with hosts never gets a key (job-limit.ts mayHaveKey), so none is counted on for it.
  const keyPays = mayKey && !(Array.isArray(b.allowHosts) && b.allowHosts.length)
  if (keyPays) Object.assign(askedWhat, { mayKey: keyBy, mayWait: true as const })
  if (ownerCanPlaceApiKey && allowsApiKeyPlacement(b, cardTask, agentDecl?.BOT_HARNESS)) askedWhat.allowApiKey = true
  const tellPlanLimits = async (placement: Placement) => {
    if (!auto || !placement.planSkips?.length) return
    const home = homeOf(o)
    const log = o.log ?? ((line: string) => console.error(line))
    try {
      const agents = card ? [] : await botRefs(knownBots({ botsDir: o.botsDir, seeyouraiHome: home }))
      const agent = card && cardBot ? { name: card.bot, dir: cardBot.dir }
        : agents.find(r => r.name === (askedBy ?? startedBy)) ?? agents.find(r => r.name === config[LEAD_KEY]?.trim()) ?? agents[0]
      if (!agent) {
        log('auto mode: no agent has a main chat for the plan notice')
        return
      }
      const declared = await readFile(botEnvPath(botsDirOf(home), agent.name), 'utf8').then(parseEnvFile, () => undefined)
      const raw = declared ?? await readFile(join(agent.dir, 'config', 'bot.env'), 'utf8').then(parseEnvFile, () => undefined)
      await sendPlanNotices({
        home, agent: agent.name, placement, now: (o.now ?? Date.now)(), log,
        config: { ALERT_TIMEZONE: raw?.ALERT_TIMEZONE ?? config.ALERT_TIMEZONE },
        ...(card && cardBot ? { card: { ...card, dir: cardBot.dir } } : {}),
      })
    } catch (e) {
      log(`auto mode: plan notice failed: ${String(e)}`)
    }
  }
  if (!worker) {
    // A caller who may not run jobs on this computer is never placed on it (it would be refused after being picked).
    const noLocal = await localJobsRefusedWords(req, ctx, o, grant, clone, labelRepo)
    if (noLocal) askedWhat.localRefused = noLocal
    else localOk = (grant ? labelRepo : await agentsRunHere(ctx, o, clone)) ? 'trusted' : 'owner'
    const pk = await placeJob(o, askedWhat, config, askedBy)
    if (!pk.ok) {
      await tellPlanLimits(pk)
      return refusePlacement(pk)
    }
    placed = pk
  }
  const finish = async (result: Awaited<ReturnType<JobService['create']>>) =>
    result.ok
      ? Response.json({ job: (await withWorkerAway([jobView(result.job)], o))[0] }, { status: 201, ...nostore })
      : no(result.error, result.status)

  // A placement that keeps moving while it is prepared is retried a few times, never forever.
  for (let attempt = 0; ; attempt++) {
    if (attempt >= 4) return no('the placement kept changing while the job was prepared: try again', 409, { reason: 'no-placement' })
    const start = await prepareJobStart(req, ctx, o, {
      b, parsed, grant, clone, worker: placed?.computer ?? worker, placed, needs, askedBy, startedBy,
      startedByOwner, label, outside, prompt, timeoutSec, queueTimeoutSec, card, cardTask, cardBot, memory, cardTierOnly, labelRepo, labelModel, agentDecl, ...(keyPays ? { mayKey: keyBy } : {}), mayMove: !!placed || !!helperOf, helper: !!helperOf, goesOn: !!pickUp,
    })
    if (start instanceof Response) return start
    if (grant?.planFull && (start.harness ?? 'claude') === 'claude' && start.runner !== 'agent-sdk') {
      const why = await grant.planFull(start.worker)
      if (why) return no(why, 409, { reason: PLAN_FULL })
    }
    if (mayKey && start.runner === undefined && !start.billing && !isCloudWorker(start.worker) && (start.harness ?? 'claude') === 'claude') {
      // The spending cap holds the money; without the owner's word its turns are not cut to the default: on an account it would have had no end either.
      start.mayKey = { by: keyBy, ...jobLimits({ ...(cardTask ? { card: cardTask } : {}), ...(agentDecl ? { decl: agentDecl } : {}), owner: { maxTurns: CAP_MAX_TURNS, ...await readOwnerLimits(homeOf(o)) } }) }
    }
    if (localOk) start.localOk = localOk
    if (ruled.not.length) start.notOn = ruled.not
    if (helperOf) { const { parent, notOn, placed: why, payerOpen: _p, ...helper } = helperOf; Object.assign(start, { parent, helper, placed: placedWords(why), localOk: 'trusted' as const, asked: start.asked?.filter(a => a !== 'host'), ...(notOn?.length ? { notOn } : {}) }) }
    if (pickUp) { goesOn(start, pickUp.first, pickUp.start); if (pickUp.ownerDecides) start.ownerDecides = pickUp.ownerDecides }
    if (!auto) return finish(await o.jobs.create(start))
    if (start.buildPackage) {
      try { start.preparedPackage = await start.buildPackage(newJobId()) }
      catch (e) { return no(e instanceof Error ? e.message : String(e), 422) }
      delete start.buildPackage
    }
    const result = await serialAutoStart(o.jobs, async () => {
      let final = placed
      if (placed && askedWhat.tier) {
        const fresh = await placeJob(o, askedWhat, config.API_KEY_BUDGET?.trim() ? configOf(o) : config, askedBy)
        if (!fresh.ok) return { refusal: fresh }
        // A different route can change permissions, runner, and package contents. Prepare it outside the chain.
        if (fresh.computer !== placed.computer || fresh.harness !== placed.harness || fresh.model !== placed.model || fresh.tier !== placed.tier
          || fresh.runner !== placed.runner) {
          return { retry: fresh }
        }
        start.placed = placedWords(placedNote(fresh))
        final = fresh
      }
      return { created: await o.jobs.create(start), final }
    })
    if (result.refusal) {
      await tellPlanLimits(result.refusal)
      return refusePlacement(result.refusal)
    }
    if (result.created) {
      if (result.created.ok && result.final) await tellPlanLimits(result.final)
      return finish(result.created)
    }
    placed = result.retry
  }
}

/** Does an API key pay for it, before a computer is picked? The request, the card's label and the agent's "Runs on" can each say so. */
export function onApiKey(b: Record<string, unknown>, card: Parameters<typeof chooseRunner>[0]['card'], agent: Record<string, string> | undefined): boolean {
  const p = chooseRunner({ asked: isRunnerChoice(b.runner) ? b.runner : undefined, card, agentHarness: agent?.BOT_HARNESS })
  return p.ok && p.runner === 'agent-sdk'
}

/** What a job that goes on from `first` has of it besides its body: who it belongs to, and no cap looser than it had. */
function goesOn(start: JobStart, before: Job, from: GoesOnFrom | undefined): void {
  // The cap of a key that the system chose was that run's alone.
  const first = offKey(before)
  const least = (a: number | undefined, b: number | undefined) => (a === undefined || b === undefined ? a ?? b : Math.min(a, b))
  start.continues = first.id
  if (from) start.start = from
  for (const k of ['startedBy', 'startedByOwner', 'tier'] as const) delete start[k]
  if (first.startedBy) start.startedBy = first.startedBy
  if (first.startedByOwner) start.startedByOwner = true
  if (first.tier) start.tier = first.tier
  start.asked = first.asked ?? (namedComputer(first) ? ['host'] : [])
  const usd = least(first.maxBudgetUsd, start.maxBudgetUsd)
  const turns = least(first.maxTurns, start.maxTurns)
  if (usd !== undefined) start.maxBudgetUsd = usd
  if (turns !== undefined) start.maxTurns = turns
}

async function prepareJobStart(req: Request, ctx: RouteCtx, o: JobRouteOpts, p: {
  b: Record<string, unknown>
  parsed: CreateJobOpts['parsed']
  grant: CreateJobOpts['grant']
  clone: CreateJobOpts['clone']
  worker: string
  placed: PlacedJob | undefined
  needs: JobNeed[]
  askedBy: string | undefined
  startedBy: string | undefined
  startedByOwner: boolean
  label: string | undefined
  outside: string | undefined
  prompt: string
  timeoutSec: number
  queueTimeoutSec: number | undefined
  card: { bot: string; id: string } | undefined
  cardTask: BoardTask | undefined
  cardBot: { dir: string; statuses: string[] } | undefined
  memory: string[]
  cardTierOnly: boolean
  labelRepo: boolean
  labelModel: boolean
  agentDecl: Record<string, string> | undefined
  /** Nobody named its computer, so its package names none. */
  mayMove: boolean
  /** Who started it, when one of the owner's API keys may pay for it. */
  mayKey?: 'owner' | 'agents'
  helper: boolean
  goesOn: boolean
}): Promise<JobStart | Response> {
  const { b, parsed, grant, clone, placed, needs, askedBy, startedBy, startedByOwner, label, outside, prompt,
    timeoutSec, queueTimeoutSec, card, cardTask, cardBot, memory, cardTierOnly, labelRepo, labelModel, agentDecl } = p
  let { worker } = p
  if (worker === 'local' || worker === 'this') worker = LOCAL_WORKER
  const accounts = isCloudWorker(worker) ? await loadCloudAccounts(authDir(o.seeyouraiHome)) : []
  if (!accounts) return no(`${CLOUD_REFUSAL} No job was started`, 503)
  const cloud = accounts.find(a => cloudWorkerName(a.name) === worker)
  if (isCloudWorker(worker) && !cloud) return no(`no Claude cloud account is called '${worker.slice(0, 60)}' (seeyourai worker cloud list)`, 404)
  if (!cloud && !WORKER_NAME_RE.test(worker)) return no('which worker? send {on: <name>}, or leave it out and the dashboard picks one', 400)
  // A computer named outright must still have what the job needs (the placement only ever picks one that has it).
  if (needs.length && !placed) {
    const c = (await placementCandidates(o)).find(x => x.computer === worker)
    const lack = missingNeeds(c ?? {}, needs)
    if (lack.length) return no(`${worker === LOCAL_WORKER ? 'this computer' : worker} does not report ${lack.map(n => NEED_WORDS[n]).join(' or ')}, and the job needs it, so it was not started: ${lack.map(n => NEED_FIX[n]).join('; ')}, or leave out --on and a computer that has it is picked`, 409, { reason: 'no-placement' })
  }
  // A job on this computer is a shell here, with the owner's own git credentials: the owner's hand
  // only. A bot on loopback, a no-terminal or limited device are refused (the network alone, sign-in off, is not a session and is refused here too);
  // jobs for other workers keep the full-access rule above.
  // On a computer the owner marked trusted, the owner's own agents may start jobs here too (a full-access caller on this
  // computer: an agent on loopback). A limited or No Terminal device is still refused, and the Terminal switch still applies.
  if (worker === LOCAL_WORKER) {
    const refused = await localJobsRefusal(req, ctx, o, grant, clone, labelRepo)
    if (refused) return refused
  }
  let repo: string | undefined
  if (b.repo !== undefined) {
    if (typeof b.repo !== 'string') return no('repo must be a URL string', 400)
    const vr = validateRepoUrl(b.repo)
    if (!vr.ok) return no(vr.error, 400)
    repo = vr.url
  }
  let ref: string | undefined
  if (b.ref !== undefined) {
    if (typeof b.ref !== 'string') return no('ref must be a branch, tag, or commit', 400)
    if (!repo) return no('--ref requires --repo', 400)
    const vf = validateRepoRef(b.ref)
    if (!vf.ok) return no(vf.error, 400)
    ref = vf.ref
  }
  if (b.withMain !== undefined && typeof b.withMain !== 'boolean') return no('withMain must be true or false', 400)
  if (b.withMain && !ref) return no('--with-main needs --repo and --ref: the branch main is merged into', 400)
  const va = validateAllowHosts(b.allowHosts)
  if (!va.ok) return no(va.error, 400)
  const allowHosts = va.hosts
  let harness: JobHarness | undefined
  if (b.harness !== undefined) {
    if (typeof b.harness !== 'string') return no('harness must be a string', 400)
    const h = normalizeJobHarness(b.harness)
    if (!h) return no(`unknown harness '${b.harness}' (${JOB_HARNESSES.join(', ')})`, 400)
    harness = h
  }
  // A tool the placement chose (a model that only one tool lists) stands as if it was asked for.
  if (placed && !harness && placed.harness !== 'claude') harness = placed.harness
  // The primary supports only jobs that use Claude Code's sandbox and private-path rules.
  if (worker === LOCAL_WORKER && harness && !LOCAL_HARNESSES.includes(harness)) {
    return no(`jobs on this computer run with ${LOCAL_HARNESSES.join(' or ')} only: use a worker computer for ${harness}`, 400)
  }
  // Those same harnesses run commands without asking (bypass flags) on the worker: below a signed-in Full device
  // (No Terminal, Chat) they are refused, as the shell is; a caller that is no session (loopback, the network alone with sign-in off) is not asked, as before. A queue run (grant) is the owner's.
  if (!grant && harness && !LOCAL_HARNESSES.includes(harness)) {
    const full = requireFullScope(ctx)
    if (full) return full
  }
  let model: string | undefined
  if (b.model !== undefined) {
    if (typeof b.model !== 'string') return no('model must be a string', 400)
    const vm = validateJobModel(b.model)
    if (!vm.ok) return no(vm.error, 400)
    model = vm.model
  }
  // A tier stands for a model of the tool that runs the job. Asking for both is allowed only for Local, which names no model of its own.
  let tier: string | undefined
  if (b.tier !== undefined) {
    if (typeof b.tier !== 'string') return no('tier must be a string', 400)
    const routes = tierRoutesOf(o)
    // Placed: the route the placement chose. Not placed (a worker was named): the first route this tier has for the tool asked, else Claude Code's.
    const rt = placed?.tier ? { ok: true as const, tier: parseTier(b.tier) ?? placed.tier, harness: placed.harness, model: placed.model } : resolveTier(b.tier, harness, undefined, routes)
    if (!rt.ok) return no(rt.error, 400)
    if (model && rt.model) return no('ask for a tier or a model, not both', 400)
    tier = rt.tier
    harness ??= rt.harness === 'claude' ? undefined : rt.harness
    if (rt.model) model = rt.model
    // A harness the tier implied (Local = Ollama) meets the same checks as one asked for by name.
    if (harness && !LOCAL_HARNESSES.includes(harness)) {
      if (worker === LOCAL_WORKER) return no(`jobs on this computer run with ${LOCAL_HARNESSES.join(' or ')} only: use a worker computer for ${harness}`, 400)
      if (!grant) { const full = requireFullScope(ctx); if (full) return full }
    }
  }
  // A repo is untrusted content: its job needs a tool that runs it in a sandbox. Codex and Antigravity jobs run with theirs off.
  if (repo && harness && !REPO_HARNESSES.includes(harness)) return no(repoHarnessRefusal(harness), 400, { reason: 'unsandboxed-harness' })
  // Network hosts: only for the tools whose sandbox is the one that carries them, never for a job on outside input,
  // and a host off the install-wide list needs the owner's signed-in session (an agent may ask only for listed ones).
  if (allowHosts.length) {
    const h = harness ?? 'claude'
    if (h !== 'claude' && h !== 'ollama') return no(`--allow-host works for Claude Code and Ollama jobs only; ${h} runs under its own sandbox and would ignore it`, 400)
    if (label) return no('a job on outside input (an outside label) cannot be given network hosts', 403)
    const listed = await loadAllowedHosts(homeOf(o))
    const extra = allowHosts.filter(x => !listed.includes(x))
    if (extra.length && ownerSessionRefusal(ctx) !== null) return no(`only the owner's signed-in session may allow ${extra.join(', ')} (on the owner's allowed list: ${listed.length ? listed.join(', ') : 'none'}). Ask the owner to add it to the allowed hosts list in the signed-in dashboard, or to run the job themselves`, 403, { reason: 'owner-only' })
  }
  // A setup command (`--setup`) runs on the worker with network, before the agent: the owner's signed-in session only, for a
  // repo on the list of repos trusted to install (workers/setup-phase.ts). A repo's own .seeyourai/job.json needs no flag.
  let setupRun: string | undefined
  if (b.setup !== undefined) {
    const why = setupRunProblem(b.setup)
    if (why) return no(`setup ${why}`, 400)
    if (!repo) return no('--setup needs --repo: setup runs in the repo checkout', 400)
    if (label) return no('a job on outside input (an outside label) cannot be given a setup command', 403)
    if (ownerSessionRefusal(ctx) !== null) return no('only the owner\'s signed-in session may give a job a setup command (--setup): it runs on the worker with network. Ask the owner to run the job, or put the command in the repo\'s .seeyourai/job.json', 403, { reason: 'owner-only' })
    // (A job on outside input never reaches here: refused above.)
    if (!await jobTrustedThere(homeOf(o), { worker, ...(outside ? { outside } : {}) }) && !trustedForSetup(await loadTrustedRepos(homeOf(o)), repo)) return no(`${repo} is not on the list of repos trusted to install (over https or ssh), so no setup runs for it. Add it first: seeyourai job repos allow <url> (or Computers, "Repos trusted to install", signed in)`, 409, { reason: 'not-trusted' })
    setupRun = b.setup as string
  }
  // A tool named (or implied) with no credit left on the computer it would run on: fail now with the meter's reason, not after a start.
  if (harness && !placed) {
    const c = (await placementCandidates(o)).find(x => x.computer === worker)
    // A job on an API key uses none of the accounts.
    // Nor does one that a key of the owner's list can pay for there, now or later: it waits for the first that is back.
    const keyed = harness === 'claude' && p.mayKey !== undefined && (await keysThere(o, p.mayKey)).has(worker)
    if (harness === 'claude' && !keyed && !onApiKey(b, cardTask, agentDecl) && c?.claudeOff) return no(`${worker === LOCAL_WORKER ? 'this computer' : worker} takes no Claude Code jobs: ${ALL_ACCOUNTS_OFF}. Switch one on, on that computer's page`, 409, { reason: 'accounts-off' })
    const why = keyed || (harness === 'claude' && onApiKey(b, cardTask, agentDecl)) ? undefined : c?.outOfCredit?.[harness]
    if (why) return no(`${HARNESS_NAMES[harness]} on ${worker === LOCAL_WORKER ? 'this computer' : worker} has no credit left (${why}): pick another tool or computer, or wait for it`, 409, { reason: 'out-of-credit' })
  }
  // The runner: what was asked, the card's label, the agent's "Runs on", auto placement, then Claude Code.
  let asked: RunnerChoice | undefined
  if (b.runner !== undefined) {
    if (!isRunnerChoice(b.runner)) return no(`runner must be one of ${RUNNER_CHOICES.join(', ')}`, 400)
    asked = b.runner
  }
  // An Ollama job uses the Claude Code binary with the worker's local model.
  const agentHarness = harness === 'ollama' ? undefined : agentDecl?.BOT_HARNESS
  const pick = chooseRunner({ asked, card: cardTask, agentHarness, placed: placed?.runner })
  if (!pick.ok) return no(pick.error, 400)
  // Web search (`--web`): the owner's say only, as a setup command is. It runs on Anthropic's side (no network is opened on the
  // worker), but what the job reads could go out in a search, and what comes back is outside input. Claude Code by `claude -p` only.
  // WebFetch is never given (Claude Code fetches the page from the worker, which could reach this computer or the LAN).
  if (b.webFetch !== undefined && b.webFetch !== false) return no('web fetch (--web-fetch) is not available yet: Claude Code fetches each page from the worker itself, outside the job\'s sandbox, so it could reach this computer, the LAN or the tailnet. Use --web (web search, which runs on Anthropic\'s side), or --allow-host for the hosts the job must reach', 400, { reason: 'web-fetch-off' })
  if (b.web !== undefined && typeof b.web !== 'boolean') return no('web must be true or false', 400)
  const web = b.web === true
  if (web) {
    if (harness && harness !== 'claude') return no(`--web works for Claude Code jobs only: web search is a tool of Anthropic's API, and ${HARNESS_NAMES[harness]} would not have it`, 400)
    if (label) return no('a job on outside input (an outside label) cannot be given web search', 403)
    if (ownerSessionRefusal(ctx) !== null) return no('only the owner\'s signed-in session may give a job web search (--web). Ask the owner to run the job with --web, or to do the web part for you. No job was started', 403, { reason: 'owner-only' })
  }
  // An API key pays for this job. Who is asking is self-declared for an agent (`bot`), so only the owner's own signed-in
  // session may start one: an agent cannot bill its own key, another agent's, or this computer's jobs key by asking.
  if (pick.runner === 'agent-sdk' && ownerSessionRefusal(ctx) !== null) return no('a job billed to an API key can only be started from the owner\'s signed-in session (the Run now button, or the dashboard): an agent cannot start one. An agent whose Runs on is the Agent SDK must send runner: claude-code to start its own jobs', 403)
  if (pick.runner === 'agent-sdk' && harness && harness !== 'claude') return no(`the Agent SDK runner runs Claude Code jobs only, not ${harness}`, 400)
  if (pick.runner === 'agent-sdk' && web) return no('--web is not available with the Agent SDK runner: run the job with runner claude-code', 400)
  let billing: JobBilling | undefined
  if (b.billing !== undefined) {
    if (typeof b.billing !== 'string' || !(JOB_BILLINGS as readonly string[]).includes(b.billing)) return no(`billing must be one of ${JOB_BILLINGS.join(', ')}`, 400)
    billing = b.billing as JobBilling
  }
  let routineModel: string | undefined
  if (cloud) {
    const got = cloudStartCheck(cloud, {
      repo, harness, model: b.model !== undefined && !labelModel ? model : undefined, tierModel: b.tier !== undefined && !cardTierOnly ? model ?? tier : undefined,
      setup: setupRun !== undefined, web, hosts: allowHosts.length > 0, withMain: b.withMain === true, memory: memory.length > 0,
      apiKey: pick.runner === 'agent-sdk' || billing === 'api-key', outside: onOutsideInput(outside), helper: p.helper, goesOn: p.goesOn, owner: ownerSessionRefusal(ctx) === null,
    })
    if (!got.ok) return no(got.error, 400, { reason: 'cloud' })
    routineModel = got.routine.model
    harness = undefined
    model = routineModel
    tier = undefined
  }
  // The agent package: instructions, skills, card, MCP list and chosen notes of the asking bot. A job
  // with a repo gets it too (read-only, outside the checkout: nothing of it can be committed). One run
  // by another harness than Claude Code or Ollama goes without one; asking for notes for such a job
  // is refused rather than dropped.
  const packable = !cloud && (!harness || harness === 'claude' || harness === 'ollama')
  if (!packable && memory.length) return no('--memory needs a job run by Claude Code or Ollama', 400)
  const agentRef = askedBy && packable ? await resolveBotRef(askedBy, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) })) : null
  if (!agentRef && memory.length) return no('--memory needs the asking agent: send {bot}', 400)
  const buildPackage = agentRef
    ? async (jobId: string) => (o.buildPackage ?? buildAgentPackage)({ id: agentRef.name, name: agentRef.name, dir: agentRef.dir }, cardTask, memory, { jobId, brief: prompt, ...(await relatedCardsOf(agentRef.dir, agentRef.name, prompt, cardTask ? [cardTask.id] : [])), now: (o.now ?? Date.now)(), queueWaitMs: queueWaitMs({ queueTimeoutSec }), sharedMemoryDir: join(dirname(agentRef.dir), 'shared', 'memory'), worker, ...(p.mayMove ? { mayMove: true } : {}), primary: primaryName(), tools: JOB_TOOL_NAMES, ...(repo ? { repo: true } : {}), ...(web ? { web: true } : {}), ...(typeof b.state === 'string' && b.state.trim() ? { state: b.state } : {}), messages: await gatherRecentMessages(homeOf(o), agentRef.name, { now: (o.now ?? Date.now)() }) })
    : undefined
  // An API-key job the owner pressed Run now on: refused if its caps are now higher than the ones the page showed.
  const limits = pick.runner === 'agent-sdk' ? jobLimits({ ...(cardTask ? { card: cardTask } : {}), ...(agentDecl ? { decl: agentDecl } : {}), owner: await readOwnerLimits(homeOf(o)) }) : undefined
  if (limits && ((typeof b.shownBudgetUsd === 'number' && limits.maxBudgetUsd > b.shownBudgetUsd) || (typeof b.shownTurns === 'number' && limits.maxTurns > b.shownTurns))) {
    return no('the limits changed since you looked, check and press again', 409)
  }
  // A queue run's budget is held to the same caps (the owner's ceilings included): one source of truth.
  if (grant && limits && grant.remainingUsd !== undefined && limits.maxBudgetUsd > grant.remainingUsd + 0.005) {
    return no(`its API-key cap ($${limits.maxBudgetUsd.toFixed(2)}) does not fit in what is left of the queue's budget ($${grant.remainingUsd.toFixed(2)})`, 409)
  }
  return {
    worker, prompt,
    // A cloud session is slow to start and may wait at a start limit: the longest time, unless one was asked.
    timeoutSec: cloud && typeof b.timeoutSec !== 'number' ? MAX_TIMEOUT_S : timeoutSec,
    ...(queueTimeoutSec !== undefined ? { queueTimeoutSec } : {}),
    ...(buildPackage ? { buildPackage } : {}),
    ...(placed?.runner === 'agent-sdk' ? { billing: 'api-key' as const } : billing ? { billing } : {}),
    ...(limits ? { runner: 'agent-sdk' as const, ...limits } : {}),
    ...(repo ? { repo } : {}),
    ...(ref ? { ref } : {}),
    ...(b.withMain === true ? { withMain: true as const } : {}),
    ...(allowHosts.length ? { allowHosts } : {}),
    ...(setupRun ? { setupRun } : {}),
    ...(web ? { web: true } : {}),
    ...(needs.length ? { needs } : {}),
    ...(harness ? { harness } : {}),
    ...(model ? { model } : {}),
    ...(tier ? { tier } : {}),
    // Stored without the worker's age ("last seen 3m ago"): that is only true the moment it was placed.
    ...(placed ? { placed: placedWords(placedNote(placed)) } : {}),
    asked: [...(typeof b.on === 'string' && b.on.trim() ? ['host'] : cardTask && cardWorker(cardTask) ? ['host (card label)'] : []), ...(b.tier !== undefined && !cardTierOnly ? ['tier'] : []), ...(b.model !== undefined && !labelModel ? ['model'] : []), ...(b.harness !== undefined ? ['tool'] : []), ...(askedBy ? ['brain'] : [])],
    ...(askedBy ? { askedBy } : {}),
    ...(startedBy ? { startedBy } : {}),
    ...(startedByOwner ? { startedByOwner: true } : {}),
    ...(clone ? { startedByClone: clone.id, ...(clone.job ? { parent: clone.job } : {}) } : {}),
    ...(outside ? { outside } : {}),
    ...(card ? { card } : {}),
    // The kind of work, kept on the job: what was asked (--kind), else the card's own, else none.
    ...((normalizeKind(typeof b.kind === 'string' ? b.kind : null) ?? kindOfLabels(cardTask?.labels)) ? { workKind: (normalizeKind(typeof b.kind === 'string' ? b.kind : null) ?? kindOfLabels(cardTask?.labels))! } : {}),
    ...(grant ? { queue: grant.queue } : {}),
    // The card is In Progress while its job is open: moved inside the jobs chain, right after the job is saved, so the
    // board says so before anything can end the job.
    ...(parsed && card && cardBot ? { afterCreate: () => startCard(cardBot, card, ctx, o) } : {}),
  }
}

/** Move the card to In Progress, as the person when they pressed Run now. A card already there, or a board with no such lane, stays. */
async function startCard(b: { dir: string; statuses: string[] }, card: { bot: string; id: string }, ctx: RouteCtx, o: JobRouteOpts): Promise<void> {
  const lane = inProgressLane(b.statuses)
  if (!lane) return
  try {
    const now = new Date((o.now ?? Date.now)())
    const tb = boardOf({ dir: b.dir, name: card.bot })
    const board = await tb.read()
    if (board.tasks.find(t => t.id === card.id)?.status === lane) return
    await tb.change({ action: 'move', id: card.id, status: lane, why: 'Run now' }, { now, who: isOwnerSession(ctx) ? HUMAN : 'Run now', by: isOwnerSession(ctx) ? 'person' : 'bot' })
  } catch (e) {
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: jobs: could not move ${card.id} to ${lane}: ${e instanceof Error ? e.message : String(e)}`)
  }
}

export function memoryOf(raw: unknown): string[] {
  if (raw === undefined) return []
  if (typeof raw === 'string') return parseMemoryList(raw)
  if (Array.isArray(raw) && raw.every(x => typeof x === 'string')) return parseMemoryList(raw.join(','))
  throw new PackageError('memory must be a list of note names')
}
