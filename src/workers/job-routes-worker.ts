// The worker's side of the job routes, /api/worker/*: enroll, take a job, report, finish, its tool calls (docs/WORKERS.md).

import { no, nostore } from '../lib/core/refusal.ts'
import { authDir, type RouteCtx } from '../access/index.ts'
import { assets } from '../lib/core/assets.ts'
import { approvalFor, loadApprovals, otherAccountWords, requestApproval, type WorkerIdentity } from './worker-approvals.ts'
import { jobTrustedComputer } from './trusted-computers.ts'
import { setupGrantFor } from './setup-phase.ts'
import { JOB_ID_RE, startOfJob, startsOver, takesSlot } from './job-store.ts'
import { startsOverBrief } from './job-limit.ts'
import { getsBefore, secondStartBrief } from './job-lost.ts'
import { moveOnRepoRefusal, moveOnSetupRefusal } from './job-setup-move.ts'
import { moveOnUnreachable } from './job-reach-move.ts'
import { verifiedBodies } from './worker-auth.ts'
import { WORKER_API } from './enrolled.ts'
import { alertSelfCheckOnce } from './worker-self-check.ts'
import { ownerHere } from '../owner/index.ts'
import { planMeterAt } from '../plan/index.ts'
import { commandOffer, COMMAND_NONCE_RE, commandProof, parseCommandClaim, WORKER_CMD_ID_RE, parseWorkerInfo } from './worker-commands.ts'
import { capacityHeader, consumeInvite, consumeInviteByCode, loadWorkers, workerCapacity } from './worker-tokens.ts'
import { BUNDLE_MAX_BYTES } from './job-bundle.ts'
import { checkOutputName, OUTPUT_LIMITS, sizeWords } from './job-outputs.ts'
import { homeOf } from '../commands/route-kit.ts'
import { JobRouteOpts, body, waitOf } from './job-route-kit.ts'
import { workerStewardSide } from './steward-routes.ts'
import { MACHINE_HEADER, type MachineSample, parseMachineHeader } from './local-jobs.ts'
import { sampleOf } from './worker-list.ts'

export async function workerSide(req: Request, url: URL, ctx: RouteCtx, o: JobRouteOpts): Promise<Response | null> {
  const p = url.pathname
  const aDir = authDir(o.seeyouraiHome)
  if (ctx.access !== undefined && ctx.via !== 'worker') return no('worker routes take a worker token', 401)
  if (p === `${WORKER_API}enroll`) {
    if (req.method !== 'POST') return no('POST only', 405)
    const b = await body(req)
    const token = typeof b?.token === 'string' ? b.token : ''
    const code = typeof b?.code === 'string' ? b.code : ''
    const publicKey = typeof b?.publicKey === 'string' ? b.publicKey : ''
    if ((!token && !code) || !publicKey) return no('send {token, publicKey} or {code, publicKey}', 400)
    const log = o.log ?? ((l: string) => console.error(l))
    let who = await o.identify(ctx.peerIp)
    // Not one of the owner's own: a machine on another person's account in this tailnet may still ask, and wait for the owner.
    if (!who && o.identifyOtherAccount) {
      const other = await o.identifyOtherAccount(ctx.peerIp)
      if (other?.otherAccount) who = other
    }
    const from = who ? `'${who.node.name}' (${ctx.peerIp})` : (ctx.peerIp ?? '<unknown>')
    if (!who || who.node.nodeId === who.me.nodeId) {
      log(`daemon: WORKER JOIN REFUSED from ${from}: not one of the owner's own untagged computers`)
      return no("Tailscale does not say this is one of the owner's own untagged computers", 403)
    }
    if (o.hidden?.({ name: who.node.name }) || o.hidden?.({ ip: ctx.peerIp ?? '' })) return no('this computer is hidden here, so it cannot join', 403)
    const now = (o.now ?? Date.now)()
    const node = who.node
    const identity: WorkerIdentity = { kind: 'tailscale-node', nodeId: node.nodeId }
    const machine = { machine: node.name || node.hostname, login: node.login ?? '' }
    // Only asked once the invite is found valid: no code, no request, so nobody on the tailnet can fill the owner's list.
    const hold = who.otherAccount ? async (name: string): Promise<boolean | string> => {
      if (approvalFor(await loadApprovals(aDir), identity, name)) return false
      const asked = await requestApproval(aDir, { name, identity, ...machine }, now)
      // Another machine already asked under this name: this one is refused, never put in its place (the owner saw that one).
      if (!asked.ok) {
        log(`daemon: WORKER JOIN REFUSED from ${from}, ${otherAccountWords(machine)}: another computer already asked to join as '${name}'`)
        return asked.error
      }
      const { isNew } = asked
      const line = `${otherAccountWords(machine)} wants to join as the worker '${name}': approve it on Computers (or: seeyourai worker approve ${name})`
      if (isNew) {
        log(`daemon: WORKER JOIN WAITING: ${line}`)
        void (o.ownerAlert ?? (async message => (await ownerHere(homeOf(o), assets().root()).tell(message)) !== null))(line).catch(() => {})
      }
      return true
    } : undefined
    const caller = { nodeId: node.nodeId, publicKey, ...(hold ? { hold } : {}) }
    const r = token ? await consumeInvite(aDir, token, caller, now) : await consumeInviteByCode(aDir, code, caller, now)
    if (!r.ok && r.held) {
      const here = who.me.name || 'the primary'
      return no(`waiting for the owner to approve this computer on ${here}: there, open Computers and choose Approve for '${r.name}' (or run: seeyourai worker approve ${r.name})`, 403, { pending: true })
    }
    if (!r.ok) {
      log(`daemon: WORKER JOIN REFUSED from ${from}: ${r.error}`)
      return no(r.error, 403)
    }
    log(`daemon: WORKER JOINED: '${r.worker.name}' from ${from}${who.otherAccount ? `, ${otherAccountWords(machine)}, approved by the owner` : ''}`)
    return Response.json({ token: r.token, name: r.worker.name }, nostore)
  }
  const worker = ctx.worker?.name
  const enrollment = ctx.worker?.tokenHash
  if (!worker || !enrollment) return no('not an enrolled worker', 401)
  if (o.hidden?.({ name: worker }) || o.hidden?.({ ip: ctx.peerIp ?? '' })) return no('this computer is hidden here, so it takes no work from here', 403)
  // Any call the worker's own token signed is contact: a worker running a job does not ask for work, but its heartbeat
  // (events), tool calls and bundle still arrive. Counting only the polls made a busy worker read "not connected" after
  // a minute, and placement refused jobs that should have queued behind it.
  o.workerCommands?.touchWorker(enrollment)
  /** Its reading, with the jobs running there now, for the graph on its page. The call does not wait for it. */
  const noteBusy = (machine: MachineSample, diskFreeBytes?: number): void => {
    if (o.busy) void o.jobs.list({ worker }).then(js => o.busy!.note(worker, { machine, jobs: js.filter(takesSlot).length, ...(diskFreeBytes !== undefined ? { diskFreeBytes } : {}) }, enrollment)).catch(() => {})
  }
  const steward = await workerStewardSide(req, url, { worker, enrollment }, o.stewards)
  if (steward) return steward
  if (p === `${WORKER_API}next`) {
    if (req.method !== 'GET') return no('GET only', 405)
    const said = (req.headers.get('x-worker-features') ?? '').split(',').map(x => x.trim())
    const features = { package: said.includes('package'), packageV2: said.includes('package-v2'), tools: said.includes('job-tools'), sdk: said.includes('sdk-runner'), instance: said.includes('instance'), steer: said.includes('steer'), web: said.includes('web-tools'), browserPreflight: said.includes('browser-preflight'), late: said.includes('late-delivery'), start: said.includes('helper-start'), apiKey: said.includes('api-key'), pickUp: said.includes('pick-up'), terminal: said.includes('terminal'), takeOver: said.includes('take-over'), withMain: said.includes('with-main'), secondStart: said.includes('second-start'), nothingLate: said.includes('nothing-late'), reviewerOnly: url.searchParams.get('only') === 'reviewer' }
    // The owner's job-slot setting for this worker: how many jobs it may have open at once (default: Auto, up to 10). It is also told to the worker.
    const capacity = workerCapacity((await loadWorkers(aDir)).workers.find(w => w.tokenHash === enrollment))
    const slots = capacity.cap
    const told = { 'x-worker-slots': String(slots), 'x-worker-capacity': capacityHeader(capacity), 'x-worker-only': 'reviewer' }
    // This request may wait here while the worker updates and starts again. A version that changed meanwhile,
    // like a closed connection, means that whoever asked is gone. Its request
    // ends at once with no job, so a new process whose first request came before its version did asks again right away.
    // A version not known yet, of a worker that has just joined, says nothing.
    const versionNow = async () => (await o.workerCommands?.cachedInfo(worker, enrollment).catch(() => null))?.info?.version
    const version = await versionNow()
    const got = await o.jobs.claimNext(worker, waitOf(url), slots, features, enrollment, async () => !req.signal.aborted && (!version || await versionNow() === version))
    if (!got) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store', ...told } })
    const trustedNow = await jobTrustedComputer(homeOf(o), got.job, enrollment)
    return Response.json({
      job: {
        id: got.job.id, prompt: startsOver(got.job) ? `${startsOverBrief(got.job)}\n\n${got.job.prompt}` : got.job.prompt, timeoutSec: got.job.timeoutSec, jobKey: got.jobKey,
        ...(got.job.repo ? { repo: got.job.repo } : {}),
        ...(got.job.ref ? { ref: got.job.ref } : {}),
        ...(got.job.withMain ? { withMain: true } : {}),
        ...(got.job.allowHosts?.length ? { allowHosts: got.job.allowHosts } : {}),
        ...(got.job.web ? { web: true } : {}),
        ...(got.job.needs?.length ? { needs: got.job.needs } : {}),
        // Decided here and now, from this computer's lists: is the repo trusted to run a setup step, and which hosts may setup ask for.
        // A mark counts only for the enrollment it was made for (a name enrolled again is not trusted) and never for a job on outside input.
        ...(got.job.repo ? { setup: await setupGrantFor(homeOf(o), got.job, enrollment) } : {}),
        // The owner marked this computer trusted (decided here, never by the worker): its agent gets normal network.
        ...(trustedNow ? { trustedComputer: true } : {}),
        ...(got.job.harness ? { harness: got.job.harness } : {}),
        ...(got.job.model ? { model: got.job.model } : {}),
        ...(got.job.runner === 'agent-sdk' ? { runner: 'agent-sdk', ...(got.job.maxBudgetUsd ? { maxBudgetUsd: got.job.maxBudgetUsd } : {}), ...(got.job.maxTurns ? { maxTurns: got.job.maxTurns } : {}) } : {}),
        // The owner's key for this one run (src/api-keys): only in this answer, only to a worker that said it takes one and that the owner chose for it.
        ...(got.key ? { apiKey: got.key } : {}),
        ...(got.job.agent ? { agent: got.job.agent } : {}),
        ...(got.job.package ? { package: { sha256: got.job.package.sha256, files: got.job.package.files, bytes: got.job.package.bytes } } : {}),
        ...(got.job.instance ? { instance: got.job.instance, lifetime: 'open' } : {}),
        ...(got.job.steerable ? { steerable: true } : {}),
        ...startOfJob(got.job),
        // Lost by this same worker: the task's text for when it still has the folder of that run, and hands it over. An older worker ignores it.
        // Not when the owner trusted it in the moment since it was taken: this run would reach further than the one that wrote the folder.
        ...(getsBefore(got.job) && (!trustedNow || got.job.claimedBy?.trusted) ? { before: { prompt: `${secondStartBrief(got.job, true)}\n\n${got.job.prompt}` } } : {}),
        // Both sides deliver late: the worker keeps this job's end when it cannot send it, and sends it once it is back (an older worker ignores it).
        ...(got.job.lateOk ? { late: true } : {}),
        // This computer keeps what the job's terminal shows, and this worker sends it (workers/terminal-feed.ts).
        ...(got.job.terminal ? { terminal: true } : {}),
        // The owner may take it over from here (workers/take-over.ts): the worker keeps its session.
        ...(got.job.takeable ? { takeOver: true } : {}),
        // This computer marks a last commit that is unfinished (workers/job-unfinished.ts); without this word the worker sends none.
        ...(got.job.repo ? { unfinished: true } : {}),
        // This computer keeps files a one-shot job brings back (workers/job-outputs.ts): the worker makes the folder and tells the job. An older worker ignores it.
        ...(got.job.instance ? {} : { files: true }),
      },
    }, { headers: { ...nostore.headers, ...told } })
  }
  if (p === `${WORKER_API}info`) {
    if (req.method !== 'POST') return no('POST only', 405)
    if (!o.workerCommands) return no('worker management is not available', 404)
    const raw = await body(req)
    const info = parseWorkerInfo(raw)
    if (!info) return no('expected worker info', 400)
    await o.workerCommands.reportInfo(worker, info, enrollment)
    const machine = sampleOf(info)
    if (machine) noteBusy(machine, info.disk?.freeBytes)
    // The worker's plan meter samples (meter numbers and a masked account label only) join this computer's history under its name.
    try { planMeterAt(homeOf(o)).receiveSamples(worker, (raw as { planMeter?: unknown } | null)?.planMeter) } catch { /* a missed sample is not a failed report */ }
    // Its own 10-minute cost buckets (numbers only) let the meter see usage on that computer. An old worker sends none.
    // The answer says how many were taken, so a worker talking to an older primary (which answers ok and drops them) sends them again.
    let costBuckets: number | undefined
    try {
      costBuckets = planMeterAt(homeOf(o)).receiveCosts(worker, (raw as { costBuckets?: unknown } | null)?.costBuckets, (o.now ?? Date.now)())
    } catch { /* a missed bucket is not a failed report */ }
    // A worker whose self-check failed is paused: the owner hears of it once per release (worker-self-check.ts).
    await alertSelfCheckOnce(homeOf(o), worker, info.selfCheck, o.ownerAlert ?? (async message => (await ownerHere(homeOf(o), assets().root()).tell(message)) !== null)).catch(() => {})
    return Response.json({ ok: true, ...(costBuckets !== undefined ? { costBuckets } : {}) }, nostore)
  }
  if (p === `${WORKER_API}commands/next`) {
    if (req.method !== 'GET') return no('GET only', 405)
    if (!o.workerCommands) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
    o.jobs.polled(worker)
    const machine = parseMachineHeader(req.headers.get(MACHINE_HEADER))
    if (machine) noteBusy(machine)
    o.workerCommands.pollerEnter(enrollment)
    try {
      const cmd = await o.workerCommands.claimNext(worker, enrollment, waitOf(url))
      // Told here too: a worker with no room for a job does not ask for one, so it would not hear that the owner gave it more.
      const capacity = workerCapacity((await loadWorkers(aDir)).workers.find(w => w.tokenHash === enrollment))
      const told = { 'cache-control': 'no-store', 'x-worker-slots': String(capacity.cap), 'x-worker-capacity': capacityHeader(capacity) }
      if (!cmd) return new Response(null, { status: 204, headers: told })
      return Response.json({
        deliveryNonce: cmd.deliveryNonce,
        command: commandOffer(cmd),
      }, { headers: { ...nostore.headers, ...told } })
    } finally {
      o.workerCommands.pollerLeave(enrollment)
    }
  }
  const check = /^\/api\/worker\/commands\/([^/]+)$/.exec(p)
  if (check && WORKER_CMD_ID_RE.test(check[1]!)) {
    if (req.method !== 'POST') return no('POST only', 405)
    const request = await body(req)
    const nonce = request?.nonce
    const deliveryNonce = request?.deliveryNonce
    const claim = parseCommandClaim(request?.command)
    if (typeof nonce !== 'string' || !COMMAND_NONCE_RE.test(nonce) ||
        typeof deliveryNonce !== 'string' || !COMMAND_NONCE_RE.test(deliveryNonce) || !claim || claim.id !== check[1]) {
      return no('invalid authorization request', 400)
    }
    if (!(await o.workerCommands?.authorize(worker, enrollment, claim, deliveryNonce))) return no('no matching active command', 404)
    return Response.json({ proof: commandProof(enrollment, nonce, claim, deliveryNonce) }, nostore)
  }
  const cm = /^\/api\/worker\/commands\/([^/]+)\/finish$/.exec(p)
  if (cm && WORKER_CMD_ID_RE.test(cm[1]!)) {
    if (req.method !== 'POST') return no('POST only', 405)
    if (!o.workerCommands) return no('worker management is not available', 404)
    const b = (await body(req)) ?? {}
    const r = await o.workerCommands.finish(cm[1]!, worker, enrollment, { nonce: b.nonce, ok: b.ok, result: b.result, error: b.error, reason: b.reason, auditWriteFailed: b.auditWriteFailed })
    return r.ok ? Response.json({ ok: true, status: r.command.status }, nostore) : no(r.error, r.status)
  }
  const m = /^\/api\/worker\/jobs\/([^/]+)\/(events|terminal|finish|package|tool|inbox|bundle|pack|start|file)$/.exec(p)
  if (!m || !JOB_ID_RE.test(m[1]!)) return null
  if (m[2] === 'inbox') {
    if (req.method !== 'GET') return no('GET only', 405)
    const after = Number(url.searchParams.get('after') ?? 0)
    const r = await o.jobs.inbox(m[1]!, worker, req.headers.get('x-job-key'), Number.isFinite(after) ? after : 0, waitOf(url), url.searchParams.get('done') === '1')
    return r.ok ? Response.json(r.job, nostore) : no(r.error, r.status)
  }
  if (m[2] === 'package') {
    if (req.method !== 'GET') return no('GET only', 405)
    const gz = await o.jobs.getPackage(m[1]!, worker, req.headers.get('x-job-key'))
    return gz ? new Response(gz, { headers: { 'content-type': 'application/gzip', 'cache-control': 'no-store' } }) : no('no package for this job', 404)
  }
  if (m[2] === 'start') {
    // The commits a helper is to review, or a job goes on from, for its own worker with its own key (workers/job-helper.ts).
    if (req.method !== 'GET') return no('GET only', 405)
    const data = await o.jobs.getStart(m[1]!, worker, req.headers.get('x-job-key'))
    return data ? new Response(new Uint8Array(data), { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } }) : no('no commits for this job', 404)
  }
  if (m[2] === 'bundle' || m[2] === 'pack') {
    // A repo job's commits (workers/job-bundle.ts): raw bytes, the job's own key, before it ends. The gate (workers/worker-auth.ts) refused
    // an oversize content-length before reading anything, and read the body once for the signature: it is taken from there, not read again.
    if (req.method !== 'POST') return no('POST only', 405)
    const len = Number(req.headers.get('content-length'))
    if (!Number.isFinite(len) || len <= 0 || len > BUNDLE_MAX_BYTES) return no(`a bundle is 1 byte to ${BUNDLE_MAX_BYTES / 1024 / 1024} MB`, 413)
    const got = verifiedBodies.get(req) ?? new Uint8Array(await req.arrayBuffer())
    if (got.length > BUNDLE_MAX_BYTES) return no(`a bundle is 1 byte to ${BUNDLE_MAX_BYTES / 1024 / 1024} MB`, 413)
    const data = Buffer.from(got.buffer, got.byteOffset, got.length)
    if (m[2] === 'pack') {
      const r = await o.jobs.putPack(m[1]!, worker, req.headers.get('x-job-key'), data, Number(req.headers.get('x-commits')), req.headers.get('x-base') ?? '', req.headers.get('x-from') ?? undefined)
      return r.ok ? Response.json({ ok: true }, nostore) : no(r.error, r.status)
    }
    const r = await o.jobs.putBundle(m[1]!, worker, req.headers.get('x-job-key'), data, Number(req.headers.get('x-commits')), enrollment, req.headers.get('x-unfinished') === '1')
    return r.ok ? Response.json({ ok: true }, nostore) : no(r.error, r.status)
  }
  if (m[2] === 'file') {
    // One file the job brings back (workers/job-outputs.ts): raw bytes, the job's own key, before it ends; the name is in the signed URL.
    // Like the bundle, the gate checked the content-length first and left the body it read for the signature.
    if (req.method !== 'POST') return no('POST only', 405)
    const name = url.searchParams.get('name') ?? ''
    if (!checkOutputName(name)) return no('that file name is not allowed (letters, digits, . _ - only, at most 100)', 400)
    const len = Number(req.headers.get('content-length'))
    const tooBig = `a file is 1 byte to ${sizeWords(OUTPUT_LIMITS.fileBytes)}`
    if (!Number.isFinite(len) || len <= 0 || len > OUTPUT_LIMITS.fileBytes) return no(tooBig, 413)
    const got = verifiedBodies.get(req) ?? new Uint8Array(await req.arrayBuffer())
    if (got.length > OUTPUT_LIMITS.fileBytes) return no(tooBig, 413)
    const r = await o.jobs.putFile(m[1]!, worker, req.headers.get('x-job-key'), name, Buffer.from(got.buffer, got.byteOffset, got.length), enrollment)
    return r.ok ? Response.json({ ok: true }, nostore) : no(r.error, r.status)
  }
  if (req.method !== 'POST') return no('POST only', 405)
  const b = (await body(req)) ?? {}
  const key = req.headers.get('x-job-key')
  if (m[2] === 'tool') {
    // The job tool server's calls, through the worker that runs the job: this job's key, this job only.
    const r = await o.jobs.tool(m[1]!, worker, key, b)
    return r.ok ? Response.json(r, nostore) : no(r.error, r.status)
  }
  if (m[2] === 'terminal') {
    const r = await o.jobs.putTerminal(m[1]!, worker, key, b)
    return r.ok ? Response.json({ ok: true }, nostore) : no(r.error, r.status)
  }
  if (m[2] === 'events') {
    const r = await o.jobs.report(m[1]!, worker, key, Number(b.seq), Array.isArray(b.events) ? b.events : [], b.takeOver)
    return r.ok ? Response.json(r.job, nostore) : no(r.error, r.status)
  }
  // The worker may not read this repo: once, before any agent started, the job goes to another computer.
  const blind = await moveOnRepoRefusal(o, m[1]!, worker, key, b)
  if (blind.moved) return Response.json({ ok: true, status: blind.job.status }, nostore)
  // Its computer gets no connection to the repo's host: once, before any agent started, the job goes to another computer.
  const cut = await moveOnUnreachable(o, m[1]!, worker, key, b)
  if (cut.moved) return Response.json({ ok: true, status: cut.job.status }, nostore)
  // The worker's sandbox cannot run this repo's setup step (read from its job.json there, after placement): once, the job goes to a computer that can.
  const mv = await moveOnSetupRefusal(o, m[1]!, worker, key, b)
  if (mv.moved) return Response.json({ ok: true, status: mv.job.status }, nostore)
  const r = await o.jobs.finish(m[1]!, worker, key, { status: b.status, result: b.result, resultCut: b.resultCut, rawVerdict: b.rawVerdict, exitCode: b.exitCode, costUsd: b.costUsd, billing: b.billing, claudeAccount: b.claudeAccount, claudeAccountId: b.claudeAccountId, blocked: b.blocked, tokens: b.tokens, modelUsed: b.modelUsed, limitHit: b.limitHit, planLimit: b.planLimit, signInRefused: b.signInRefused, keyError: b.keyError, keyAnswered: b.keyAnswered, reason: cut.reason ?? mv.reason ?? b.reason, commitsLost: b.commitsLost, diffStat: b.diffStat, filesLeft: b.filesLeft, mainNote: b.mainNote }, enrollment)
  return r.ok ? Response.json({ ok: true, status: r.job.status }, nostore) : no(r.error, r.status)
}
