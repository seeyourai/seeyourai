// Starting a helper (workers/job-helper.ts) through the same path every job takes (job-start.ts createJob), with an agent's
// rights and no more: no web, no setup command of its own, no extra hosts. An API key pays for it only by the rule for every job an agent starts, never because one pays for the job it is for.

import { authDir } from '../access/index.ts'
import { homeOf } from '../commands/route-kit.ts'
import { computerLabel } from '../lib/core/local-worker.ts'
import { helperPrompt, reviewsThere, type CopyHooks } from './job-helper.ts'
import { hasRoomNow, plansRefusing } from './job-queue-move.ts'
import type { JobRouteOpts } from './job-route-kit.ts'
import { keysThere, placementCandidates } from './job-placement.ts'
import { ruledOut, type PlacementCandidate } from './placement.ts'
import { allowsApiKeyPlacement, createJob, jobAgentDecl, stillRunsHere } from './job-start.ts'
import { planHolds, type Job } from './job-store.ts'
import { cannotReach, cannotRead } from './repo-access.ts'
import { computerTrustedFor } from './trusted-computers.ts'
import { loadWorkers } from './worker-tokens.ts'
import { NO_MEMORY } from '../link/agent-package.ts'
import { isRestrictedBot } from '../lib/core/restricted.ts'

/**
 * Where a reviewer of `parent` starts: a computer the owner trusts, with Claude Code, not kept for jobs that name it, and not on a plan that refused `parent`. One with
 * room now comes first (workers before this one, the least busy first); then the computer of `parent`, where it may start beside it
 * when only the CPU share says no; else it waits on the least busy one, and goes to the first that has room (job-queue-move.ts).
 * `not`: computers it may not go to. Null when none could ever take it while `parent` waits: that job holds the only place there is.
 */
export async function placeReviewer(o: JobRouteOpts, parent: Job, not: readonly string[] = []): Promise<{ computer: string; why: string } | null> {
  const enrolled = new Map((await loadWorkers(authDir(homeOf(o)))).workers.map(w => [w.name, w.tokenHash]))
  const local = await o.localJobs?.status()
  const open = await o.jobs.list()
  const now = (o.now ?? Date.now)()
  const refuses = await plansRefusing(o, parent, now)
  const keys = await payerOpen(o, parent) ? await keysThere(o, 'agents') : null
  const blind = parent.repo ? await cannotRead(homeOf(o), parent.repo, now) : null
  const cut = parent.repo ? await cannotReach(homeOf(o), parent.repo, now) : null
  const able: { c: PlacementCandidate; room: boolean; beside: boolean; blind: boolean; cut: boolean; plan: boolean }[] = []
  for (const c of await placementCandidates(o)) {
    if (not.includes(c.computer) || ruledOut(parent.notOn, c.computer) || !reviewsThere(c, keys?.get(c.computer) === 'can')) continue
    const refused = await refuses(c.computer)
    if (refused && keys?.get(c.computer) !== 'can') continue
    if (c.local ? !(local ? local.enabled : c.available) || !await stillRunsHere(o, 'trusted') : !c.available) continue
    if (!await computerTrustedFor(homeOf(o), c.computer, enrolled.get(c.computer))) continue
    const home = c.computer === parent.worker
    if (home && (c.local ? local?.maxAtOnce ?? Infinity : c.slots ?? 1) <= 1) continue
    // One with a job already waiting has no room to give away, unless that one waits for its plan.
    const queue = open.some(j => j.worker === c.computer && j.status === 'queued' && !j.clone && !j.instance && !planHolds(j, j.worker, now))
    able.push({ c, room: !queue && (c.local ? c.available : !!await hasRoomNow(o, c, open)), beside: home && (c.local ? !!local?.reviewerRoom : !!await hasRoomNow(o, c, open, true)), blind: !!blind?.has(c.computer), cut: !!cut?.has(c.computer), plan: !refused && reviewsThere(c) })
  }
  // One that was refused the repo in the last 24 hours comes last, then one that could not reach its host a moment ago, but sooner there than nowhere.
  // Then one with an account to pay for it, as for any job: a key costs money.
  able.sort((a, b) => Number(a.blind) - Number(b.blind) || Number(a.cut) - Number(b.cut) || Number(b.plan) - Number(a.plan) || Number(b.room) - Number(a.room) || (a.room ? 0 : Number(b.beside) - Number(a.beside))
    || Number(!!a.c.local) - Number(!!b.c.local) || a.c.busy / (a.c.slots ?? 1) - b.c.busy / (b.c.slots ?? 1) || a.c.computer.localeCompare(b.c.computer))
  const best = able[0]
  return best ? { computer: best.c.computer, why: `${computerLabel(best.c.computer)}, ${best.room ? 'which has room' : best.beside ? 'beside the job that waits for it' : 'until a trusted computer has room'}` } : null
}

/** May one of the owner's keys pay for a reviewer of this job? By the rule for every job, and never when somebody chose how `parent` is paid. */
const payerOpen = async (o: JobRouteOpts, parent: Job): Promise<boolean> =>
  (!!parent.mayKey || (parent.harness ?? 'claude') !== 'claude') && allowsApiKeyPlacement({}, undefined, (await jobAgentDecl(o, parent.agent))?.BOT_HARNESS)

export function copyHooks(o: JobRouteOpts): CopyHooks {
  return {
    restricted: async agent => {
      const decl = await jobAgentDecl(o, agent)
      return !decl || isRestrictedBot(decl, decl.BOT_CMD ?? '')
    },
    startHelper: async (parent, a) => {
      const pack = parent.pack
      if (!pack) return { ok: false, error: 'there are no commits to review', status: 409 }
      // The job it reviews rules computers out for its reviewer too.
      const place = await placeReviewer(o, parent)
      if (!place) return { ok: false, error: 'no computer the owner trusts can take a reviewer now (connected, with Claude Code, and a place besides the one this job holds): try again in a few minutes, or call done and say the change still needs a review', status: 409 }
      const res = await createJob(new Request('http://127.0.0.1/api/jobs'), { access: 'full', via: 'loopback' }, o, {
        parsed: {
          on: place.computer, bot: parent.agent, startedBy: parent.agent, prompt: helperPrompt(parent, pack, a.task, a.timeoutSec), repo: parent.repo, ref: pack.from ?? pack.base,
          harness: 'claude', runner: 'claude-code', kind: 'review', timeoutSec: a.timeoutSec, queueTimeoutSec: a.waitSec,
          // Its words go back to the parent: it carries, and may look up, the agent's memory only when the parent does.
          ...(parent.package?.memory === 'agent' ? {} : { memory: [NO_MEMORY] }),
          ...(a.tier ? { tier: a.tier } : (parent.harness ?? 'claude') !== 'claude' ? {} : parent.tier ? { tier: parent.tier } : parent.model ? { model: parent.model } : {}),
        },
        helperOf: { parent: parent.id, placed: place.why, ...(await payerOpen(o, parent) ? { payerOpen: true as const } : {}), ...(parent.notOn ? { notOn: parent.notOn } : {}), commit: pack.commit, base: pack.base, commits: pack.commits, sha256: pack.sha256 },
      })
      const b = (await res.json().catch(() => null)) as { job?: Job; error?: string } | null
      return res.ok && b?.job ? { ok: true, job: b.job } : { ok: false, error: b?.error ?? `refused (${res.status})`, status: res.ok ? 500 : res.status }
    },
  }
}
