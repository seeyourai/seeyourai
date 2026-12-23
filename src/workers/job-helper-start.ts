// Starting a helper (workers/job-helper.ts) through the same path every job takes (job-start.ts createJob), with an agent's
// rights and no more: no web, no setup command of its own, no extra hosts, no API key.

import { authDir } from '../access/index.ts'
import { homeOf } from '../commands/route-kit.ts'
import { HELPER_LIMITS, helperPrompt, type CopyHooks } from './job-helper.ts'
import type { JobRouteOpts } from './job-route-kit.ts'
import { placementCandidates } from './job-placement.ts'
import { ruledOut } from './placement.ts'
import { createJob, jobAgentDecl } from './job-start.ts'
import type { Job } from './job-store.ts'
import { computerTrustedFor } from './trusted-computers.ts'
import { loadWorkers } from './worker-tokens.ts'
import { NO_MEMORY } from '../link/agent-package.ts'
import { isRestrictedBot } from '../lib/core/restricted.ts'

/** A computer the owner trusts, with Claude Code and a free slot now, and not kept for jobs that name it, workers before this one. Never a queue: the parent holds a slot while it waits. */
async function roomFor(o: JobRouteOpts, not: readonly string[] | undefined): Promise<string | null> {
  const enrolled = new Map((await loadWorkers(authDir(homeOf(o)))).workers.map(w => [w.name, w.tokenHash]))
  const free = (await placementCandidates(o)).filter(c => c.available && !c.notAuto && !ruledOut(not, c.computer) && c.harnesses.includes('claude') && !c.outOfCredit?.claude && !c.signedOut?.claude && (c.local || c.busy < (c.slots ?? 1)))
  free.sort((a, b) => Number(!!a.local) - Number(!!b.local) || a.busy / (a.slots ?? 1) - b.busy / (b.slots ?? 1) || a.computer.localeCompare(b.computer))
  for (const c of free) if (await computerTrustedFor(homeOf(o), c.computer, enrolled.get(c.computer))) return c.computer
  return null
}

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
      const on = await roomFor(o, parent.notOn)
      if (!on) return { ok: false, error: 'no computer the owner trusts has room for a reviewer now: try again in a few minutes, or call done and say the change still needs a review', status: 409 }
      const res = await createJob(new Request('http://127.0.0.1/api/jobs'), { access: 'full', via: 'loopback' }, o, {
        parsed: {
          on, bot: parent.agent, startedBy: parent.agent, prompt: helperPrompt(parent, pack, a.task), repo: parent.repo, ref: pack.from ?? pack.base,
          harness: 'claude', runner: 'claude-code', kind: 'review', timeoutSec: a.timeoutSec, queueTimeoutSec: HELPER_LIMITS.queueS,
          // Its words go back to the parent: it carries, and may look up, the agent's memory only when the parent does.
          ...(parent.package?.memory === 'agent' ? {} : { memory: [NO_MEMORY] }),
          ...(a.tier ? { tier: a.tier } : (parent.harness ?? 'claude') !== 'claude' ? {} : parent.tier ? { tier: parent.tier } : parent.model ? { model: parent.model } : {}),
        },
        helperOf: { parent: parent.id, ...(parent.notOn ? { notOn: parent.notOn } : {}), commit: pack.commit, base: pack.base, commits: pack.commits, sha256: pack.sha256 },
      })
      const b = (await res.json().catch(() => null)) as { job?: Job; error?: string } | null
      return res.ok && b?.job ? { ok: true, job: b.job } : { ok: false, error: b?.error ?? `refused (${res.status})`, status: res.ok ? 500 : res.status }
    },
  }
}
