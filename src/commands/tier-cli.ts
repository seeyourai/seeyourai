// `seeyourai tier pick <tier>`: which tool and model a tier would run on right now, and why. It asks this computer's own
// dashboard where a job of that tier would be placed (the same answer `job run --tier` gets), and starts nothing.
// Useful to anyone scripting jobs: the first line of each answer is plain `key: value`.

import { parseTier, unknownTierText } from '../lib/jobs/model-tiers.ts'
import { HARNESS_NAMES, type Placement } from '../lib/jobs/placement.ts'
import { computerLabel } from '../lib/jobs/local-jobs.ts'
import { client, Stop, type JobCliDeps } from './job-cli.ts'

export async function runTierCli(args: string[], d: JobCliDeps): Promise<number> {
  try {
    const [verb, tierWord, ...extra] = args
    if (verb !== 'pick' || !tierWord || extra.length) throw new Stop('usage: seeyourai tier pick <frontier|flagship|workhorse|small|local>')
    const tier = parseTier(tierWord)
    if (!tier) throw new Stop(unknownTierText(tierWord))
    const api = await client(d)
    const p = (await api('POST', '/api/jobs/placement', { tier })) as unknown as Extract<Placement, { ok: true }> | { ok: false; why: string }
    if (!p.ok) throw new Stop(p.why)
    d.write(`tier: ${tier}\nharness: ${p.harness} (${HARNESS_NAMES[p.harness]})\nmodel: ${p.model ?? 'the tool\'s default'}\ncomputer: ${computerLabel(p.computer)}\nreason: ${p.reason}\n`)
    return 0
  } catch (e) {
    d.write(`seeyourai: ${e instanceof Error ? e.message : String(e)}\n`)
    return e instanceof Stop ? e.code : 1
  }
}
