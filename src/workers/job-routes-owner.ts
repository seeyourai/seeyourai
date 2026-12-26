// This computer's side of the job routes, /api/jobs and /api/workers: what the owner and this computer's own agents call.

import { isKeepTailscale } from '../keep-tailscale/view.ts'
import { claudeSignInDoor } from './claude-sign-in-door.ts'
import { weekByWorker } from './job-week.ts'
import { hasLegacyPrimary } from './worker-primary.ts'
import { authDir, fromThisComputer, isFullSession, isOwnerSession, localTailnet, ownerSessionRefusal, requireFreshProof, requireFull, requireOwner, requireOwnerSession, type RouteCtx } from '../access/index.ts'
import { hiddenFrom, hostClosedTo } from '../host/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { dirname, join } from 'node:path'
import { assets } from '../lib/core/assets.ts'
import { repoVersion } from '../lib/core/release-version.ts'
import { suggestWorkerNames } from './worker-name.ts'
import { approvalFor, approveWorker, declineRequest, loadApprovals, openRequests, otherAccountWords, revokeApproval } from './worker-approvals.ts'
import { resolveBotRef } from '../agents/index.ts'
import { open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { readOwnerLimits } from './job-limits.ts'
import { agentAllowsJobsFrom, findJobApiKey } from './job-key.ts'
import { chooseRunner, isRunnerChoice, jobLimits, RUNNER_CHOICES } from './job-runner.ts'
import { boardOf } from '../board/index.ts'
import { cardBuild } from './card-build.ts'
import { cardTier, cardWorker } from './card-where.ts'
import { relatedCardsOf } from './package-cards.ts'
import { gatherRecentMessages } from './recent-messages.ts'
import { buildAgentPackage, JOB_TOOL_NAMES, packageView, PackageError, type BuiltPackage } from '../link/agent-package.ts'
import type { BoardTask } from '../lib/core/board-model.ts'
import { loadAllowedHosts, saveAllowedHosts, validateAllowHosts } from './allow-hosts.ts'
import { loadTrustedRepos, saveTrustedRepos, validateTrustedRepos } from './trusted-repos.ts'
import { checkLandingFile, LAND_LIMITS, landingEntry, loadLandings, samePair, saveLandings } from './job-landing.ts'
import { forgetWorkerSteward } from './steward-hub.ts'
import { forgetBusyHistory } from './busy-history.ts'
import type { BusyAnswer } from './busy-view.ts'
import { computerTrustedFor, forgetTrustedComputer, saveTrustedComputers, trustedComputersNow, validateTrustedComputers } from './trusted-computers.ts'
import { readAutoMode } from './model-tiers.ts'
import { loadGlobalConfig } from '../lib/core/global-config.ts'
import { typedMessage } from './instance.ts'
import { answerHoldsSecret, SECRET_NOT_SENT } from './secret-ask.ts'
import { isFinal, type Job, JOB_ID_RE, takesSlot } from './job-store.ts'
import { TOOL_CALL_ID_RE, type TerminalPage } from './job-terminal-view.ts'
import { selfCheckWords } from './worker-self-check.ts'
import { planMeterAt } from '../plan/index.ts'
import { autoUpdateWords, readAutoUpdateState, setWorkerAutoUpdate, workerAutoUpdateOn } from './worker-auto-update.ts'
import { commandErrorWords } from './worker-command-words.ts'
import { jobUsageReport } from './job-usage.ts'
import { overviewRoute } from './job-overview-route.ts'
import { isCommandFinal, WORKER_CMD_ID_RE, type WorkerCommandService, publicWorkerCommand } from './worker-commands.ts'
import type { CloneCaller } from './job-caller.ts'
import { loadLocalJobs, LOCAL_WORKER, MAX_LOCAL_AT_ONCE, MAX_SHARE_PCT, MIN_SHARE_PCT, saveLocalJobs } from './local-jobs.ts'
import type { LocalJobsStatus } from './local-jobs-service.ts'
import { isCloudWorker, localShareWords, offWords } from '../lib/core/local-worker.ts'
import {
  capacityWords, cancelInvite, setWorkerTakesJobs, countLegacyWorkers, loadWorkers, MAX_WORKER_SLOTS, revokeWorker, setWorkerAutoRoute, setWorkerCapacity, WORKER_NAME_RE, workerCapacity, workerSlots,
} from './worker-tokens.ts'
import { runningOn } from './switched-off.ts'
import { fetchJobBundle, jobBundlePath } from './job-bundle.ts'
import { jobOutputPath, servedType, shownKind } from './job-outputs.ts'
import { contentDisposition, parseRange } from '../lib/core/http-file.ts'
import { inviteWorker } from './worker-invite.ts'
import { askedByOwner, brainChangeRoutes } from '../brain-care/app.ts'
import { isBrainChangePath } from '../brain-care/index.ts'
import { homeOf, knownBots } from '../commands/route-kit.ts'
import { cloudRows, sessionRefusal } from './cloud/index.ts'
import { cloudRoutes } from './cloud/routes.ts'
import { cloudLabelsPart, JobRouteOpts, body, configOf, jobView, primaryName, requireOwnerTerminal, steerer, waitOf, withWorkerAway } from './job-route-kit.ts'
import { isFirstInLine, pickable, pickUpCommand } from './job-lines.ts'
import { lostLine, planHolds } from './lost-words.ts'
import { pickUp } from './job-pick-up-start.ts'
import { allowsApiKeyPlacement, createJob, jobAgentDecl, localJobsRefusedWords, memoryOf, onApiKey } from './job-start.ts'
import { keysThere, notOnOf, placeJob, placementCandidates, placementRequest } from './job-placement.ts'
import { notWords, ruledOut } from './placement.ts'
import { unreachableFrom } from './repo-access.ts'
import { workerAway } from './worker-away.ts'
import { terminalDoor, terminalState } from './terminal-door.ts'
import { aboutOf } from '../harness/which.ts'
import { slotsAskRoutes } from './slots-ask.ts'
import { parseAccountChange } from '../ai-setup/validate.ts'

const cloudPlace = (o: JobRouteOpts) => ({ home: homeOf(o), authFolder: authDir(o.seeyouraiHome) })

export async function primarySide(req: Request, url: URL, ctx: RouteCtx, o: JobRouteOpts, clone?: CloneCaller): Promise<Response | null> {
  const denied = requireFull(ctx.access)
  if (denied) return denied
  if (ctx.via === 'host') return no('not for another computer', 403)
  const p = url.pathname
  const aDir = authDir(o.seeyouraiHome)
  // The Steward's own jobs are as closed as the Steward: not listed for a caller it never answers, and not found by their id.
  const hidden = hiddenFrom(ctx, homeOf(o))
  const hiddenJob = (j: Job) => hidden(j.agent) || hidden(j.startedBy) || hidden(j.card?.bot)

  if (isBrainChangePath(p)) return brainChangeRoutes(req, url, ctx, { ...(o.botsDir ? { botsDir: o.botsDir } : {}), ...(o.seeyouraiHome ? { seeyouraiHome: o.seeyouraiHome } : {}), jobs: o.jobs, ...(o.now ? { now: o.now } : {}), ...(o.brainGit ? { brainGit: o.brainGit } : {}), ...(o.log ? { log: o.log } : {}), ...(o.fromInstance ? { fromInstance: o.fromInstance } : {}) })

  if (p === '/api/workers') {
    if (req.method !== 'GET') return no('GET only', 405)
    const f = await loadWorkers(aDir)
    const open = await o.jobs.list()
    const auto = await readAutoUpdateState(homeOf(o))
    const approvals = await loadApprovals(aDir)
    const cut = await unreachableFrom(homeOf(o), (o.now ?? Date.now)())
    const now = (o.now ?? Date.now)()
    const awakeSince = o.jobs.awakeSince()
    // Could a job go anywhere else? This computer's own runner, or another worker that is heard from and takes unplaced jobs.
    const local = await loadLocalJobs(homeOf(o))
    const takers = new Set(local.enabled && local.autoRoute !== false ? [LOCAL_WORKER] : [])
    for (const w of f.workers) if (w.autoRoute !== false && !w.off && (await o.workerCommands?.cachedInfo(w.name, w.tokenHash))?.connected) takers.add(w.name)
    const workers = await Promise.all(f.workers.map(async w => {
      const a = auto[w.name]?.enrollment === w.tokenHash ? auto[w.name] : undefined
      const cached = o.workerCommands ? await o.workerCommands.cachedInfo(w.name, w.tokenHash) : { info: null, lastSeen: null, connected: false }
      const trusted = isOwnerSession(ctx) && await computerTrustedFor(homeOf(o), w.name, w.tokenHash)
      // Owner only: a worker gone silent, and what is stuck on it (worker-away.ts). Not for a computer hidden here.
      const away = isOwnerSession(ctx) && o.workerCommands && !o.hidden?.({ name: w.name })
        ? workerAway({ worker: w.name, jobs: open, connected: cached.connected, lastSeen: cached.lastSeen, awakeSince, elsewhere: [...takers].some(t => t !== w.name), online: o.tailnetOnline?.(w.nodeId), info: cached.info, now })
        : null
      return {
        ...(away ? { away } : {}),
        name: w.name,
        // Owner only: the machine's stable tailnet id, how the Computers page knows a worker is a computer it already lists.
        ...(isOwnerSession(ctx) ? { nodeId: w.nodeId } : {}),
        // Owner only: a worker on another person's Tailscale account, approved by the owner (workers/worker-approvals.ts).
        ...(isOwnerSession(ctx) && approvalFor(approvals, { kind: 'tailscale-node', nodeId: w.nodeId }, w.name)
          ? { otherAccount: { login: approvalFor(approvals, { kind: 'tailscale-node', nodeId: w.nodeId }, w.name)!.login } } : {}),
        createdAt: w.createdAt,
        job: open.find(j => j.worker === w.name && (j.status === 'claimed' || j.status === 'running'))?.id ?? null,
        slots: workerSlots(w),
        capacity: workerCapacity(w),
        capacityText: capacityWords(workerCapacity(w)),
        autoRoute: w.autoRoute !== false,
        // Switched off for jobs, and how many still run there.
        ...(w.off ? { off: true as const, running: runningOn(open, w.name) } : {}),
        busy: open.filter(j => j.worker === w.name && takesSlot(j)).length,
        connected: cached.connected,
        // The owner's terminal there: since when one is open (every device that sees this page, so anybody can end it), and for the owner whether one can be opened, and as whom.
        terminal: {
          since: o.terminals?.on(w.name)?.since ?? null,
          ...(o.terminals?.on(w.name)?.kind === 'steward' ? { open: 'steward' as const } : {}),
          ...(isOwnerSession(ctx) ? { state: terminalState(cached.info, cached.connected, trusted), steward: terminalState(cached.info, cached.connected, trusted, 'steward'), ...(cached.info?.terminal ? { user: cached.info.terminal.user } : {}) } : {}),
        },
        lastSeen: cached.lastSeen,
        ...(cut.has(w.name) ? { unreachable: cut.get(w.name) } : {}),
        info: isOwnerSession(ctx) ? cached.info : null,
        // Owner only, as info is: its CPU and memory over the last 5 minutes.
        ...(isOwnerSession(ctx) && cached.connected && o.busy?.now(w.name) ? { busyNow: o.busy.now(w.name) } : {}),
        // Owner only: it names releases, as info does.
        selfCheck: isOwnerSession(ctx) && cached.info?.selfCheck ? { status: cached.info.selfCheck.status, text: selfCheckWords(cached.info.selfCheck) } : null,
        autoUpdate: a && isOwnerSession(ctx) ? { status: a.status, target: a.target, at: a.at, text: autoUpdateWords(a, (e, detail) => commandErrorWords(e, w.name, detail)) } : null,
      }
    }))
    return Response.json({
      isOwner: isOwnerSession(ctx),
      // This computer's own, for its row on the Computers page.
      ...(isOwnerSession(ctx) && o.busy?.now(LOCAL_WORKER) ? { busyHere: o.busy.now(LOCAL_WORKER) } : {}),
      autoUpdate: workerAutoUpdateOn(loadGlobalConfig(homeOf(o))),
      legacyWorkers: await countLegacyWorkers(aDir),
      workers,
      // The Claude cloud accounts, as computers: how many jobs run and the limit for everyone, the repos and the sessions to clear for the owner.
      ...await cloudRows(cloudPlace(o), open, isOwnerSession(ctx)),
      invites: f.invites.filter(i => i.expiresAt > (o.now ?? Date.now)()).map(i => ({ name: i.name, expiresAt: i.expiresAt })),
      // Owner only: computers on another person's Tailscale account waiting for the owner's approval to join.
      ...(isOwnerSession(ctx) ? { requests: openRequests(approvals, (o.now ?? Date.now)()).map(r => ({ name: r.name, nodeId: r.identity.nodeId, machine: r.machine, login: r.login, requestedAt: r.requestedAt })) } : {}),
    }, nostore)
  }
  const cloud = await cloudRoutes(req, url, ctx, { home: homeOf(o), authFolder: aDir, ...o.cloud, now: (o.now ?? Date.now)(), log: o.log ?? ((l: string) => console.error(l)), sweep: () => o.jobs.sweepAll() })
  if (cloud) return cloud
  if (p === '/api/workers/candidates') {
    // The owner's own tailnet computers that are not workers yet, by the name Tailscale gives them: what Add worker offers as the name.
    if (req.method !== 'GET') return no('GET only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const st = await (o.tailnet ?? localTailnet).status().catch(() => null)
    return Response.json({ names: suggestWorkerNames(st, (await loadWorkers(aDir)).workers) }, nostore)
  }
  if (p === '/api/workers/invite') {
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    if (!o.workerEndpoint) return no('this computer does not serve workers (no worker port)', 409)
    const b = await body(req)
    const r = await inviteWorker({ authDirPath: aDir, name: typeof b?.name === 'string' ? b.name : '', endpoint: o.workerEndpoint, now: (o.now ?? Date.now)() })
    if (!r.ok) return no(r.error, 409, r.reason ? { reason: r.reason } : undefined)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: WORKER INVITE for '${r.name}' made by the owner from ${ctx.peerIp ?? 'this computer'}, until ${new Date(r.expiresAt).toISOString()}`)
    return Response.json({ ...r, version: assets().build()?.version ?? repoVersion(assets().root()).version }, nostore)
  }
  if (p === '/api/workers/auto-update') {
    // Install-wide: do enrolled workers follow this computer's release? Changed by the owner's session.
    if (req.method === 'POST') {
      const owner = requireOwnerSession(ctx)
      if (owner) return owner
      const b = await body(req)
      if (typeof b?.enabled !== 'boolean') return no('send {enabled: true | false}', 400)
      await setWorkerAutoUpdate(homeOf(o), b.enabled)
    } else if (req.method !== 'GET') return no('GET or POST only', 405)
    return Response.json({ enabled: workerAutoUpdateOn(loadGlobalConfig(homeOf(o))) }, nostore)
  }
  // An agent changes it because its owner asked, and the owner's Undo (slots-ask.ts).
  const byAgent = await slotsAskRoutes(req, url, ctx, o, askedByOwner, clone)
  if (byAgent) return byAgent
  const sl = /^\/api\/workers\/([^/]+)\/slots$/.exec(p)
  if (sl) {
    // How many jobs this worker runs at once, and whether it takes any: the owner's session only. 1 to MAX_WORKER_SLOTS; 0 switches it off.
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const name = decodeURIComponent(sl[1]!)
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    const b = await body(req)
    // {slots: N} is a fixed number; {auto: true|false, cap, memoryPct, cpuPct, minFreeDiskGb, inUseCap} change how it takes jobs (inUseCap 0: no limit while someone is using it). Each is made safe.
    const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : undefined
    if (b?.slots !== undefined && !(Number.isInteger(b.slots) && (b.slots as number) >= 0)) return no(`slots is a whole number from 0 (off) to ${MAX_WORKER_SLOTS}`, 400)
    // {takesJobs: false} or {slots: 0} switches it off and keeps its number; {takesJobs: true} or a number of slots switches it on.
    const takes = typeof b?.takesJobs === 'boolean' ? b.takesJobs : b?.slots === 0 ? false : num(b?.slots) !== undefined ? true : undefined
    const patch = {
      ...(typeof b?.auto === 'boolean' ? { auto: b.auto } : {}),
      ...(num(b?.cap) !== undefined ? { cap: num(b?.cap)! } : {}),
      ...(num(b?.memoryPct) !== undefined ? { memoryPct: num(b?.memoryPct)! } : {}),
      ...(num(b?.cpuPct) !== undefined ? { cpuPct: num(b?.cpuPct)! } : {}),
      ...(num(b?.minFreeDiskGb) !== undefined ? { minFreeDiskGb: num(b?.minFreeDiskGb)! } : {}),
      ...(num(b?.inUseCap) !== undefined ? { inUseCap: num(b?.inUseCap)! } : {}),
      ...(num(b?.slots) ? { auto: false, cap: num(b?.slots)! } : {}),
    }
    if (!Object.keys(patch).length && takes === undefined) return no(`send {slots: 0-${MAX_WORKER_SLOTS}}, {takesJobs} or {auto, cap, memoryPct, cpuPct, minFreeDiskGb, inUseCap}`, 400)
    if (takes !== undefined && !(await setWorkerTakesJobs(aDir, name, takes))) return no(`no worker called '${name}'`, 404)
    const kept = await setWorkerCapacity(aDir, name, patch)
    if (!kept) return no(`no worker called '${name}'`, 404)
    const off = !!(await loadWorkers(aDir)).workers.find(w => w.name === name)?.off
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: WORKER CAPACITY for '${name}' set by the owner: ${off ? 'off, takes no jobs' : capacityWords(kept)}`)
    return Response.json({ slots: kept.cap, capacity: kept, text: off ? offWords(runningOn(await o.jobs.list(), name)) : capacityWords(kept), off }, nostore)
  }
  const ar = /^\/api\/workers\/([^/]+)\/auto-route$/.exec(p)
  if (ar) {
    // May jobs nobody placed go to this computer (a worker, or this-computer)? The owner's session only; a job that names it still goes there.
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const name = decodeURIComponent(ar[1]!)
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    const on = (await body(req))?.enabled
    if (typeof on !== 'boolean') return no('send {enabled: true | false}', 400)
    if (name === LOCAL_WORKER) await saveLocalJobs(homeOf(o), { autoRoute: on })
    else if (!(await setWorkerAutoRoute(aDir, name, on))) return no(`no worker called '${name}'`, 404)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: AUTOMATIC ROUTING to '${name}' turned ${on ? 'on' : 'off'} by the owner`)
    return Response.json({ worker: name, autoRoute: on }, nostore)
  }
  const ci = /^\/api\/workers\/([^/]+)\/cancel-invite$/.exec(p)
  if (ci) {
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const name = decodeURIComponent(ci[1]!)
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    if (!(await cancelInvite(aDir, name, (o.now ?? Date.now)()))) return no(`no open invite for '${name}'`, 404)
    // An approval or request under that invite goes with it: a later invite for the name needs a fresh approval.
    await revokeApproval(aDir, name)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: WORKER INVITE for '${name}' revoked by the owner`)
    return Response.json({ ok: true }, nostore)
  }
  const ap = /^\/api\/workers\/([^/]+)\/approve$/.exec(p)
  if (ap) {
    // A computer on another person's Tailscale account may join as this worker: the owner's full session only.
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const name = decodeURIComponent(ap[1]!)
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    // The machine the owner was shown: approved only if it is still the one waiting, exactly.
    const nodeId = (await body(req))?.nodeId
    if (typeof nodeId !== 'string' || !nodeId) return no('send {nodeId}: the node id of the request you are approving', 400)
    const r = await approveWorker(aDir, name, nodeId, (o.now ?? Date.now)())
    if (!r.ok) return no(r.error, r.status)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: WORKER APPROVED by the owner from ${ctx.peerIp ?? 'this computer'}: '${name}', ${otherAccountWords(r.approval)}`)
    return Response.json({ ok: true, name: r.approval.name, machine: r.approval.machine, login: r.approval.login }, nostore)
  }
  const dc = /^\/api\/workers\/([^/]+)\/decline$/.exec(p)
  if (dc) {
    // The owner says no to the computer they were shown waiting to join as <name>: its request goes, and so does the invite.
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const name = decodeURIComponent(dc[1]!)
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    const nodeId = (await body(req))?.nodeId
    if (typeof nodeId !== 'string' || !nodeId) return no('send {nodeId}: the node id of the request you are declining', 400)
    const now = (o.now ?? Date.now)()
    const r = await declineRequest(aDir, name, nodeId, now)
    if (!r.ok) return no(r.error, r.status)
    await cancelInvite(aDir, r.request.name, now)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: WORKER DECLINED by the owner: '${r.request.name}', ${otherAccountWords(r.request)}; its invite is withdrawn`)
    return Response.json({ ok: true }, nostore)
  }
  const rv = /^\/api\/workers\/([^/]+)\/revoke$/.exec(p)
  if (rv) {
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const name = decodeURIComponent(rv[1]!)
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    const enrolled = await revokeWorker(aDir, name)
    // An approval for a computer on another person's account goes with it (and an open request is declined).
    const gone = (await revokeApproval(aDir, name)) || enrolled
    // Its trusted mark goes with it: a computer enrolled again under this name is a new one, strict until the owner marks it.
    const unmarked = await forgetTrustedComputer(homeOf(o), name)
    // So are its cost buckets: they would keep counting in the plan meter, and a worker enrolled again under this name would inherit them.
    if (gone) { planMeterAt(homeOf(o)).forget(name); o.terminals?.endOn(name, 'worker-removed') }
    // And what was kept of its Steward's chat (steward-hub.ts).
    await forgetWorkerSteward(homeOf(o), name)
    // And how busy it was (busy-history.ts).
    await forgetBusyHistory(homeOf(o), name)
    if (unmarked) (o.log ?? ((l: string) => console.error(l)))(`daemon: TRUSTED COMPUTERS: '${name}' unmarked (revoked)`)
    await o.jobs.sweepAll()
    await o.workerCommands?.sweep()
    return gone ? Response.json({ ok: true }, nostore) : no(`no worker called '${name}'`, 404)
  }
  const bz = /^\/api\/workers\/([^/]+)\/busy$/.exec(p)
  if (bz) {
    // How busy a worker, or this-computer, is and has been. What its machine is doing is the owner's to see, as its info is.
    if (req.method !== 'GET') return no('GET only', 405)
    const owner = requireOwner(ctx)
    if (owner) return owner
    const name = decodeURIComponent(bz[1]!).trim().toLowerCase()
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    if (!o.busy) return no('how busy a computer is is not kept here', 404)
    const w = name === LOCAL_WORKER ? null : (await loadWorkers(aDir)).workers.find(x => x.name === name)
    if (w === undefined) return no(`no worker called '${name}'`, 404)
    const local = w ? null : await loadLocalJobs(homeOf(o))
    const c = w ? workerCapacity(w) : null
    const connected = !w || !o.workerCommands || (await o.workerCommands.cachedInfo(name, w.tokenHash)).connected
    const answer: BusyAnswer = {
      now: connected ? o.busy.now(name) : null,
      jobs: (await o.jobs.list({ worker: name })).filter(takesSlot).length,
      atOnce: c ? c.cap : local!.enabled ? local!.maxAtOnce : null,
      limits: c ? (c.auto ? { cpuPct: c.cpuPct, memoryPct: c.memoryPct } : null) : local!.enabled ? { cpuPct: local!.cpuPct, memoryPct: local!.memoryPct } : null,
      points: await o.busy.points(name, url.searchParams.get('days') === '7' ? 7 : 1),
    }
    return Response.json(answer, nostore)
  }
  const wi = /^\/api\/workers\/([^/]+)\/info$/.exec(p)
  if (wi) {
    const owner = requireOwner(ctx)
    if (owner) return owner
    const cached = url.searchParams.get('cached') === '1'
    if (cached ? req.method !== 'GET' : req.method !== 'POST') return no(cached ? 'GET only' : 'POST only', 405)
    const name = decodeURIComponent(wi[1]!).trim().toLowerCase()
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    if (!o.workerCommands) return no('worker management is not available', 404)
    if (cached) {
      const enrolled = (await loadWorkers(aDir)).workers.find(w => w.name === name)
      if (!enrolled) return no(`no worker called '${name}'`, 404)
      return Response.json({ worker: name, ...(await o.workerCommands.cachedInfo(name, enrolled.tokenHash)) }, nostore)
    }
    const enq = await o.workerCommands.enqueue({ worker: name, kind: 'info' })
    if (!enq.ok) return no(enq.error, enq.status)
    const waitMs = waitOf(url) || 15_000
    const done = await o.workerCommands.get(enq.command.id, waitMs)
    const warning = (done ?? enq.command).auditWriteFailed ? ' (audit write failed)' : ''
    if (!done || !isCommandFinal(done.status)) return no(`worker '${name}' did not respond in time${warning}`, 504)
    if (done.status === 'failed') return no((done.error ?? 'info failed') + warning, 502)
    return Response.json({ worker: name, info: done.result, command: publicWorkerCommand(done) }, nostore)
  }
  const ins = /^\/api\/workers\/([^/]+)\/inspect$/.exec(p)
  if (ins) {
    // Read-only, and as strict as info: the owner's signed-in session. The request carries nothing: no body is read.
    const owner = requireOwner(ctx)
    if (owner) return owner
    if (req.method !== 'POST') return no('POST only', 405)
    const name = decodeURIComponent(ins[1]!).trim().toLowerCase()
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    if (!o.workerCommands) return no('worker management is not available', 404)
    // Refused at once for a worker whose last report does not list `inspect` (an older release): it is told to update.
    const enq = await o.workerCommands.enqueue({ worker: name, kind: 'inspect' })
    if (!enq.ok) return no(enq.error, enq.status)
    const done = await o.workerCommands.get(enq.command.id, waitOf(url) || 15_000)
    const warning = (done ?? enq.command).auditWriteFailed ? ' (audit write failed)' : ''
    if (!done || !isCommandFinal(done.status)) {
      // Never left waiting: withdrawn if the worker has not taken it, so it cannot hold up the commands behind it.
      const offered = done?.status === 'queued' && done.deliveryNonce !== undefined
      const { connected } = await o.workerCommands.cachedInfo(name, enq.command.enrollment)
      await o.workerCommands.cancel(enq.command.id)
      return no(offered
        ? `${name} was sent the inspect but did not take it up: it is probably on an older release. Update it: seeyourai worker update ${name}${warning}`
        : connected ? `${name} did not answer in time${warning}` : `${name} is not connected, so it cannot be inspected now${warning}`, 504)
    }
    if (done.status === 'failed') return no(commandErrorWords(done.error, name) + warning, 502)
    return Response.json({ worker: name, inspect: done.result, command: publicWorkerCommand(done) }, nostore)
  }
  const ca = /^\/api\/workers\/([^/]+)\/claude-account(s)?$/.exec(p)
  if (ca) {
    // Which account pays there: the owner's own signed-in session here, with sign-in required, and nobody else.
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    if (req.method !== 'POST') return no('POST only', 405)
    if (!o.workerCommands) return no('worker management is not available', 404)
    const name = decodeURIComponent(ca[1]!).trim().toLowerCase()
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    const sent = await body(req)
    const change = ca[2] ? parseAccountChange(sent) : null
    if (ca[2] ? !change : typeof sent?.account !== 'string') return no(ca[2] ? 'that is not a change to the Claude accounts' : 'send {account}', 400)
    const enq = await o.workerCommands.enqueue(change ? { worker: name, kind: 'claude-accounts', change } : { worker: name, kind: 'claude-account', account: sent!.account as string })
    if (!enq.ok) return no(enq.error, enq.status)
    const { connected } = await o.workerCommands.cachedInfo(name, enq.command.enrollment)
    return Response.json({ ok: true, command: publicWorkerCommand(enq.command), connected }, { status: 202, ...nostore })
  }
  const kt = /^\/api\/workers\/([^/]+)\/keep-tailscale$/.exec(p)
  if (kt) {
    // As `claude-account`: the owner's own signed-in session here, and nobody else.
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    if (req.method !== 'POST') return no('POST only', 405)
    if (!o.workerCommands) return no('worker management is not available', 404)
    const name = decodeURIComponent(kt[1]!).trim().toLowerCase()
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    const keep = (await body(req))?.keep
    if (!isKeepTailscale(keep)) return no('send {keep: "always", "after-restart" or "off"}', 400)
    const enq = await o.workerCommands.enqueue({ worker: name, kind: 'keep-tailscale', keep })
    if (!enq.ok) return no(enq.error, enq.status)
    const { connected } = await o.workerCommands.cachedInfo(name, enq.command.enrollment)
    return Response.json({ ok: true, command: publicWorkerCommand(enq.command), connected }, { status: 202, ...nostore })
  }
  const signIn = await claudeSignInDoor(req, url, ctx, o, homeOf(o))
  if (signIn) return signIn
  const term = await terminalDoor(req, url, ctx, o, homeOf(o))
  if (term) return term
  const wm = /^\/api\/workers\/([^/]+)\/(update|restart|agent|resume)$/.exec(p)
  if (wm) {
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwner(ctx)
    if (owner) return owner
    if (!o.workerCommands) return no('worker management is not available', 404)
    const name = decodeURIComponent(wm[1]!).trim().toLowerCase()
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    const kind = wm[2] as 'update' | 'restart' | 'agent' | 'resume'
    let enq: Awaited<ReturnType<WorkerCommandService['enqueue']>>
    if (kind === 'agent') {
      const b = await body(req)
      const agent = typeof b?.agent === 'string' ? b.agent.trim() : ''
      const action = b?.action === 'start' || b?.action === 'stop' ? b.action : null
      if (!agent || !action) return no('send {agent, action: "start" | "stop"}', 400)
      enq = await o.workerCommands.enqueue({ worker: name, kind: 'agent', agent, action })
    } else {
      enq = await o.workerCommands.enqueue({ worker: name, kind })
    }
    if (!enq.ok) return no(enq.error, enq.status)
    const waitMs = waitOf(url)
    // `connected`: is the worker there to take it now? If not, it is delivered when it connects (or fails after the timeout).
    const connected = async () => (await o.workerCommands!.cachedInfo(name, enq.command.enrollment)).connected
    if (waitMs > 0) {
      const done = await o.workerCommands.get(enq.command.id, waitMs)
      return Response.json({ ok: true, command: publicWorkerCommand(done ?? enq.command), connected: await connected() }, nostore)
    }
    return Response.json({ ok: true, command: publicWorkerCommand(enq.command), connected: await connected() }, { status: 202, ...nostore })
  }
  const wc = /^\/api\/workers\/([^/]+)\/commands\/([^/]+)$/.exec(p)
  if (wc) {
    const owner = requireOwner(ctx)
    if (owner) return owner
    if (req.method !== 'GET') return no('GET only', 405)
    if (!o.workerCommands) return no('worker management is not available', 404)
    const name = decodeURIComponent(wc[1]!).trim().toLowerCase()
    const id = wc[2]!
    if (!WORKER_NAME_RE.test(name) || !WORKER_CMD_ID_RE.test(id)) return no('no such command', 404)
    const cmd = await o.workerCommands.get(id, waitOf(url))
    if (!cmd || cmd.worker !== name) return no('no such command', 404)
    return Response.json({ command: publicWorkerCommand(cmd), connected: (await o.workerCommands.cachedInfo(name, cmd.enrollment)).connected }, nostore)
  }

  if (p === '/api/local-jobs') {
    if (!o.localJobs) return no('jobs on this computer are not available here', 404)
    // `clones`: the local clones that run now are not the runner's, so they are counted from the records.
    const view = async (st: LocalJobsStatus) => ({ ...st, autoRoute: st.autoRoute !== false, ...(st.off ? { stillRunning: runningOn(await o.jobs.list(), LOCAL_WORKER) } : {}) })
    if (req.method === 'GET') return Response.json({ isOwner: isOwnerSession(ctx), worker: LOCAL_WORKER, trusted: await computerTrustedFor(homeOf(o), LOCAL_WORKER), unreachable: (await unreachableFrom(homeOf(o), (o.now ?? Date.now)())).get(LOCAL_WORKER), ...await view(await o.localJobs.status()) }, nostore)
    if (req.method !== 'POST') return no('GET or POST', 405)
    // Letting jobs run on this computer is the owner's own hand, never a bot's or a limited device's.
    const owner = await requireOwnerTerminal(req, ctx, o)
    if (owner) return owner
    const b = await body(req)
    const share = (v: unknown) => v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= MIN_SHARE_PCT && v <= MAX_SHARE_PCT)
    const count = (v: unknown) => v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_LOCAL_AT_ONCE)
    if (!b || (b.enabled !== undefined && typeof b.enabled !== 'boolean') || !share(b.memoryPct) || !share(b.cpuPct) || !count(b.maxAtOnce) || b.max !== undefined) {
      return no(`send {enabled?: true|false, memoryPct?: ${MIN_SHARE_PCT}-${MAX_SHARE_PCT}, cpuPct?: ${MIN_SHARE_PCT}-${MAX_SHARE_PCT}, maxAtOnce?: 1-${MAX_LOCAL_AT_ONCE}}`, 400)
    }
    const st = await o.localJobs.configure({ ...(b.enabled !== undefined ? { enabled: b.enabled } : {}), ...(b.memoryPct !== undefined ? { memoryPct: b.memoryPct as number } : {}), ...(b.cpuPct !== undefined ? { cpuPct: b.cpuPct as number } : {}), ...(b.maxAtOnce !== undefined ? { maxAtOnce: b.maxAtOnce as number } : {}) })
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: LOCAL JOBS ${st.enabled ? `ON (${localShareWords(st)})` : st.off ? 'OFF (no jobs, no clones)' : 'OFF'} set by the owner from ${ctx.peerIp ?? 'this computer'}`)
    return Response.json({ isOwner: true, worker: LOCAL_WORKER, trusted: await computerTrustedFor(homeOf(o), LOCAL_WORKER), ...await view(st) }, nostore)
  }
  if (p === '/api/worker-service') {
    if (req.method !== 'GET') return no('GET only', 405)
    if (!o.workerService) return no('worker service is not available', 404)
    return Response.json({ ...(await o.workerService.status()), isOwner: isOwnerSession(ctx), legacyPrimary: await hasLegacyPrimary(homeOf(o)) }, nostore)
  }
  if (p === '/api/worker-service/join') {
    if (req.method !== 'POST') return no('POST only', 405)
    // Joining puts this computer under another's management: the owner's own hand, never a bot.
    const owner = requireOwner(ctx)
    if (owner) return owner
    if (!o.workerService?.join) return no('worker service is not available', 404)
    const b = await body(req)
    const link = typeof b?.link === 'string' ? b.link : ''
    if (!link) return no('send {link}', 400)
    const r = await o.workerService.join(link)
    return r.ok ? Response.json({ ok: true, name: r.name, url: r.url, ...(await o.workerService.status()) }, nostore) : no(r.error, 409)
  }
  if (p === '/api/worker-service/start') {
    if (req.method !== 'POST') return no('POST only', 405)
    if (!o.workerService) return no('worker service is not available', 404)
    const r = await o.workerService.start()
    return r.ok ? Response.json({ ok: true, ...(await o.workerService.status()) }, nostore) : no(r.error, 409)
  }
  if (p === '/api/worker-service/terminal-end') {
    // The terminal the primary's owner has open on this computer: any device that sees it may end it.
    if (req.method !== 'POST') return no('POST only', 405)
    if (!o.workerService?.endTerminal) return no('worker service is not available', 404)
    return await o.workerService.endTerminal() ? Response.json({ ok: true, ...(await o.workerService.status()) }, nostore) : no('no terminal is open here', 404)
  }
  if (p === '/api/worker-service/stop') {
    if (req.method !== 'POST') return no('POST only', 405)
    if (!o.workerService) return no('worker service is not available', 404)
    await o.workerService.stop()
    return Response.json({ ok: true, ...(await o.workerService.status()) }, nostore)
  }

  if (p === '/api/jobs') {
    if (req.method === 'GET') {
      const jobs = (await o.jobs.list({ card: url.searchParams.get('card') ?? undefined, worker: url.searchParams.get('worker') ?? undefined, agent: url.searchParams.get('agent') ?? undefined })).filter(j => !hiddenJob(j))
      // live=1: only jobs that have not ended. Every open page polls this, and the whole history with its results and package lists is megabytes.
      const wanted = url.searchParams.get('live') === '1' ? jobs.filter(j => !isFinal(j.status)) : jobs
      // limit=N: the newest N, plus every job not ended. `total` and `week` still count every match, so a page can say them without the list.
      const asked = url.searchParams.get('limit')
      const limit = asked && /^\d+$/.test(asked) ? Number(asked) : null
      if (limit === null) return wholeList(wanted, o)
      const newest = new Set([...wanted].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit))
      const sent = wanted.filter(j => newest.has(j) || !isFinal(j.status))
      return Response.json({ jobs: await withWorkerAway((await o.jobs.whole(sent)).map(jobView), o), total: wanted.length, week: weekByWorker(jobs, o.now?.() ?? Date.now()), ...(await cloudLabelsPart(o)) }, nostore)
    }
    if (req.method !== 'POST') return no('GET or POST', 405)
    return createJob(req, ctx, o, { clone })
  }
  if (p === '/api/jobs/overview') {
    if (req.method !== 'GET') return no('GET only', 405)
    return overviewRoute(url, ctx, o, (await o.jobs.list()).filter(j => !hiddenJob(j)))
  }
  if (p === '/api/jobs/usage') {
    // What jobs and clones cost, by computer and kind, with or without a card (numbers and ids only; workers/job-usage.ts).
    if (req.method !== 'GET') return no('GET only', 405)
    const days = Number(url.searchParams.get('days'))
    return Response.json(jobUsageReport((await o.jobs.list()).filter(j => !hiddenJob(j)), { now: Date.now(), ...(Number.isFinite(days) && days > 0 && days <= 365 ? { days } : {}) }), nostore)
  }
  if (p === '/api/jobs/run-now') {
    // The Run now button: the owner's signed-in hand only. A bot starts a job with POST /api/jobs, and a worker never starts one.
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwner(ctx)
    if (owner) return owner
    const b = await body(req)
    if (!b || typeof b.bot !== 'string' || typeof b.card !== 'string') return no('send {bot, card, on?}', 400)
    // The caps the page showed before the press ride along, so a job is never started on terms the owner did not see.
    return createJob(req, ctx, o, { parsed: {
      bot: b.bot, card: b.card, ...(typeof b.on === 'string' && b.on ? { on: b.on } : {}),
      // Run with: a tier or a model, checked by the same code as the CLI's --tier and --model.
      ...(typeof b.tier === 'string' && b.tier ? { tier: b.tier } : {}),
      ...(typeof b.model === 'string' && b.model ? { model: b.model } : {}),
      ...(typeof b.runner === 'string' && b.runner ? { runner: b.runner } : typeof b.harness === 'string' && b.harness && aboutOf(b.harness)?.account === 'api-key' ? { runner: 'agent-sdk' } : {}),
      ...(typeof b.maxBudgetUsd === 'number' ? { shownBudgetUsd: b.maxBudgetUsd } : {}),
      ...(typeof b.maxTurns === 'number' ? { shownTurns: b.maxTurns } : {}),
      // What the box said the card builds. A press that says nothing was shown nothing.
      shownBuild: typeof b.shownBuild === 'object' && b.shownBuild ? b.shownBuild : {},
    } })
  }
  if (p === '/api/jobs/placement') {
    // Where a job would run, and why: nothing is made. The Run now box and `seeyourai job run` ask before they start one.
    if (req.method !== 'POST') return no('POST only', 405)
    return previewPlacement(req, ctx, o, clone)
  }
  if (p === '/api/jobs/allowed-hosts') {
    // The hosts any agent may ask a job to reach; the owner's signed-in session changes the list.
    if (req.method === 'GET') return Response.json({ hosts: await loadAllowedHosts(homeOf(o)) }, nostore)
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    const v = validateAllowHosts((await body(req))?.hosts)
    if (!v.ok) return no(v.error, 400)
    await saveAllowedHosts(homeOf(o), v.hosts)
    return Response.json({ hosts: v.hosts }, nostore)
  }
  if (p === '/api/jobs/trusted-repos') {
    // The repos trusted to install (run their own setup before a job); any agent reads, only the owner's signed-in session changes it.
    if (req.method === 'GET') return Response.json({ repos: await loadTrustedRepos(homeOf(o)) }, nostore)
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    const v = validateTrustedRepos((await body(req))?.repos)
    if (!v.ok) return no(v.error, 400)
    await saveTrustedRepos(homeOf(o), v.repos)
    return Response.json({ repos: v.repos }, nostore)
  }
  if (p === '/api/jobs/landing') {
    // Which agent's jobs may land in which repo (workers/job-landing.ts). It names agents and folders: read here or signed in, changed only by the owner's signed-in session with a sign-in under 5 minutes old (the command asks for the PIN each time).
    if (req.method === 'GET') {
      const denied = fromThisComputer(ctx) ? null : requireOwnerSession(ctx)
      if (denied) return denied
      const known = knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) })
      // An entry whose agent has no usable landing file says why, so the page can.
      const landings = await Promise.all((await loadLandings(homeOf(o))).map(async e => {
        const ref = await resolveBotRef(e.agent, known)
        const file = ref ? await checkLandingFile(ref.dir) : null
        return file && !file.ok ? { ...e, missing: file.error } : e
      }))
      return Response.json({ landings }, nostore)
    }
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const refused = requireOwnerSession(ctx) ?? requireFreshProof(ctx, (o.now ?? Date.now)(), 'change which jobs may merge their work')
    if (refused) return refused
    const b = await body(req)
    if (b?.action !== 'allow' && b?.action !== 'remove') return no('action must be allow or remove', 400)
    const entry = landingEntry(b.action === 'remove' ? { ...b, into: '/' } : b)
    if (!entry) return no('send {agent, repo, into}: an agent name, a repo URL like https://github.com/owner/repo, and the full path of your checkout of it on this computer', 400)
    const rest = (await loadLandings(homeOf(o))).filter(e => !samePair(e, entry))
    if (b.action === 'remove') { await saveLandings(homeOf(o), rest); return Response.json({ landings: rest }, nostore) }
    const ref = await resolveBotRef(entry.agent, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) }))
    if (!ref) return no(`no agent called '${entry.agent}' on this computer`, 404)
    if (rest.length >= LAND_LIMITS.entries) return no(`at most ${LAND_LIMITS.entries} are kept`, 400)
    const next = [...rest, { ...entry, agent: ref.name }]
    await saveLandings(homeOf(o), next)
    // On either way: the file may be written after. What is missing is said now rather than at the first landing.
    const file = await checkLandingFile(ref.dir)
    return Response.json({ landings: next, ...(file.ok ? {} : { missing: file.error }) }, nostore)
  }
  if (p === '/api/jobs/trusted-computers') {
    // The computers the owner trusts (normal network for their jobs, trusted-computers.ts); any agent reads, only the owner's signed-in session changes it.
    if (req.method === 'GET') return Response.json({ computers: await trustedComputersNow(homeOf(o), aDir) }, nostore)
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    const v = validateTrustedComputers((await body(req))?.computers)
    if (!v.ok) return no(v.error, 400)
    // Each worker is marked with the enrollment it has now (the owner sends the list the page shows, trustedComputersNow), so a
    // computer revoked and enrolled again under its name is not trusted until marked again. A name that is not an enrolled
    // worker cannot be marked.
    const enrolled = new Map((await loadWorkers(aDir)).workers.map(w => [w.name, w.tokenHash]))
    const enrollments: Record<string, string> = {}
    for (const c of v.computers) {
      if (c === LOCAL_WORKER) continue
      const now = enrolled.get(c)
      if (!now) return no(`'${c}' is not an enrolled worker here (seeyourai worker list): add it first, then mark it`, 400)
      enrollments[c] = now
    }
    await saveTrustedComputers(homeOf(o), v.computers, enrollments)
    // This computer's jobs are on by default when it is trusted: the runner follows (unless the owner set it themselves).
    await o.localJobs?.configure({}).catch(() => {})
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: TRUSTED COMPUTERS set by the owner: ${v.computers.length ? v.computers.join(', ') : 'none'}`)
    return Response.json({ computers: v.computers }, nostore)
  }
  if (p === '/api/jobs/credit') {
    // Which tool is out of credit on which computer (from the meters already read): the pickers grey those out.
    if (req.method !== 'GET') return no('GET only', 405)
    const tools = (await placementCandidates(o)).flatMap(c => Object.entries(c.outOfCredit ?? {}).map(([harness, reason]) => ({ computer: c.computer, local: !!c.local, harness, reason })))
    return Response.json({ tools }, nostore)
  }
  if (p === '/api/jobs/terms') {
    if (req.method !== 'GET') return no('GET only', 405)
    return sdkTerms(url, o)
  }
  if (p === '/api/jobs/package') {
    if (req.method === 'GET') {
      // The Package view on an agent's page: the same package with every file's text, so only the owner reads it.
      const refused = requireOwnerSession(ctx)
      if (refused) return refused
      return previewPackage({ bot: url.searchParams.get('bot') ?? '', ...(url.searchParams.get('card') ? { card: url.searchParams.get('card')! } : {}), ...(url.searchParams.get('memory') ? { memory: url.searchParams.get('memory')! } : {}) }, o, true)
    }
    if (req.method !== 'POST') return no('GET or POST only', 405)
    return previewPackage(await body(req), o, false)
  }
  const fm = /^\/api\/jobs\/([^/]+)\/files\/([^/]+)$/.exec(p)
  if (fm) {
    // A file a job brought back: the same reach as its log (GET /api/jobs/<id>/events). Only names the record lists are served.
    if (req.method !== 'GET' && req.method !== 'HEAD') return no('GET only', 405)
    const id = fm[1]!
    const name = (() => { try { return decodeURIComponent(fm[2]!) } catch { return '' } })()
    const found = JOB_ID_RE.test(id) ? await o.jobs.get(id) : null
    const job = found && hiddenJob(found) ? null : found
    const kept = job?.files?.find(f => f.name === name)
    const path = kept ? jobOutputPath(homeOf(o), id, name) : null
    if (!job || !kept || !path) return no(job?.filesExpired ? 'its files were kept two weeks and have been removed' : 'no such file', 404)
    return outputResponse(path, name, req.headers.get('range'), url.searchParams.get('download') === '1')
  }
  const m = /^\/api\/jobs\/([^/]+)(?:\/(events|terminal|stop-command|take-over|take-over-say|take-over-stop|hand-back|cancel|run-next|answer|say|fetch))?$/.exec(p)
  if (!m || !JOB_ID_RE.test(m[1]!)) return no('no such job', 404)
  const id = m[1]!
  if (hostClosedTo(ctx)) { const j = await o.jobs.get(id); if (j && hiddenJob(j)) return no('no such job', 404) }
  if (!m[2]) {
    if (req.method !== 'GET') return no('GET only', 405)
    const j = await o.jobs.get(id)
    return j ? Response.json({ job: await inLine((await withWorkerAway([jobView(j)], o))[0]!, o) }, nostore) : no('no such job', 404)
  }
  if (m[2] === 'events') {
    if (req.method !== 'GET') return no('GET only', 405)
    const r = await o.jobs.events(id, Number(url.searchParams.get('after')) || 0, waitOf(url))
    return r ? Response.json({ job: await inLine((await withWorkerAway([jobView(r.job)], o))[0]!, o), events: r.events, next: r.next, ...(await cloudLabelsPart(o)) }, nostore) : no('no such job', 404)
  }
  if (m[2] === 'terminal') {
    // The same reach as its log, above: read only, text only.
    if (req.method !== 'GET') return no('GET only', 405)
    const after = url.searchParams.get('after')
    const r = await o.jobs.terminal(id, after === null ? 'end' : Number(after) || 0)
    return r ? Response.json({ job: jobView(r.job), ...r.page, now: r.now, mayStop: ownerSessionRefusal(ctx) === null } satisfies TerminalPage & { job: unknown }, nostore) : no('no such job', 404)
  }
  if (m[2] === 'stop-command') {
    // The owner's own hand only: not an agent, a program here, a lesser device, a member or another computer.
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const command = (await body(req))?.command
    if (command !== undefined && (typeof command !== 'string' || !TOOL_CALL_ID_RE.test(command))) return no('command must be the id of the running command, as GET /api/jobs/<id>/terminal names it', 400)
    const r = await o.jobs.stopCommand(id, command, 'the owner')
    return r.ok ? Response.json({ job: jobView(r.job) }, nostore) : no(r.error, r.status)
  }
  if (m[2] === 'take-over' || m[2] === 'take-over-say' || m[2] === 'take-over-stop' || m[2] === 'hand-back') {
    // The owner's own hand only, checked for every one of these calls, each message too: the same as stop-command.
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const text = m[2] === 'take-over-say' ? (await body(req))?.text : undefined
    if (m[2] === 'take-over-say' && typeof text !== 'string') return no('send {text}', 400)
    const r = await o.jobs.takeOver(id, m[2] === 'take-over' ? { do: 'start', by: 'the owner' } : m[2] === 'take-over-stop' ? { do: 'stop-turn' } : m[2] === 'hand-back' ? { do: 'hand-back' } : { do: 'say', text: text as string })
    return r.ok ? Response.json({ job: jobView(r.job) }, nostore) : no(r.error, r.status)
  }
  if (m[2] === 'fetch') {
    // The same function `seeyourai job fetch` runs, for the dashboard: the owner's signed-in session names the checkout (an absolute path on this computer).
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const b = await body(req)
    const into = typeof b?.into === 'string' ? b.into.trim() : ''
    if (!into.startsWith('/') || into.includes('\0')) return no('send {into: "/path/to/your/checkout"}', 400)
    const job = await o.jobs.get(id)
    if (!job?.bundle) return no(job ? 'this job has no commits to fetch' : 'no such job', job ? 409 : 404)
    const r = await fetchJobBundle({ bundleFile: jobBundlePath(homeOf(o), id), jobId: id, repoDir: into, ...(job.repo ? { expectRepo: job.repo } : {}) })
    return r.ok ? Response.json({ ok: true, branches: r.branches }, nostore) : no(r.error, 409)
  }
  if (m[2] === 'answer' || m[2] === 'say') {
    if (req.method !== 'POST') return no('POST only', 405)
    const b = await body(req)
    const text = typeof b?.text === 'string' ? b.text : ''
    if (!text.trim()) return no('send {text, question?}', 400)
    if (b?.question !== undefined && (typeof b.question !== 'string' || !/^q[0-9]{1,3}$/.test(b.question))) return no('question must be a question id like q1', 400)
    const job = await o.jobs.get(id)
    if (!job) return no('no such job', 404)
    const who = steerer(ctx, job, b, true)
    if (!who.ok) return no(who.error, 403)
    if (m[2] === 'say') {
      // The job reads the message at its next turn, labelled with who sent it (a Claude Code job on a worker that reads its inbox, or a
      // copy of an agent). A question the job is waiting on is answered through the same plumbing as `job answer`.
      const open = (job.questions ?? []).some(q => q.answer === undefined)
      if (isFinal(job.status)) {
        // It has ended: a new job goes on from it (job-pick-up-start.ts), but only for a caller that knows a message may do that (`pickUp`:
        // the command). An open page or an older program meant a word to a running job.
        if (b?.pickUp !== true) return no(`${job.id} has ended${pickable(job) ? `. To go on from it in a new job: ${pickUpCommand(job.id)}` : ''}`, 409)
        const r = await pickUp(req, ctx, o, { id, text, again: b.again === true, may: j => { const w = steerer(ctx, j, b, true); return w.ok ? null : w.error } })
        return r.ok ? Response.json({ job: r.job, continues: id, from: r.from }, { status: 201, ...nostore }) : no(r.error, r.status)
      }
      if (job.cancelRequested) return no(`${job.id} has ended`, 409)
      // Typed by a person at a signed-in Full or Owner session: their own choice. Anyone else (an agent, a program, the network) passes the secret check.
      const typed = isFullSession(ctx)
      const refused = !typed && answerHoldsSecret(text)
      // A clone on this computer: typed into its pane when it is free, held until it is (the same path as its thread).
      if (job.clone && o.instances) {
        if (job.turnDone) return no(`${job.id} has finished its turn: it reads no more messages (it ends in a moment)`, 409)
        if (refused) return no(SECRET_NOT_SENT, 422)
        const sent = await o.instances.say(job.clone.id, who.by, text, undefined, { typed })
        return sent ? Response.json({ job: jobView(job), delivered: true }, nostore) : no('the clone is not running or its terminal could not be typed into: try again in a moment', 409)
      }
      // Into a cloud session it goes as it is: how it reads there is for the runner to frame. One that asked gets it as the answer, below.
      if (isCloudWorker(job.worker) && !open) {
        const why = await sessionRefusal(cloudPlace(o), job, text, o.cloud)
        if (why) return no(why, 409)
        if (!await o.jobs.message(id, text, undefined, { cleared: true, by: who.by })) return no('it has ended, or it was sent too many messages already', 409)
        return Response.json({ job: jobView((await o.jobs.get(id)) ?? job), delivered: false, queued: true, note: job.status === 'queued' ? 'kept: it goes to the session once that has started' : 'it goes to the session within a minute, and is read there between two steps; the job\'s page says when' }, nostore)
      }
      const canTake = !isCloudWorker(job.worker) && (job.instance || job.steerable || (job.status === 'queued' && job.worker !== LOCAL_WORKER && (job.harness ?? 'claude') === 'claude' && job.runner !== 'agent-sdk'))
      if (!canTake && !open) return no(`${job.id} cannot take a message while it runs: ${job.worker === LOCAL_WORKER ? 'jobs on this computer have no inbox' : job.runner === 'agent-sdk' ? 'the Agent SDK runner has no inbox' : (job.harness ?? 'claude') !== 'claude' ? `${job.harness} jobs have no inbox` : 'its worker is too old to read one (update it)'}. Cancel it and run it again with the new words (seeyourai job cancel ${job.id})`, 409)
      if (canTake) {
        if (job.turnDone) return no(`${job.id} has finished its turn: it reads no more messages (it ends in a moment)`, 409)
        if (refused) return no(SECRET_NOT_SENT, 422)
        const sent = await o.jobs.message(id, typedMessage(who.by, text), undefined, { cleared: typed })
        if (sent && job.takeOver) return Response.json({ job: jobView(job), delivered: false, queued: true, note: 'queued: its owner has taken over this job, and it reads this when they hand it back' }, nostore)
        // A job still waiting for its worker has no reader yet: say it is queued, not delivered.
        if (sent && job.status === 'queued' && !job.instance) return Response.json({ job: jobView(job), delivered: false, queued: true, note: 'queued: delivered when it starts, if its worker can read messages' }, nostore)
        return sent ? Response.json({ job: jobView(job), delivered: true }, nostore) : no('its inbox is full or it has ended: try again in a moment', 409)
      }
    }
    if (isCloudWorker(job.worker) && !isFinal(job.status) && (job.questions ?? []).some(q => q.answer === undefined)) {
      const why = await sessionRefusal(cloudPlace(o), job, text.trim(), o.cloud)
      if (why) return no(why, 409)
    }
    const r = await o.jobs.answer(id, { text, by: who.by, force: who.owner, ...(typeof b?.question === 'string' ? { question: b.question } : {}) })
    return r.ok ? Response.json({ job: jobView(r.job), question: r.question }, nostore) : no(r.error, r.status)
  }
  if (req.method !== 'POST') return no('POST only', 405)
  const target = await o.jobs.get(id)
  if (!target) return no('no such job', 404)
  const bc = await body(req)
  if (m[2] === 'run-next') {
    // Who may, as for cancel: the owner and the dashboard's other hands move any job, an agent only the jobs it started.
    const asks = steerer(ctx, target, bc, false, { namedIsAgent: true })
    if (!asks.ok) return no(asks.error, 403)
    const r = await o.jobs.runNext(id, asks.by, asks.agent ? asks.by : undefined)
    if (!r.ok) return no(r.error, r.status)
    // What it still waits for, whatever its place: a plan or sign-in that refused it, else the computer's own state.
    const waits = planHolds(r.job, r.job.worker, Date.now()) ? lostLine(r.job) : await o.jobs.whyWaiting(id)
    return Response.json({ job: await inLine(jobView(r.job), o), place: r.place, of: r.of, moved: r.moved, ...(waits ? { waits } : {}) }, nostore)
  }
  const who = steerer(ctx, target, bc)
  if (!who.ok) return no(who.error, 403)
  const j = await o.jobs.cancel(id, undefined, who.by)
  return j ? Response.json({ job: jobView(j) }, nostore) : no('no such job', 404)
}

/** A waiting job says whether another waits before it, so that its page knows if Run next would do anything. */
async function inLine<T extends ReturnType<typeof jobView>>(job: T, o: JobRouteOpts): Promise<T & { firstInLine?: boolean }> {
  return job.status === 'queued' ? { ...job, firstInLine: isFirstInLine(job, await o.jobs.list({ worker: job.worker })) } : job
}

/** How many records of the whole list are in memory at once. */
const LIST_PART = 50
/**
 * Every wanted job with everything in its record, as `{ jobs: […], … }`: what a caller that sets no limit asks for. The ended ones are
 * read from their files and sent a few at a time: in one piece the answer of a computer in use for weeks took hundreds of megabytes.
 */
async function wholeList(wanted: readonly Job[], o: JobRouteOpts): Promise<Response> {
  // Why a queued one waits is worked out for all of them together.
  const open = new Map((await withWorkerAway(wanted.filter(j => !isFinal(j.status)).map(jobView), o)).map(j => [j.id, j]))
  const rest = JSON.stringify(await cloudLabelsPart(o)).slice(1)
  let at = 0
  const text = new TextEncoder()
  return new Response(new ReadableStream<Uint8Array>({
    async pull(c) {
      const part = wanted.slice(at, at + LIST_PART)
      const whole = await o.jobs.whole(part)
      c.enqueue(text.encode(`${at ? ',' : '{"jobs":['}${whole.map(j => JSON.stringify(open.get(j.id) ?? jobView(j))).join(',')}`))
      at += part.length
      if (at < wanted.length) return
      c.enqueue(text.encode(`]${rest === '}' ? '' : ','}${rest}`))
      c.close()
    },
  }, { highWaterMark: 0 }), { headers: { ...nostore.headers, 'content-type': 'application/json;charset=utf-8' } })
}

async function previewPlacement(req: Request, ctx: RouteCtx, o: JobRouteOpts, clone?: CloneCaller): Promise<Response> {
  let b = await body(req)
  if (!b) return no('expected a JSON body', 400)
  const config = configOf(o)
  const budgeted = readAutoMode(config) && !!config.API_KEY_BUDGET?.trim()
  let cardTask: BoardTask | undefined
  const askedBy = typeof b.bot === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(b.bot) ? b.bot : undefined
  // A card's own label is where it runs: that is not a choice to make.
  if (askedBy && typeof b.card === 'string' && b.card) {
    const ref = await resolveBotRef(askedBy, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) }))
    if (!ref) return no(`no agent called '${askedBy}' on this computer; add one with: seeyourai agent add`, 404)
    const pick = await boardOf(ref).find(b.card)
    if ('error' in pick) return no(pick.error, 404)
    cardTask = pick.card
  }
  const ruled = await notOnOf(o, b.not)
  if (!ruled.ok) return Response.json({ ok: false, why: ruled.error }, nostore)
  b = { ...b, not: ruled.not }
  // A wrong label is said even when the card also says where to run.
  if (cardTask) {
    const { ok, ...w } = cardBuild(cardTask, b)
    if ('error' in w) return Response.json({ ok: false, why: w.error }, nostore)
    const label = cardWorker(cardTask)
    b = { ...b, ...w }
    const computer = label === 'local' || label === 'this' ? LOCAL_WORKER : label
    if (computer && ruledOut(ruled.not, computer)) return Response.json({ ok: false, why: `the job says ${notWords(ruled.not)}, and the card's on: label names it: leave one of the two out` }, nostore)
    if (computer) return Response.json({ ok: true, computer, label: true, reason: "the card's label says so" }, nostore)
  }
  if (budgeted && cardTask && b.tier === undefined && b.model === undefined && b.harness === undefined) {
    const tier = cardTier(cardTask)
    if (tier) b = { ...b, tier }
  }
  const request = placementRequest(b)
  const noLocal = await localJobsRefusedWords(req, ctx, o, undefined, clone)
  if (noLocal) request.localRefused = noLocal
  const decl = await jobAgentDecl(o, askedBy)
  if (onApiKey(b, cardTask, decl)) request.onKey = true
  else if (b.billing === undefined && allowsApiKeyPlacement(b, cardTask, decl?.BOT_HARNESS)) Object.assign(request, { mayKey: ownerSessionRefusal(ctx) === null && !clone ? 'owner' : 'agents', mayWait: true })
  if (budgeted && ownerSessionRefusal(ctx) === null && request.tier) {
    request.allowApiKey = allowsApiKeyPlacement(b, cardTask, decl?.BOT_HARNESS)
  }
  const pk = await placeJob(o, request, config, askedBy)
  // A refusal is an answer, not an error: `why`, because a page treats any `error` field as a failed call.
  const { planSkips: _skips, ...preview } = pk
  if (!preview.ok) return Response.json({ ok: false, why: preview.error }, nostore)
  const { fallback: _fallback, ...pick } = preview
  return Response.json(pick, nostore)
}

/**
 * What a press of Run now would cost and be paid with, before the press: the runner (the same order createJob uses), the
 * caps, and where the key comes from. Nothing is made, and no key is read out: only where it is from.
 */
async function sdkTerms(url: URL, o: JobRouteOpts): Promise<Response> {
  const bot = url.searchParams.get('bot') ?? ''
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(bot)) return no('which agent? send ?bot=', 400)
  const ref = await resolveBotRef(bot, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) }))
  if (!ref) return no(`no agent called '${bot}' on this computer; add one with: seeyourai agent add`, 404)
  let cardTask: BoardTask | undefined
  const cardId = url.searchParams.get('card')
  if (cardId) {
    const pick = await boardOf(ref).find(cardId)
    if ('error' in pick) return no(pick.error, 404)
    if (!pick.idea) cardTask = pick.card
  }
  const decl = await jobAgentDecl(o, ref.name)
  const askedRaw = url.searchParams.get('runner') ?? undefined
  if (askedRaw !== undefined && !isRunnerChoice(askedRaw)) return no(`runner must be one of ${RUNNER_CHOICES.join(', ')}`, 400)
  const pick = chooseRunner({ ...(askedRaw ? { asked: askedRaw } : {}), ...(cardTask ? { card: cardTask } : {}), ...(decl?.BOT_HARNESS ? { agentHarness: decl.BOT_HARNESS } : {}) })
  // What the card's labels build, for the box to say before the press. A wrong label builds nothing: the placement says why.
  const { ok, ...w } = cardTask ? cardBuild(cardTask) : { ok: true as const }
  const builds = 'error' in w || !Object.keys(w).length ? {} : { builds: w }
  if (!pick.ok || pick.runner !== 'agent-sdk') return Response.json({ billed: false, ...builds }, nostore)
  const limits = jobLimits({ ...(cardTask ? { card: cardTask } : {}), ...(decl ? { decl } : {}), owner: await readOwnerLimits(homeOf(o)) })
  const worker = (cardTask && cardWorker(cardTask)) || LOCAL_WORKER
  let keyFrom: 'agent' | 'jobs' | 'none' | 'worker' | 'list' = 'worker'
  let problem: string | undefined
  if (decl) { try { agentAllowsJobsFrom(decl, undefined) } catch (e) { problem = e instanceof Error ? e.message : String(e) } } // the real rule (BOT_JOBS_FROM=*), not a vague "no key"
  if (worker === LOCAL_WORKER) {
    keyFrom = await findJobApiKey({ home: homeOf(o), agent: ref.name, local: true }).then(f => (f ? (f.from === 'this computer' ? 'jobs' : 'agent') : 'none'), (e: unknown) => { problem ??= e instanceof Error ? e.message : String(e); return 'none' as const })
    // Before this computer's own jobs key, and instead of none: one of the owner's list.
    if (!problem && keyFrom !== 'agent' && (await keysThere(o, 'owner')).get(LOCAL_WORKER) === 'can') keyFrom = 'list'
  }
  return Response.json({ billed: true, ...builds, ...limits, keyFrom, ...(problem ? { problem } : {}), ...(worker === LOCAL_WORKER ? {} : { worker }) }, nostore)
}

/** `seeyourai job package`: what would be sent for this agent, card and notes, built the way a job's is, and not sent. */
async function previewPackage(b: Record<string, unknown> | null | undefined, o: JobRouteOpts, content: boolean): Promise<Response> {
  const bot = typeof b?.bot === 'string' ? b.bot : ''
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(bot)) return no('which agent? send {bot}', 400)
  const ref = await resolveBotRef(bot, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) }))
  if (!ref) return no(`no agent called '${bot}' on this computer; add one with: seeyourai agent add`, 404)
  let cardTask: BoardTask | undefined
  if (b?.card !== undefined) {
    if (typeof b.card !== 'string' || !b.card.trim()) return no('card must be a card id', 400)
    const pick = await boardOf(ref).find(b.card)
    if ('error' in pick) return no(pick.error, 404)
    if (pick.idea) return no(`${pick.card.id} is an idea, not in the queue yet`, 400)
    cardTask = pick.card
  }
  let built: BuiltPackage
  try {
    const text = typeof b?.prompt === 'string' ? b.prompt : ''
    built = await buildAgentPackage({ id: ref.name, name: ref.name, dir: ref.dir }, cardTask, memoryOf(b?.memory), { jobId: 'j-preview', ...(await relatedCardsOf(ref.dir, ref.name, text, cardTask ? [cardTask.id] : [])), now: (o.now ?? Date.now)(), sharedMemoryDir: join(dirname(ref.dir), 'shared', 'memory'), ...(typeof b?.on === 'string' && b.on.trim() ? { worker: b.on.trim().toLowerCase() } : {}), primary: primaryName(), tools: JOB_TOOL_NAMES, messages: await gatherRecentMessages(homeOf(o), ref.name, { now: (o.now ?? Date.now)() }) })
  } catch (e) {
    return no(e instanceof Error ? e.message : String(e), e instanceof PackageError ? 422 : 500)
  }
  return Response.json(packageView(built, { content }), nostore)
}

/**
 * A file a job brought back, from the dashboard's own address. It came from another computer, so it is never served as a page:
 * only the shown list (pictures, mp4 and webm) goes out as its own type, for an <img> or a <video>; everything else (HTML,
 * SVG, a zip) is application/octet-stream as an attachment. nosniff, and a sandbox with nothing allowed, either way. Ranges
 * are answered, so a video can be played and sought. Opened without following a link, and only a plain file.
 */
export async function outputResponse(path: string, name: string, range: string | null, download: boolean): Promise<Response> {
  const fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null)
  if (!fh) return no('no such file', 404)
  const st = await fh.stat().catch(() => null)
  await fh.close().catch(() => {})
  if (!st || !st.isFile()) return no('no such file', 404)
  const shown = !download && shownKind(name) !== null
  const headers: Record<string, string> = {
    'content-type': shown ? servedType(name) : 'application/octet-stream',
    'accept-ranges': 'bytes',
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
    // As chat attachments (chat/store.ts): a picture or a video opened in its own tab loads; a video needs allow-same-origin there
    // (Chrome gives a bare sandbox's media document an opaque origin), which is harmless without allow-scripts, never granted.
    'content-security-policy': `${shown && shownKind(name) === 'video' ? 'sandbox allow-same-origin' : 'sandbox'}; default-src 'none'; img-src 'self'; media-src 'self'`,
    'cross-origin-resource-policy': 'same-origin',
    ...(shown ? {} : { 'content-disposition': contentDisposition(name) ?? 'attachment' }),
  }
  const r = parseRange(range, st.size)
  if (r === 'unsatisfiable') return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${st.size}` } })
  const f = Bun.file(path)
  if (r) return new Response(f.slice(r.start, r.end + 1), { status: 206, headers: { ...headers, 'content-range': `bytes ${r.start}-${r.end}/${st.size}`, 'content-length': String(r.end - r.start + 1) } })
  return new Response(f, { headers: { ...headers, 'content-length': String(st.size) } })
}
