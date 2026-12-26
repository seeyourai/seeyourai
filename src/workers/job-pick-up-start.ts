// Starting the job that goes on from a finished one (workers/job-pick-up.ts), through the same path every job takes (job-start.ts
// createJob) and with the same body as the first: every check of a normal start is asked again, for whoever asks now.
//
// Commits are put in place only when nothing says they were merged, and "nothing says so" is asked of the landing records of every
// job that had them, of GitHub for the pull requests those jobs and their card name, and of the card. What cannot be asked counts as
// not known, and then none are put in place: work on top of a change that is merged already is worse than a fresh checkout.
//
// They come out of the bundle this computer keeps, and are counted from the commit that bundle itself builds on, which the new job's
// checkout has from the remote: so no commit of the first job is left out of the next review, whatever its computer said.

import { stat } from 'node:fs/promises'
import { isFullSession, type RouteCtx } from '../access/index.ts'
import { resolveBotRef } from '../agents/index.ts'
import { agentIdNow } from '../agents/names.ts'
import { boardOf, prState } from '../board/index.ts'
import { homeOf, knownBots } from '../commands/route-kit.ts'
import { isDone } from '../lib/core/board-model.ts'
import { isRestrictedBot } from '../lib/core/restricted.ts'
import { NO_MEMORY } from '../link/agent-package.ts'
import { bundleCountedFrom, bundleNeeds, inspectBundle, jobBundlePath } from './job-bundle.ts'
import type { JobService } from './job-files.ts'
import { helperVerdict } from './job-helper.ts'
import { prOf } from './job-notice.ts'
import { JUST_ENDED_MS, PICK_UP_LIMITS, pickUpPrompt, pickUpRefusal, startsFrom, type Change } from './job-pick-up.ts'
import { startedOnKey } from './job-payer.ts'
import type { JobRouteOpts } from './job-route-kit.ts'
import { createJob, jobAgentDecl } from './job-start.ts'
import { isFinal, namedComputer, spanWords, type Job } from './job-store.ts'
import { LOCAL_WORKER } from './local-jobs.ts'
import { answerHoldsSecret, SECRET_NOT_SENT } from './secret-ask.ts'

type PickUp = { ok: true; job: Job; from: string } | { ok: false; error: string; status: number }

/** The most pull requests GitHub is asked about for one pick-up: more than that is not known. */
const MAX_PRS = 8
/** How many jobs back a chain of pick-ups is followed. */
const MAX_CHAIN = 50

/** The jobs `job` goes on from by `step`, the nearest first. */
async function chain(o: JobRouteOpts, job: Job, step: (j: Job) => string | undefined): Promise<Job[]> {
  const out: Job[] = []
  const seen = new Set([job.id])
  for (let id = step(job); id && !seen.has(id) && out.length < MAX_CHAIN;) {
    seen.add(id)
    const j = await o.jobs.get(id)
    if (!j) break
    out.push(j)
    id = step(j)
  }
  return out
}

/** `of` and every job that was started on its commits, or on theirs. */
function carriers(all: readonly Job[], of: Job): Job[] {
  const out = [of]
  for (const j of out) out.push(...all.filter(x => x.start?.parent === j.id && !out.some(y => y.id === x.id)))
  return out
}

/** The pull requests of the job's own repo that these jobs linked. */
async function prsOf(o: JobRouteOpts, jobs: readonly Job[], repo: string): Promise<string[]> {
  const urls = new Set<string>()
  for (const j of jobs) for (const e of (await o.jobs.events(j.id, 0))?.events ?? []) { const pr = prOf([e], repo); if (pr) urls.add(pr.url) }
  return [...urls]
}

async function cardOf(o: JobRouteOpts, job: Job): Promise<{ done: boolean; prs: string[] } | null> {
  if (!job.card || !job.repo) return null
  const ref = await resolveBotRef(job.card.bot, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) }))
  if (!ref) return null
  const found = await boardOf(ref).find(job.card.id).catch(() => null)
  if (!found || 'error' in found) return null
  return { done: isDone(found.card.status, found.board.statuses), prs: (found.card.links ?? []).flatMap(l => prOf([{ type: 'link', url: l.url }], job.repo)?.url ?? []) }
}

/** What is known of the change of `first`; null when it had no repo. */
export async function changeOf(o: JobRouteOpts, first: Job): Promise<Change | null> {
  if (!first.repo) return null
  const above = await chain(o, first, j => j.start?.parent)
  // Its own commits, else those it was started on that are still here: it never ran, or its own never came back.
  const had = (j: Job) => !!j.bundle || !!j.bundleExpired || !!j.commitsLost
  const src = first.bundle || first.bundleExpired ? first : above.find(j => !!j.bundle) ?? (had(first) ? first : above.find(had) ?? first)
  const all = await o.jobs.list()
  const mine = carriers(all, src)
  if (!mine.some(j => j.id === first.id)) mine.push(first)
  const near = carriers(all, above.at(-1) ?? first).filter(j => !mine.some(m => m.id === j.id))

  const landed = mine.find(j => j.land?.state === 'landed')
  const head = src.bundle ? await inspectBundle(jobBundlePath(homeOf(o), src.id), src.id) : null
  const tip = head?.ok && head.refs.length === 1 ? head.refs[0]!.sha : undefined
  // Its own work is not in what the job before it had: with that merged, this is not known to be.
  const ownLost = src.id !== first.id && (!!first.commitsLost || !!first.lost) && first.land?.state !== 'landed'
  const partOnly = (url?: string): Change => ({ state: 'unknown', why: `the change it was built on was merged${url ? ` (${url})` : ''}, but what ${first.id} itself did after that never came back` })
  if (landed && ownLost) return partOnly(landed.land!.url)
  if (landed) return { state: 'merged', by: landed.id, ...(landed.land!.url ? { url: landed.land!.url } : {}), ...(landed.id === src.id && tip && tip !== landed.land!.commit ? { more: true as const } : {}) }
  if (!had(src)) return src.lost ? { state: 'gone', why: `its computer (${src.worker}) went away before it sent them, and may still send them when it is back` } : { state: 'none' }

  const unsure = [...mine, ...near].find(j => j.land?.state === 'running' || j.land?.state === 'unknown')
  if (unsure) return { state: 'unknown', why: `it is not known whether it was merged: ${unsure.land!.state === 'running' ? `job ${unsure.id} is landing it now` : `nobody saw how the landing of job ${unsure.id} ended`}` }
  const part = near.find(j => j.land?.state === 'landed')
  if (part) return { state: 'unknown', why: `job ${part.id}, which worked on the same change, merged its part${part.land!.url ? ` (${part.land!.url})` : ''}, so these commits may be in it` }

  const own = await prsOf(o, mine, first.repo)
  const card = await cardOf(o, first)
  const other = [...new Set([...await prsOf(o, near, first.repo), ...(card?.prs ?? [])])].filter(u => !own.includes(u))
  if (own.length + other.length > MAX_PRS) return { state: 'unknown', why: 'it is not known whether it was merged: too many pull requests are named for it' }
  const began = (above.at(-1) ?? first).createdAt
  const answers = await Promise.all([...own, ...other].map(async url => ({ url, pr: await prState(url, o.gh) })))
  // One merged before this work began is somebody else's. A job also links pull requests that are not its change (one it waits for), so
  // only one that ended at this very commit says what became of it.
  const merged = answers.filter(a => a.pr?.state === 'merged' && !(a.pr.mergedAt !== undefined && a.pr.mergedAt < began))
  const exact = merged.find(a => tip && a.pr!.head === tip)
  if (exact && ownLost) return partOnly(exact.url)
  if (exact) return { state: 'merged', by: first.id, url: exact.url }
  const stillOpen = answers.some(a => a.pr?.state === 'open' && tip && a.pr.head === tip)
  const linked = stillOpen ? undefined : merged.find(a => own.includes(a.url))
  if (linked) return { state: 'unknown', why: `a pull request it linked was merged (${linked.url}), but that one did not end at the last commit kept here, so it may or may not hold these commits` }
  if (merged.length && !stillOpen) return { state: 'unknown', why: `a pull request on its card was merged after it began (${merged[0]!.url}), and it may hold these commits` }
  const mute = answers.find(a => !a.pr)
  if (mute) return { state: 'unknown', why: `it is not known whether it was merged: GitHub could not be asked about ${mute.url}` }
  if (card?.done) return { state: 'unknown', why: `its card ${first.card!.id} is Done, so the change may be merged already` }

  if (src.bundleExpired) return { state: 'gone', why: 'they were kept two weeks and have been removed' }
  if (!src.bundle) return { state: 'gone', why: 'they never came back from the computer it ran on' }
  const file = jobBundlePath(homeOf(o), src.id)
  if (!await stat(file).then(s => s.isFile(), () => false) || !head?.ok) return { state: 'gone', why: 'the file that held them is not on this computer any more' }
  if (!tip) return { state: 'unknown', why: 'it left more than one branch, and which one to go on from is not known' }
  const at = startOn(src, tip, await bundleNeeds(file) ?? [], await bundleCountedFrom(file))
  if (!at) return { state: 'unknown', why: `it is not known which commit they are counted from. They are still kept: seeyourai job fetch ${src.id}` }
  return { state: 'open', start: { parent: src.id, commit: tip, ...at, commits: src.bundle.commits, sha256: src.bundle.sha256 }, ...(src.id === first.id ? {} : { older: true as const }), ...(answers.length ? {} : { unasked: true as const }), ...(src.bundle.unfinished ? { unfinished: true as const } : {}) }
}

/**
 * Where the commits are counted from: the one commit the bundle builds on. A bundle that holds a merge made for the job
 * (`--with-main`) builds on two; that merge is known when the job was itself started on it, or was packed for a reviewer or a
 * landing (which asks for a trusted computer) at this very commit. One that left out what the remote had (slimBundle) names the
 * first commit among those it builds on, and says which one that is.
 */
function startOn(src: Job, tip: string, needs: string[], marked: string | null): { base: string; from?: string } | null {
  if (needs.length === 1) return { base: needs[0]! }
  const { start, pack } = src
  const known = start?.base ? { base: start.base, ...(start.from ? { from: start.from } : {}) } : pack?.commit === tip ? { base: pack.base, ...(pack.from ? { from: pack.from } : {}) } : null
  if (known && needs.includes(known.from ?? known.base)) return known
  return marked && needs.includes(marked) ? { base: marked } : null
}

/** The first job as a request for the same again: agent, card, repo, tool, model, limits. Where: only when it named its computer. */
function sameBody(first: Job, prompt: string, change: Change | null, origin: Job): Record<string, unknown> {
  const at = change?.state === 'open' ? { ref: change.start.from ?? change.start.base }
    : change?.state === 'merged' ? {} : { ...(origin.ref ? { ref: origin.ref } : {}), ...(origin.withMain ? { withMain: true } : {}) }
  return {
    prompt,
    ...(first.agent ? { bot: first.agent } : {}),
    ...(first.card ? { card: first.card.id } : {}),
    ...(first.repo ? { repo: first.repo, ...at } : {}),
    harness: first.harness ?? 'claude',
    // One the system moved to a key was a job for the accounts, and is one again: who pays is asked anew (job-start.ts).
    runner: startedOnKey(first) ? 'agent-sdk' : 'claude-code',
    ...(first.model ? { model: first.model } : first.tier ? { tier: first.tier } : {}),
    ...(first.needs ? { needs: first.needs } : {}),
    ...(first.allowHosts ? { allowHosts: first.allowHosts } : {}),
    ...(first.web ? { web: true } : {}),
    ...(first.setupRun ? { setup: first.setupRun } : {}),
    ...(first.workKind ? { kind: first.workKind } : {}),
    ...(first.package && first.package.memory !== 'agent' ? { memory: [NO_MEMORY] } : {}),
    ...(namedComputer(first) ? { on: first.worker } : {}),
    timeoutSec: first.timeoutSec,
    ...(first.queueTimeoutSec ? { queueTimeoutSec: first.queueTimeoutSec } : {}),
  }
}

const queues = new WeakMap<JobService, Promise<unknown>>()
/** One pick-up at a time, so that the second of two on one job is told of the first. */
function inTurn<T>(jobs: JobService, work: () => Promise<T>): Promise<T> {
  const run = (queues.get(jobs) ?? Promise.resolve()).then(work)
  queues.set(jobs, run.catch(() => {}))
  return run
}

/**
 * A new job that goes on from `id`, which has ended. The caller has checked that whoever asks may steer that job, and asks again here
 * (`may`), when its turn comes. `again`: they said they know it has ended.
 */
export const pickUp = (req: Request, ctx: RouteCtx, o: JobRouteOpts, a: { id: string; text: string; again: boolean; may: (job: Job) => string | null }): Promise<PickUp> => inTurn(o.jobs, async () => {
  const no = (error: string, status = 409): PickUp => ({ ok: false, error, status })
  const first = await o.jobs.get(a.id)
  if (!first || !isFinal(first.status)) return no(`${a.id} is no finished job`)
  const may = a.may(first)
  if (may) return no(may, 403)
  const decl = first.agent ? await jobAgentDecl(o, first.agent) : undefined
  const now = first.agent ? agentIdNow(homeOf(o), first.agent) : undefined
  const why = pickUpRefusal(first, { restricted: !decl || isRestrictedBot(decl, decl.BOT_CMD ?? ''), ...(now ? { agentIdNow: now } : {}) })
  if (why) return no(why, 403)
  const ago = (o.now ?? Date.now)() - Math.max(first.endedAt ?? 0, first.deliveredLate ?? 0)
  if (!a.again && ago < JUST_ENDED_MS) return no(`${first.id} ended ${spanWords(Math.max(1000, ago))} ago, so it did not read this and nothing was started. To start a new job that goes on from it, send it again with --again: seeyourai job say ${first.id} "…" --again`)
  if (Buffer.byteLength(a.text) > PICK_UP_LIMITS.message) return no(`a message that picks a job up is at most ${PICK_UP_LIMITS.message / 1024} KB`, 400)
  // The quoted words are masked; only the new ones are looked at, and not those a person typed signed in.
  if (!isFullSession(ctx) && answerHoldsSecret(a.text)) return no(SECRET_NOT_SENT, 422)

  const before = (await chain(o, first, j => j.continues)).reverse()
  // The job whose own ref its line of work was started with: one that went on from commits has theirs.
  const origin = first.start ? [...before].reverse().find(j => !j.start) ?? first : first
  const change = await changeOf(o, first)
  const others = (await Promise.all((first.continuedBy ?? []).map(id => o.jobs.get(id)))).filter(j => j !== null)
  const reviewers = (await o.jobs.list()).filter(j => j.helper && j.parent === first.id)
  const prompt = pickUpPrompt({ first, before, change, reviewers, others, message: a.text, untrusted: first.worker !== LOCAL_WORKER && first.claimedAt !== undefined && !first.claimedBy?.trusted })
  // OWNER DECIDES stands for the change, whichever job carries it on: only a change that was merged, all of it, is over.
  const held = change?.state === 'merged' && !change.more ? undefined : first.ownerDecides ?? (reviewers.some(r => helperVerdict(r) === 'owner') ? first.id : undefined)
  const body = sameBody(first, prompt, change, origin.start ? { ...origin, ref: undefined, withMain: undefined } : origin)
  const res = await createJob(req, ctx, o, { pickUp: { body, first, ...(held ? { ownerDecides: held } : {}), ...(change?.state === 'open' ? { start: change.start } : {}) } })
  const b = (await res.json().catch(() => null)) as { job?: Job; error?: string } | null
  if (!res.ok || !b?.job) return no(b?.error ?? `refused (${res.status})`, res.ok ? 500 : res.status)
  return { ok: true, job: b.job, from: startsFrom(first, change, typeof body.ref === 'string' ? body.ref : undefined) }
})
